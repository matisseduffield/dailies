// Accounts' server: the real Worker against an in-memory SQLite database built from
// both migrations. Email is a stand-in that keeps what it was given; Apple's and
// Google's keys are a key pair made here. Nothing touches the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { webcrypto: crypto } = require('node:crypto');

let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch {}
const skip = DatabaseSync ? false : 'node:sqlite is not in this Node';
const MIGRATIONS = ['0001_groups.sql', '0002_accounts.sql'].map(f => fs.readFileSync(path.join(__dirname, '../worker/migrations', f), 'utf8'));
const load = () => import('../worker/worker.js');

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  for (const m of MIGRATIONS) db.exec(m);
  const rows = sql => /^\s*(SELECT|WITH)/i.test(sql) || /\bRETURNING\b/i.test(sql);
  const exec = (sql, args) => (rows(sql) ? { results: db.prepare(sql).all(...args), meta: { changes: 0 } } : { results: [], meta: { changes: Number(db.prepare(sql).run(...args).changes) } });
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => exec(sql, args),
    now: () => exec(sql, args),
  });
  return {
    prepare: sql => statement(sql),
    async batch(stmts) { db.exec('BEGIN'); try { const out = stmts.map(s => s.now()); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } },
    raw: db,
  };
}

const b64u = b => Buffer.from(b).toString('base64url');
async function keyPair(kid) {
  const k = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', k.publicKey);
  return { kid, priv: k.privateKey, pub: { kty: 'RSA', kid, n: jwk.n, e: jwk.e, alg: 'RS256' } };
}
async function idToken(pair, claims) {
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: pair.kid })), body = b64u(JSON.stringify(claims));
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.priv, new TextEncoder().encode(head + '.' + body));
  return head + '.' + body + '.' + b64u(sig);
}
const sha = async s => Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))).toString('hex');

async function setup() {
  const { default: worker } = await load();
  const mail = [];
  const apple = await keyPair('a1'), google = await keyPair('g1');
  const env = {
    DB: fakeD1(),
    RESEND_API_KEY: 're_test',
    MAIL_FETCH: async (url, init) => { assert.equal(url, 'https://api.resend.com/emails'); const m = JSON.parse(init.body); mail.push({ ...m, to: m.to[0] }); return new Response('{"id":"x"}', { status: mail.busy ? 429 : 200 }); },
    APPLE_AUDIENCES: 'com.matisseduffield.ladder',
    GOOGLE_AUDIENCES: 'web-client.apps.googleusercontent.com',
    TEST_KEYS: { apple: [apple.pub], google: [google.pub] },
  };
  const call = async (method, url, { body, token, ip = '203.0.113.5' } = {}) => {
    const h = { 'CF-Connecting-IP': ip };
    if (token) h.Authorization = 'Bearer ' + token;
    const init = { method, headers: h };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await worker.fetch(new Request('https://dailies.teloone.au/api/account' + url, init), env);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  const codeOf = () => /(\d{6})/.exec(mail[mail.length - 1].text)[1];
  return { worker, env, call, mail, codeOf, apple, google };
}

test('email: a code by email, then signed in; saving and reading back', { skip }, async () => {
  const { call, mail, codeOf, env } = await setup();
  assert.equal((await call('POST', '/email', { body: { email: 'not an email' } })).status, 400);
  assert.equal((await call('POST', '/email', { body: { email: ' Someone@Example.com ' } })).status, 200);
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, 'someone@example.com');
  const code = codeOf();
  const wrong = code === '000000' ? '111111' : '000000';
  const bad = await call('POST', '/email/verify', { body: { email: 'someone@example.com', code: wrong } });
  assert.equal(bad.body.code, 'code');
  const ok = await call('POST', '/email/verify', { body: { email: 'someone@example.com', code } });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.email, 'someone@example.com');
  assert.equal(ok.body.via, 'email');
  const token = ok.body.token;
  // A code works once.
  assert.equal((await call('POST', '/email/verify', { body: { email: 'someone@example.com', code } })).body.code, 'expired');

  assert.deepEqual((await call('GET', '/data/dailies', { token })).body, { data: {}, updated: 0 });
  const data = { 'hub.days': '{"a":1}', 'groups.list': '[]' };
  assert.equal((await call('PUT', '/data/dailies', { token, body: { data } })).status, 200);
  assert.deepEqual((await call('GET', '/data/dailies', { token })).body.data, data);
  // The same copy again writes nothing (its time stays), and saves keep no rate counter.
  const before = (await call('GET', '/data/dailies', { token })).body.updated;
  await new Promise(r => setTimeout(r, 5));
  assert.equal((await call('PUT', '/data/dailies', { token, body: { data } })).body.same, true);
  assert.equal((await call('GET', '/data/dailies', { token })).body.updated, before);
  assert.equal(env.DB.raw.prepare("SELECT COUNT(*) n FROM counts WHERE kind = 'save'").get().n, 0);
  assert.equal((await call('PUT', '/data/dailies', { token, body: { data: { a: 1 } } })).status, 400);
  assert.equal((await call('GET', '/data/nope', { token })).status, 404);
  assert.equal((await call('GET', '/data/dailies')).status, 401);
  assert.equal((await call('GET', '/data/dailies', { token: 'x'.repeat(43) })).status, 401);
  const me = await call('GET', '/', { token });
  assert.equal(me.body.email, 'someone@example.com');
  assert.equal(me.body.apps.length, 1);
});

test('email: five wrong codes use a code up', { skip }, async () => {
  const { call, codeOf } = await setup();
  await call('POST', '/email', { body: { email: 'a@b.co' } });
  const code = codeOf(), wrong = code === '123456' ? '654321' : '123456';
  for (let i = 0; i < 5; i++) await call('POST', '/email/verify', { body: { email: 'a@b.co', code: wrong } });
  assert.equal((await call('POST', '/email/verify', { body: { email: 'a@b.co', code } })).body.code, 'expired');
});

test('email: codes to one address are limited', { skip }, async () => {
  const { call } = await setup();
  for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/email', { body: { email: 'a@b.co' } })).status, 200);
  assert.equal((await call('POST', '/email', { body: { email: 'a@b.co' } })).status, 429);
});

test('email: no mail key, or the day’s mail used up, is said plainly', { skip }, async () => {
  const { call, env, mail } = await setup();
  mail.busy = true;
  assert.equal((await call('POST', '/email', { body: { email: 'a@b.co' } })).body.code, 'no-mail');
  delete env.RESEND_API_KEY;
  assert.equal((await call('POST', '/email', { body: { email: 'c@d.co' } })).body.code, 'no-mail');
});

test('Google and Apple: tokens checked; the same address is one account', { skip }, async () => {
  const { call, codeOf, apple, google } = await setup();
  const exp = Math.floor(Date.now() / 1000) + 600;
  const g = { iss: 'https://accounts.google.com', aud: 'web-client.apps.googleusercontent.com', sub: 'g-123', email: 'someone@example.com', email_verified: true, exp };
  // Signed by the wrong key, for someone else, run out: all refused.
  assert.equal((await call('POST', '/google', { body: { idToken: await idToken(apple, g) } })).status, 401);
  assert.equal((await call('POST', '/google', { body: { idToken: await idToken(google, { ...g, aud: 'other' }) } })).status, 401);
  assert.equal((await call('POST', '/google', { body: { idToken: await idToken(google, { ...g, exp: exp - 7200 }) } })).status, 401);
  assert.equal((await call('POST', '/google', { body: { idToken: 'nonsense' } })).status, 401);
  const first = await call('POST', '/google', { body: { idToken: await idToken(google, g) } });
  assert.equal(first.status, 200);
  assert.equal(first.body.via, 'google');
  await call('PUT', '/data/dailies', { token: first.body.token, body: { data: { k: 'v' } } });
  // The same address by email: the same account, with what Google's session saved.
  await call('POST', '/email', { body: { email: 'someone@example.com' } });
  const byMail = await call('POST', '/email/verify', { body: { email: 'someone@example.com', code: codeOf() } });
  assert.deepEqual((await call('GET', '/data/dailies', { token: byMail.body.token })).body.data, { k: 'v' });

  // Apple: needs the nonce whose hash it signed.
  const a = { iss: 'https://appleid.apple.com', aud: 'com.matisseduffield.ladder', sub: 'a-1', email: 'x@privaterelay.appleid.com', email_verified: 'true', exp, nonce: await sha('n0nce') };
  assert.equal((await call('POST', '/apple', { body: { idToken: await idToken(apple, a), nonce: 'other' } })).status, 401);
  const ap = await call('POST', '/apple', { body: { idToken: await idToken(apple, a), nonce: 'n0nce' } });
  assert.equal(ap.status, 200);
  assert.equal(ap.body.email, 'x@privaterelay.appleid.com');
  assert.deepEqual((await call('GET', '/data/dailies', { token: ap.body.token })).body.data, {});
});

test('sign out ends that session; delete removes everything', { skip }, async () => {
  const { call, codeOf, env } = await setup();
  const signIn = async () => { await call('POST', '/email', { body: { email: 'a@b.co' } }); return (await call('POST', '/email/verify', { body: { email: 'a@b.co', code: codeOf() } })).body.token; };
  const one = await signIn(), two = await signIn();
  await call('PUT', '/data/dailies', { token: one, body: { data: { k: 'v' } } });
  assert.equal((await call('POST', '/signout', { token: one })).status, 200);
  assert.equal((await call('GET', '/', { token: one })).status, 401);
  assert.equal((await call('GET', '/', { token: two })).status, 200);
  assert.equal((await call('DELETE', '/', { token: two })).status, 200);
  assert.equal((await call('GET', '/', { token: two })).status, 401);
  for (const t of ['accounts', 'logins', 'sessions', 'saves']) assert.equal(env.DB.raw.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0, t);
  // Signing in again starts afresh.
  const three = await signIn();
  assert.deepEqual((await call('GET', '/data/dailies', { token: three })).body.data, {});
});

test('housekeeping: unused accounts and old sessions go', { skip }, async () => {
  const { call, codeOf, env } = await setup();
  const { accountHousekeeping } = await load();
  await call('POST', '/email', { body: { email: 'a@b.co' } });
  await call('POST', '/email/verify', { body: { email: 'a@b.co', code: codeOf() } });
  await accountHousekeeping(env.DB, Date.now() + 100 * 864e5);
  assert.equal(env.DB.raw.prepare('SELECT COUNT(*) n FROM accounts').get().n, 1);
  await accountHousekeeping(env.DB, Date.now() + 731 * 864e5);
  for (const t of ['accounts', 'logins', 'sessions']) assert.equal(env.DB.raw.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n, 0, t);
});

test('Pencil: its own name on the code email, more room for its copy, its iPhone app may call', { skip }, async () => {
  const { worker, env, call, mail } = await setup();
  assert.equal((await call('POST', '/email', { body: { email: 'golfer@example.com', app: 'pencil' } })).status, 200);
  assert.equal(mail[0].from, 'Pencil <no-reply@teloone.au>');
  assert.match(mail[0].subject, /is your Pencil code$/);
  assert.match(mail[0].text, /^Your Pencil sign-in code is \d{6}/);
  // Anything else is Dailies, as before.
  await call('POST', '/email', { body: { email: 'other@example.com', app: '<b>x</b>' } });
  assert.equal(mail[1].from, 'Dailies <no-reply@teloone.au>');
  const token = (await call('POST', '/email/verify', { body: { email: 'golfer@example.com', code: /(\d{6})/.exec(mail[0].text)[1] } })).body.token;
  assert.ok(token);
  const big = { 'pencil.v1': 'x'.repeat(600 * 1024) };
  assert.equal((await call('PUT', '/data/pencil', { token, body: { data: big } })).status, 200);
  // Dailies' copy grows with every day played, so it has the same room; the others keep the small limit.
  assert.equal((await call('PUT', '/data/dailies', { token, body: { data: big } })).status, 200);
  assert.equal((await call('PUT', '/data/muster', { token, body: { data: big } })).status, 413);
  assert.equal((await call('GET', '/data/pencil', { token })).body.data['pencil.v1'].length, 600 * 1024);
  for (const [origin, ok] of [['app://pencil', true], ['app://dailies', true], ['app://other', false]]) {
    const res = await worker.fetch(new Request('https://dailies.teloone.au/api/account/email', { method: 'OPTIONS', headers: { Origin: origin } }), env);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), ok ? origin : null);
  }
});

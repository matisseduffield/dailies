// Error reports: the real Worker against in-memory SQLite stand-ins for each app's D1 database.
// Nothing here touches the network or a live database.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch {}
const skip = DatabaseSync ? false : 'node:sqlite is not in this Node';

const SQL = ['0001_groups.sql', '0003_oops.sql'].map(f => fs.readFileSync(path.join(__dirname, '../worker/migrations', f), 'utf8')).join('\n');
const load = () => import('../worker/worker.js').then(m => m.default);

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(SQL);
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => ({ results: [], meta: { changes: Number(db.prepare(sql).run(...args).changes) } }),
  });
  return { prepare: sql => statement(sql), async batch(s) { return Promise.all(s.map(x => x.run())); }, raw: db };
}
const report = (worker, env, body) => worker.fetch(new Request('https://dailies.teloone.au/api/oops', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(body) }), env);

test('a report is kept once, with emails, numbers, ids and addresses blanked; lost connections are not kept', { skip }, async () => {
  const worker = await load(), env = { DB: fakeD1() };
  const r = await report(worker, env, { message: 'TypeError: no name for jo@example.com 0412345678', stack: 'at go (app://dailies/slugle/lib.js?v=13:40:7)', place: '/slugle/', platform: 'i', version: '1.2.0' });
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  await report(worker, env, { message: 'TypeError: Load failed', platform: 'i' });
  const rows = env.DB.raw.prepare('SELECT * FROM oops').all();
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].message, rows[0].stack, rows[0].place, rows[0].platform, rows[0].version, rows[0].side],
    ['TypeError: no name for ~@~ #', 'at go (/slugle/lib.js:40:7)', '/slugle/', 'ios', '1.2.0', 'app']);
  const bad = await worker.fetch(new Request('https://dailies.teloone.au/api/oops', { method: 'POST', body: 'x'.repeat(9000) }), env);
  assert.equal(bad.status, 204);
});

test('the nightly run emails yesterday\'s errors from every app, once, and only when something broke', { skip }, async () => {
  const worker = await load();
  const sent = [];
  const env = { DB: fakeD1(), MUSTER_DB: fakeD1(), PENCIL_DB: fakeD1(), RESEND_API_KEY: 'k', OOPS_TO: 'me@test', MAIL_FETCH: async (url, init) => { sent.push(JSON.parse(init.body)); return new Response('{}'); } };
  await worker.scheduled({}, env);
  assert.equal(sent.length, 0);
  const now = Date.now();
  env.MUSTER_DB.raw.prepare("INSERT INTO oops VALUES ('a', 'server', 'server', '', '/api/g/~', 'Error: <boom>', 'Error\n at x (/worker.js:3:1)', 4, ?, ?)").run(now - 1000, now - 1000);
  env.PENCIL_DB.raw.prepare("INSERT INTO oops VALUES ('b', 'app', 'android', '1.1.2', '/', 'old one', '', 1, ?, ?)").run(now - 40 * 86400000, now - 40 * 86400000);
  await worker.scheduled({}, env);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to[0], 'me@test');
  assert.equal(sent[0].subject, '1 error in Muster');
  assert.match(sent[0].text, /Error: <boom>\n  Server, \/api\/g\/~: 4 times, new\n  at x \(\/worker.js:3:1\)/);
  assert.match(sent[0].html, /Error: &lt;boom&gt;/);
  // Old reports are forgotten by their own app's server, not this one.
  assert.equal(env.PENCIL_DB.raw.prepare('SELECT COUNT(*) AS n FROM oops').get().n, 1);
});

test('no email without the address or the key', { skip }, async () => {
  const worker = await load();
  let calls = 0;
  const env = { DB: fakeD1(), RESEND_API_KEY: 'k', MAIL_FETCH: async () => { calls++; return new Response('{}'); } };
  env.DB.raw.prepare("INSERT INTO oops VALUES ('a', 'app', 'web', '', '/', 'x', '', 1, ?, ?)").run(Date.now(), Date.now());
  await worker.scheduled({}, env);
  assert.equal(calls, 0);
});

test('a full table takes no new errors but still counts ones it has; quoted text is blanked in the stack too', { skip }, async () => {
  const worker = await load(), env = { DB: fakeD1() };
  const put = env.DB.raw.prepare("INSERT INTO oops VALUES (?, 'app', 'web', '', '/', 'x', '', 1, 1, 1)");
  for (let i = 0; i < 999; i++) put.run('k' + i);
  // The key of the report below, made as the Worker makes it.
  const message = 'TypeError: full test', top = '';
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(['app', 'web', '', message, top].join('|')));
  const key = [...new Uint8Array(hash).slice(0, 10)].map(b => b.toString(16).padStart(2, '0')).join('');
  put.run(key);
  await report(worker, env, { message, platform: 'w' });
  await report(worker, env, { message: 'TypeError: a new one', platform: 'w' });
  const rows = env.DB.raw.prepare('SELECT key, count FROM oops WHERE key = ? OR message LIKE ?').all(key, '%new one%');
  assert.deepEqual(rows.map(r => [r.key === key, r.count]), [[true, 2]]);
  env.DB.raw.exec('DELETE FROM oops');
  await report(worker, env, { message: 'Error: bad "my secret plan"', stack: 'Error: bad "my secret plan"\n  at x (/a.js:1:2)', platform: 'w' });
  const r = env.DB.raw.prepare('SELECT message, stack FROM oops').get();
  assert.deepEqual([r.message, r.stack], ['Error: bad "~"', 'Error: bad "~"\n  at x (/a.js:1:2)']);
});

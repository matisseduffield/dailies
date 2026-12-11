// Groups' server: the real Worker (worker/worker.js) against a real SQLite database
// built from its migration, in memory (a small stand-in for D1, as Muster's tests
// have). Nothing here touches the network or a live database.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Groups = require('../web/groups.js');

let DatabaseSync = null;
try { ({ DatabaseSync } = require('node:sqlite')); } catch {}
const skip = DatabaseSync ? false : 'node:sqlite is not in this Node';

const MIGRATION = fs.readFileSync(path.join(__dirname, '../worker/migrations/0001_groups.sql'), 'utf8');
const load = () => import('../worker/worker.js').then(m => m.default);

function fakeD1() {
  const db = new DatabaseSync(':memory:');
  db.exec(MIGRATION);
  const rows = sql => /^\s*(SELECT|WITH)/i.test(sql) || /\bRETURNING\b/i.test(sql);
  const exec = (sql, args) => (rows(sql)
    ? { results: db.prepare(sql).all(...args), meta: { changes: 0 } }
    : { results: [], meta: { changes: Number(db.prepare(sql).run(...args).changes) } });
  const statement = (sql, args = []) => ({
    bind: (...next) => statement(sql, next),
    first: async () => db.prepare(sql).get(...args) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...args) }),
    run: async () => exec(sql, args),
    now: () => exec(sql, args),
  });
  return {
    prepare: sql => statement(sql),
    async batch(stmts) {
      db.exec('BEGIN');
      try { const out = stmts.map(s => s.now()); db.exec('COMMIT'); return out; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    raw: db,
  };
}

const NOW = Date.UTC(2026, 11, 2, 10, 0, 0); // a Wednesday morning, UTC
const DAY = 864e5;
const key = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (k, n) => key(Date.parse(k + 'T00:00:00Z') + n * DAY);
const mondayOf = k => addDays(k, -((new Date(k + 'T00:00:00Z').getUTCDay() + 6) % 7));
const TODAY = key(NOW), MONDAY = mondayOf(TODAY);

// A good result for each game, with its picture.
const GOOD = {
  slugle: { g: 2, w: 1, s: 5, p: 5, h: 0, v: 'sssss' },
  hunch: { g: 2, w: 1, n: 3, v: '01200' + '12020' + '22222' },
  sorted: { g: 2, w: 1, m: 0, s: 4, t: 4, v: '0123' },
  reach: { g: 2, w: 1, n: 3, p: 3, v: '+-x' },
  cluey: { g: 2, w: 1, h: 0, t: 252, v: '....#' + '.....' + '..#..' + '.....' + '#....' },
  mend: { g: 2, w: 1, l: 3, a: 24, e: 3, u: 0, v: '2'.repeat(21) },
  dated: { g: 2, w: 1, n: 7, t: 7, l: 3, v: '1111111' },
  overland: { g: 2, w: 1, n: 4, b: 4, v: '2222' },
  splice: { g: 2, w: 1, c: 1, u: 0, v: '111111' },
  shunt: { g: 2, w: 1, n: 12, p: 12, u: 0, v: 'h' },
};
// Each game's picture made to disagree with its score.
const BAD_PICTURE = {
  slugle: 'sss',
  hunch: '22222' + '01200' + '12020',
  sorted: '01x3',
  reach: '+1x',
  cluey: '....#' + '..c..' + '..#..' + '.....' + '#....',
  mend: '2'.repeat(20),
  dated: '1111110',
  overland: '2232',
  splice: '111110',
  shunt: 'x',
};

async function setup(t, now = NOW) {
  t.mock.timers.enable({ apis: ['Date'], now });
  const worker = await load();
  const env = { DB: fakeD1() };
  const call = async (method, url, { body, raw, auth, headers = {}, ip = '203.0.113.5' } = {}) => {
    const h = { 'CF-Connecting-IP': ip, ...headers };
    if (auth) h.Authorization = `Bearer ${auth.id}.${auth.secret}`;
    const init = { method, headers: h };
    if (method === 'GET' || method === 'HEAD') {}
    else if (raw !== undefined) init.body = raw;
    else if (body !== undefined) init.body = JSON.stringify(body);
    const res = await worker.fetch(new Request('https://dailies.teloone.au' + url, init), env);
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
  };
  // A new group: { id, name, me, code, until }.
  const start = async (name = 'Thursday lot', me = 'Sam', ip) => {
    const r = await call('POST', '/api/groups', { body: { name, me }, ip });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const join = async (code, me = 'Mia', ip) => {
    const r = await call('POST', `/api/codes/${code}/join`, { body: { me }, ip });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body;
  };
  const put = (group, me, results, day = TODAY) => call('PUT', `/api/groups/${group}/days/${day}`, { body: { results }, auth: me });
  const week = (group, me, monday = MONDAY, headers) => call('GET', `/api/groups/${group}?week=${monday}`, { auth: me, headers });
  const tick = ms => t.mock.timers.tick(ms);
  const housekeeping = () => worker.scheduled({ cron: '30 3 * * *' }, env);
  return { worker, env, db: env.DB.raw, call, start, join, put, week, tick, housekeeping };
}

// ---------------------------------------------------------------- starting and joining

test('a group starts with its name, you in it, a secret and a code for a week', { skip }, async t => {
  const { start, db } = await setup(t);
  const g = await start();
  assert.match(g.id, /^[A-Za-z0-9_-]{16}$/);
  assert.match(g.me.id, /^[A-Za-z0-9_-]{16}$/);
  assert.match(g.me.secret, /^[A-Za-z0-9_-]{32}$/);
  assert.match(g.code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  assert.equal(g.name, 'Thursday lot');
  assert.equal(g.until, NOW + 7 * DAY);
  // Only a hash of the secret is kept, and nothing else of it.
  const kept = JSON.stringify(db.prepare('SELECT * FROM members').all());
  assert.ok(!kept.includes(g.me.secret));
  assert.match(db.prepare('SELECT secret_hash FROM members').get().secret_hash, /^[0-9a-f]{64}$/);
  assert.equal(db.prepare('SELECT since FROM members').get().since, TODAY);
});

test('ids and secrets are random each time', { skip }, async t => {
  const { start } = await setup(t);
  const a = await start('A', 'Sam', '198.51.100.1'), b = await start('B', 'Sam', '198.51.100.2');
  assert.notEqual(a.id, b.id);
  assert.notEqual(a.me.id, b.me.id);
  assert.notEqual(a.me.secret, b.me.secret);
});

test('starting a group needs both names, cleaned', { skip }, async t => {
  const { call } = await setup(t);
  for (const body of [{}, { name: 'Crew' }, { me: 'Sam' }, { name: '   ', me: 'Sam' }, { name: 'Crew', me: '\u0000\u0007\n' }, { name: 'Crew', me: '<<>>' }, { name: 7, me: 'Sam' }, { name: ['Crew'], me: 'Sam' }]) {
    const r = await call('POST', '/api/groups', { body });
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.deepEqual(r.body, { error: 'A name for you and for the group', code: 'bad-name' });
  }
  const r = await call('POST', '/api/groups', { body: { name: ' The\tThursday\n<b>lot</b> ' + 'x'.repeat(60), me: 'Samantha Josephine Smithers-Jones', extra: 'ignored' } });
  assert.equal(r.status, 201);
  assert.equal(r.body.name, [...'The Thursday b lot /b ' + 'x'.repeat(60)].slice(0, 40).join(''));
  assert.equal(r.body.name.length, 40);
  assert.ok(!/[<>]/.test(r.body.name));
});

test('names are cut by characters, not halves of an emoji, and crude words are starred', { skip }, async t => {
  const { call, start } = await setup(t);
  const g = await start('😀'.repeat(50), '😀'.repeat(30));
  assert.equal([...g.name].length, 40);
  // The filter is Muster's: its words are hashes. One known to it, read with a lookalike digit.
  const r = await call('PATCH', `/api/groups/${g.id}/me`, { body: { name: 'Sam 5lut sluuuut slot' }, auth: g.me });
  assert.equal(r.status, 200);
  assert.equal(r.body.name, 'Sam *** *** slot');
});

test('a code tells only the group\'s name and how many are in it; lower case is read as capitals', { skip }, async t => {
  const { start, call, join } = await setup(t);
  const g = await start();
  const r = await call('GET', `/api/codes/${g.code}`);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { name: 'Thursday lot', members: 1 });
  assert.equal((await call('GET', `/api/codes/${g.code.toLowerCase()}`)).status, 200);
  await join(g.code, 'Mia');
  assert.equal((await call('GET', `/api/codes/${g.code}`)).body.members, 2);
});

test('joining by code adds you with your own secret and moves the version on', { skip }, async t => {
  const { start, join, week, call } = await setup(t);
  const g = await start();
  const before = (await week(g.id, g.me)).body.version;
  const you = await join(g.code, 'Mia');
  assert.equal(you.id, g.id);
  assert.equal(you.name, 'Thursday lot');
  assert.match(you.me.secret, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(you.me.name, 'Mia');
  assert.notEqual(you.me.id, g.me.id);
  const board = (await week(g.id, you.me)).body;
  assert.equal(board.version, before + 1);
  assert.deepEqual(board.members.map(m => m.name), ['Sam', 'Mia']);
  const r = await call('POST', `/api/codes/${g.code}/join`, { body: { me: ' ' } });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body, { error: 'A name', code: 'bad-name' });
});

test('a group takes 20 people and then answers 409', { skip }, async t => {
  const { start, join, call } = await setup(t);
  const g = await start();
  for (let i = 1; i < 20; i++) await join(g.code, `P${i}`, `10.0.${i}.1`);
  assert.deepEqual((await call('GET', `/api/codes/${g.code}`)).body.members, 20);
  const r = await call('POST', `/api/codes/${g.code}/join`, { body: { me: 'One more' }, ip: '10.9.9.9' });
  assert.equal(r.status, 409);
  assert.deepEqual(r.body, { error: 'The group is full', code: 'full' });
});

// ---------------------------------------------------------------- who is asking

test('a wrong secret, an unknown member, another group\'s member and a gone group all answer alike', { skip }, async t => {
  const { start, call, week } = await setup(t);
  const a = await start('A', 'Sam', '10.0.0.1'), b = await start('B', 'Ivy', '10.0.0.2');
  const same = { error: 'No such group', code: 'gone' };
  const tries = [
    week(a.id, { id: a.me.id, secret: b.me.secret }),
    week(a.id, { id: 'n'.repeat(16), secret: a.me.secret }),
    week(a.id, b.me),
    week('z'.repeat(16), a.me),
    week(a.id, null),
    call('GET', `/api/groups/${a.id}?week=${MONDAY}`, { headers: { Authorization: `Basic ${a.me.id}:${a.me.secret}` } }),
    call('GET', `/api/groups/${a.id}?week=${MONDAY}`, { headers: { Authorization: `Bearer ${a.me.id}${a.me.secret}` } }),
    call('PUT', `/api/groups/${a.id}/days/${TODAY}`, { body: { results: { hunch: { g: 1 } } }, auth: b.me }),
    call('DELETE', `/api/groups/${a.id}/me`, { auth: b.me }),
    call('PATCH', `/api/groups/${a.id}`, { body: { name: 'Mine now' }, auth: b.me }),
  ];
  for (const r of await Promise.all(tries)) {
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, same);
  }
  assert.equal((await week(a.id, a.me)).body.name, 'A');
});

test('no answer ever carries a secret or a hash', { skip }, async t => {
  const { start, join, week, put, db } = await setup(t);
  const g = await start();
  const you = await join(g.code);
  await put(g.id, g.me, { hunch: GOOD.hunch });
  const text = JSON.stringify((await week(g.id, you.me)).body);
  for (const m of db.prepare('SELECT secret_hash FROM members').all()) assert.ok(!text.includes(m.secret_hash));
  assert.ok(!text.includes(g.me.secret));
  assert.deepEqual(Object.keys((await week(g.id, you.me)).body.members[0]).sort(), ['id', 'name', 'since']);
});

// ---------------------------------------------------------------- reading a week

test('a week reads members, days and the version, with an ETag and 304 when unchanged', { skip }, async t => {
  const { start, join, put, week } = await setup(t);
  const g = await start();
  const you = await join(g.code);
  await put(g.id, g.me, { hunch: GOOD.hunch, sorted: { g: 1 } });
  await put(g.id, you.me, { reach: GOOD.reach }, addDays(TODAY, -1));
  const r = await week(g.id, g.me);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('ETag'), `"${r.body.version}"`);
  assert.deepEqual(r.body, {
    id: g.id, name: 'Thursday lot', version: 4, week: MONDAY, keeper: g.me.id,
    members: [{ id: g.me.id, name: 'Sam', since: TODAY }, { id: you.me.id, name: 'Mia', since: TODAY }],
    // Sam has no Reach of their own yesterday, so Mia's comes as its grade alone.
    days: { [TODAY]: { [g.me.id]: { hunch: GOOD.hunch, sorted: { g: 1 } } }, [addDays(TODAY, -1)]: { [you.me.id]: { reach: { g: 2 } } } },
  });
  const again = await week(g.id, g.me, MONDAY, { 'If-None-Match': `"${r.body.version}"` });
  assert.equal(again.status, 304);
  assert.equal(again.headers.get('ETag'), `"${r.body.version}"`);
  assert.equal((await week(g.id, g.me, MONDAY, { 'If-None-Match': '"1"' })).status, 200);
  // Another week has nothing in it.
  assert.deepEqual((await week(g.id, g.me, addDays(MONDAY, -7))).body.days, {});
});

test('week must be a real Monday', { skip }, async t => {
  const { start, call } = await setup(t);
  const g = await start();
  for (const w of ['', addDays(MONDAY, 1), '2026-13-01', '2026-02-30', '30-11-2026', 'x']) {
    const r = await call('GET', `/api/groups/${g.id}?week=${w}`, { auth: g.me });
    assert.equal(r.status, 400, w);
    assert.deepEqual(r.body, { error: 'week is a Monday, YYYY-MM-DD', code: 'bad-request' });
  }
  assert.equal((await call('GET', `/api/groups/${g.id}`, { auth: g.me })).status, 400);
});

// ---------------------------------------------------------------- sending results

test('every game\'s good result is taken, and the first one recorded stands', { skip }, async t => {
  const { start, put, week } = await setup(t);
  const g = await start();
  const r = await put(g.id, g.me, GOOD);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { day: TODAY, games: Groups.GAMES });
  const v1 = (await week(g.id, g.me)).body.version;
  // The same again, or a different result for a game already in: nothing changes.
  const lost = { g: 0, w: 0, n: 6, v: '01200'.repeat(6) };
  const again = await put(g.id, g.me, { hunch: lost, slugle: GOOD.slugle });
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.games, Groups.GAMES);
  const board = (await week(g.id, g.me)).body;
  assert.equal(board.version, v1);
  assert.deepEqual(board.days[TODAY][g.me.id].hunch, GOOD.hunch);
});

test('games are merged one by one, in either order, and the version moves only when one is added', { skip }, async t => {
  const { start, put, week } = await setup(t);
  const g = await start();
  const v0 = (await week(g.id, g.me)).body.version;
  assert.deepEqual((await put(g.id, g.me, { reach: GOOD.reach })).body.games, ['reach']);
  assert.deepEqual((await put(g.id, g.me, { reach: GOOD.reach, hunch: GOOD.hunch })).body.games, ['hunch', 'reach']);
  assert.equal((await week(g.id, g.me)).body.version, v0 + 2);
  await put(g.id, g.me, { hunch: GOOD.hunch });
  assert.equal((await week(g.id, g.me)).body.version, v0 + 2);
});

test('an older game\'s { g } alone is taken; with a picture and no score it is not', { skip }, async t => {
  const { start, put } = await setup(t);
  const g = await start();
  assert.equal((await put(g.id, g.me, { mend: { g: 1 }, dated: { g: 0 } })).status, 200);
  assert.equal((await put(g.id, g.me, { cluey: { g: 1, v: '#########' } })).status, 422);
});

test('a result is refused whole, 422, when anything in it is wrong', { skip }, async t => {
  const { start, put, week, tick } = await setup(t);
  const g = await start();
  const wrong = {
    'an unknown game': { nope: { g: 1 } },
    'a name only inherited': { toString: { g: 1 } },
    'no grade': { hunch: { w: 1, n: 3 } },
    'a grade of 3': { hunch: { g: 3 } },
    'a grade that is a string': { hunch: { g: '1' } },
    'a grade that disagrees': { hunch: { ...GOOD.hunch, g: 1 } },
    'a missing field': { reach: { g: 2, w: 1, n: 3 } },
    'an extra field': { reach: { ...GOOD.reach, z: 1 } },
    'a field out of range': { hunch: { g: 0, w: 0, n: 7 } },
    'a field below range': { sorted: { g: 2, w: 1, m: -1, s: 4, t: 4 } },
    'a fraction': { cluey: { g: 1, w: 1, h: 1.5, t: 3 } },
    'a number as a string': { overland: { g: 2, w: 1, n: '4', b: 4 } },
    'slugle lost': { slugle: { g: 0, w: 0, s: 5, p: 5, h: 0 } },
    'a picture too long': { mend: { g: 0, w: 0, l: 0, a: 40, e: 0, u: 1, v: '0'.repeat(82) } },
    'a picture that is not a string': { shunt: { ...GOOD.shunt, v: 1 } },
    'a result that is a list': { hunch: [2] },
    'a result that is null': { hunch: null },
    'one good and one bad': { hunch: GOOD.hunch, reach: { g: 2 , w: 1, n: 9, p: 3 } },
  };
  for (const [why, results] of Object.entries(wrong)) {
    const r = await put(g.id, g.me, results);
    assert.equal(r.status, 422, why);
    assert.equal(r.body.code, 'bad-result', why);
    assert.match(r.body.error, /^Not a result for /, why);
  }
  tick(61 * 1000);
  for (const [game, v] of Object.entries(BAD_PICTURE)) {
    const r = await put(g.id, g.me, { [game]: { ...GOOD[game], v } });
    assert.equal(r.status, 422, game);
  }
  tick(61 * 1000); // past the write limit's minute
  for (const results of [undefined, null, [], {}, 'hunch', [{ hunch: { g: 1 } }]]) {
    const r = await put(g.id, g.me, results);
    assert.equal(r.status, 422);
    assert.deepEqual(r.body, { error: 'results: { game: result }', code: 'bad-result' });
  }
  assert.deepEqual((await week(g.id, g.me)).body.days, {});
});

test('the server\'s rule for a result is the pages\' rule (Groups.check), case by case', { skip }, async t => {
  const { start, put, tick } = await setup(t);
  const g = await start();
  // A small seeded random, so a failure can be run again.
  let a = 12345;
  const rnd = () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; };
  const pick = list => list[Math.floor(rnd() * list.length)];
  const ALPHABET = '012x+-/#.crhs|3';
  let taken = 0;
  for (let i = 0; i < 400; i++) {
    const game = pick(Groups.GAMES), spec = Groups.SPEC[game];
    const r = { ...GOOD[game] };
    for (const [k, [lo, hi]] of Object.entries(spec.fields)) if (rnd() < 0.3) r[k] = pick([lo - 1, lo, hi, hi + 1, Math.floor((lo + hi) / 2), lo + 0.5]);
    if (rnd() < 0.5) { const n = pick([0, 1, 3, 5, 9, 15, 16, 25, 81, 82]); r.v = Array.from({ length: n }, () => pick(rnd() < 0.7 ? [...GOOD[game].v || 'h', ''].filter(Boolean) : [...ALPHABET])).join(''); }
    if (rnd() < 0.1) delete r.v;
    if (rnd() < 0.05) r.extra = 1;
    if (rnd() < 0.05) delete r[pick(Object.keys(spec.fields))];
    r.g = rnd() < 0.7 && Object.keys(spec.fields).every(k => Number.isInteger(r[k])) ? Groups.gradeFrom(game, r) : pick([0, 1, 2]);
    const want = Groups.check(game, r) ? 200 : 422;
    if (want === 200) taken++;
    const got = await put(g.id, g.me, { [game]: r });
    assert.equal(got.status, want, `${game} ${JSON.stringify(r)}`);
    tick(2100); // under the write limit
  }
  assert.ok(taken > 40, `only ${taken} good cases`);
});

test('only today or yesterday somewhere on Earth is taken, and not before the day before you joined', { skip }, async t => {
  // 10:00 UTC: it is already tomorrow from UTC+14, and yesterday still from UTC-12 until noon.
  const { start, put } = await setup(t);
  const g = await start();
  const status = async day => (await put(g.id, g.me, { hunch: { g: 1 } }, day)).status;
  assert.equal(await status(addDays(TODAY, 1)), 200);
  assert.equal(await status(TODAY), 200);
  assert.equal(await status(addDays(TODAY, -1)), 200);
  for (const day of [addDays(TODAY, 2), addDays(TODAY, -2), addDays(TODAY, -7), addDays(TODAY, 7), '2026-02-30', '2026-13-01', '2020-01-01']) {
    const r = await put(g.id, g.me, { hunch: { g: 1 } }, day);
    assert.equal(r.status, 400, day);
  }
  const r = await put(g.id, g.me, { hunch: { g: 1 } }, addDays(TODAY, -3));
  assert.deepEqual(r.body, { error: 'Not a day this group takes', code: 'bad-day' });
  // A day out of range is 400 even with a result that would fail the check: the day decides first.
  assert.equal((await put(g.id, g.me, { hunch: { g: 3 } }, addDays(TODAY, -3))).status, 400);
});

test('the day window follows the clock: late in the UTC day, two days back is gone and tomorrow is today somewhere', { skip }, async t => {
  const late = Date.UTC(2026, 11, 2, 23, 0, 0);
  const { start, put, tick } = await setup(t, late - 3 * DAY);
  const g = await start();
  tick(3 * DAY);
  const status = async day => (await put(g.id, g.me, { hunch: { g: 1 } }, day)).status;
  const today = key(late);
  assert.equal(await status(addDays(today, 1)), 200);
  assert.equal(await status(addDays(today, -1)), 200); // yesterday from UTC-12 is today -1
  assert.equal(await status(addDays(today, -2)), 400);
  assert.equal(await status(addDays(today, 2)), 400);
});

test('a member who joined today cannot send for two days before', { skip }, async t => {
  const { start, put } = await setup(t, Date.UTC(2026, 11, 2, 1, 0, 0));
  const g = await start();
  const today = '2026-12-02';
  // At 01:00 UTC the window runs from 2026-11-30 (yesterday at UTC-12); joining today stops it at 12-01.
  assert.equal((await put(g.id, g.me, { hunch: { g: 1 } }, '2026-12-01')).status, 200);
  assert.equal((await put(g.id, g.me, { hunch: { g: 1 } }, '2026-11-30')).status, 400);
  assert.equal((await put(g.id, g.me, { hunch: { g: 1 } }, today)).status, 200);
});

// ---------------------------------------------------------------- names, leaving, codes, reports

test('anyone in the group may rename it, and themselves; each moves the version', { skip }, async t => {
  const { start, join, call, week } = await setup(t);
  const g = await start();
  const you = await join(g.code);
  const v = (await week(g.id, g.me)).body.version;
  const r = await call('PATCH', `/api/groups/${g.id}`, { body: { name: '  Thursdays\n' }, auth: you.me });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { name: 'Thursdays' });
  const me = await call('PATCH', `/api/groups/${g.id}/me`, { body: { name: 'Samuel' }, auth: g.me });
  assert.deepEqual(me.body, { name: 'Samuel' });
  const board = (await week(g.id, you.me)).body;
  assert.equal(board.name, 'Thursdays');
  assert.equal(board.members[0].name, 'Samuel');
  assert.equal(board.version, v + 2);
  for (const body of [{}, { name: '' }, { name: '<>' }, { name: 5 }]) {
    assert.equal((await call('PATCH', `/api/groups/${g.id}`, { body, auth: g.me })).status, 400);
    assert.equal((await call('PATCH', `/api/groups/${g.id}/me`, { body, auth: g.me })).status, 400);
  }
  assert.equal((await week(g.id, you.me)).body.version, v + 2);
});

test('leaving erases you and your results; the others\' board loses your row', { skip }, async t => {
  const { start, join, put, call, week, db } = await setup(t);
  const g = await start();
  const you = await join(g.code, 'Mia');
  await put(g.id, you.me, { hunch: GOOD.hunch });
  const r = await call('DELETE', `/api/groups/${g.id}/me`, { auth: you.me });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM results WHERE member_id = ?').get(you.me.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM members WHERE id = ?').get(you.me.id).n, 0);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM members').all()).includes('Mia'));
  const board = (await week(g.id, g.me)).body;
  assert.deepEqual(board.members.map(m => m.name), ['Sam']);
  assert.deepEqual(board.days, {});
  assert.equal((await week(g.id, you.me)).status, 404);
  // Leaving again is the same 404 as any stranger.
  assert.equal((await call('DELETE', `/api/groups/${g.id}/me`, { auth: you.me })).status, 404);
});

test('the last one out takes the group and its code with them', { skip }, async t => {
  const { start, call, put, db } = await setup(t);
  const g = await start();
  await put(g.id, g.me, { hunch: GOOD.hunch });
  assert.equal((await call('DELETE', `/api/groups/${g.id}/me`, { auth: g.me })).status, 200);
  for (const table of ['groups', 'members', 'results', 'codes']) assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  assert.equal((await call('GET', `/api/codes/${g.code}`)).status, 404);
});

test('Invite gives the live code as it is, never stretched, and a new one once it has ended', { skip }, async t => {
  const { start, call, tick } = await setup(t);
  const g = await start();
  tick(3 * DAY);
  const r = await call('POST', `/api/groups/${g.id}/code`, { auth: g.me });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { code: g.code, until: NOW + 7 * DAY });
  tick(4 * DAY);
  assert.equal((await call('GET', `/api/codes/${g.code}`)).status, 404);
  const fresh = await call('POST', `/api/groups/${g.id}/code`, { auth: g.me });
  assert.match(fresh.body.code, /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/);
  assert.equal(fresh.body.until, NOW + 14 * DAY);
  assert.equal((await call('GET', `/api/codes/${fresh.body.code}`)).body.name, 'Thursday lot');
});

test('New code ends the old one at once', { skip }, async t => {
  const { start, call, db } = await setup(t);
  const g = await start();
  const r = await call('POST', `/api/groups/${g.id}/code`, { body: { fresh: true }, auth: g.me });
  assert.equal(r.status, 200);
  assert.notEqual(r.body.code, g.code);
  assert.equal(r.body.until, NOW + 7 * DAY);
  const miss = await call('GET', `/api/codes/${g.code}`);
  assert.deepEqual([miss.status, miss.body.code], [404, 'no-code']);
  assert.equal((await call('POST', `/api/codes/${g.code}/join`, { body: { me: 'Late' } })).status, 404);
  assert.equal((await call('GET', `/api/codes/${r.body.code}`)).status, 200);
  assert.deepEqual(db.prepare('SELECT code FROM codes').all().map(x => x.code), [r.body.code]);
});

test('a code that has run out may be given to another group; a live one never is', { skip }, async t => {
  const { start, db, call, tick } = await setup(t);
  const a = await start('A', 'Sam', '10.0.0.1');
  tick(8 * DAY);
  // From here every code drawn is A's old one.
  const L = 'BCDFGHJKLMNPQRSTVWXZ', real = crypto.getRandomValues.bind(crypto);
  t.mock.method(crypto, 'getRandomValues', arr => (arr.length === 8 ? (arr.set([...a.code].map(c => L.indexOf(c)).concat([0, 0, 0, 0])), arr) : real(arr)));
  const b = await call('POST', '/api/groups', { body: { name: 'B', me: 'Ivy' }, ip: '10.0.0.2' });
  assert.equal(b.status, 201);
  assert.equal(b.body.code, a.code);
  assert.equal((await call('GET', `/api/codes/${a.code}`)).body.name, 'B');
  // Now it is B's and live: nobody else can have it, and nothing half-made is left behind.
  const c = await call('POST', '/api/groups', { body: { name: 'C', me: 'Jack' }, ip: '10.0.0.3' });
  assert.equal(c.status, 503);
  assert.deepEqual(db.prepare('SELECT name FROM groups ORDER BY name').all().map(r => r.name), ['A', 'B']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM members').get().n, 2);
  assert.equal((await call('POST', `/api/groups/${a.id}/code`, { auth: a.me })).status, 503);
  assert.equal((await call('GET', `/api/codes/${a.code}`)).body.name, 'B');
});

test('a report is kept once per member per group per day, with a copy of the names', { skip }, async t => {
  const { start, join, call, db, tick } = await setup(t);
  const g = await start();
  const you = await join(g.code, 'Mia');
  for (let i = 0; i < 3; i++) {
    const r = await call('POST', `/api/groups/${g.id}/report`, { body: {}, auth: you.me });
    assert.equal(r.status, 202);
    assert.deepEqual(r.body, { ok: true });
  }
  await call('POST', `/api/groups/${g.id}/report`, { auth: g.me });
  const rows = db.prepare('SELECT * FROM reports ORDER BY at').all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].group_name, 'Thursday lot');
  assert.deepEqual(JSON.parse(rows[0].names), ['Sam', 'Mia']);
  assert.equal(rows[0].member_id, null);
  tick(DAY + 1000);
  await call('POST', `/api/groups/${g.id}/report`, { auth: you.me });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 3);
});

test('a person can be reported: who reported, whom, and their name as it stood are kept', { skip }, async t => {
  const { start, join, call, db } = await setup(t);
  const g = await start();
  const you = await join(g.code, 'Mia');
  const r = await call('POST', `/api/groups/${g.id}/report`, { body: { member: you.me.id }, auth: g.me });
  assert.deepEqual([r.status, r.body], [202, { ok: true }]);
  // Once a day about the same person; the group itself is another thing.
  await call('POST', `/api/groups/${g.id}/report`, { body: { member: you.me.id }, auth: g.me });
  await call('POST', `/api/groups/${g.id}/report`, { body: {}, auth: g.me });
  const rows = db.prepare('SELECT by_member, member_id, member_name, group_name, names FROM reports ORDER BY member_id IS NULL').all();
  assert.deepEqual(rows.map(x => [x.by_member, x.member_id, x.member_name, x.group_name]), [[g.me.id, you.me.id, 'Mia', 'Thursday lot'], [g.me.id, null, null, 'Thursday lot']]);
  // Not yourself, nobody unknown, nobody in another group.
  const other = await start('Other', 'Ivy', '10.7.7.7');
  for (const member of [g.me.id, 'n'.repeat(16), other.me.id, 7]) {
    const no = await call('POST', `/api/groups/${g.id}/report`, { body: { member }, auth: g.me });
    assert.deepEqual([no.status, no.body.code], [404, 'no-member'], String(member));
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 2);
});

test('reports are kept by one function, noteReport, and nothing new is open to the public', { skip }, async t => {
  const source = fs.readFileSync(path.join(__dirname, '../worker/worker.js'), 'utf8').replace(/\r/g, '');
  assert.equal((source.match(/INSERT INTO reports/g) || []).length, 1);
  assert.match(source, /async function noteReport\(env, report\) \{\n  await env\.DB\.prepare\(\n    'INSERT INTO reports/);
  assert.match(source, /email is wired in here when the Worker is deployed/);
  assert.equal((source.match(/noteReport\(env, /g) || []).length, 2); // the function and its one call
  assert.doesNotMatch(source, /\bfetch\([^)]*(mail|smtp|resend|sendgrid)/i);
  const { start, call } = await setup(t);
  const g = await start();
  for (const url of ['/api/reports', `/api/groups/${g.id}/reports`, '/api/report']) {
    for (const auth of [undefined, g.me]) assert.equal((await call('GET', url, { auth })).status, 404, url);
  }
});

test('only the keeper may remove someone: the starter, then whoever has been in longest', { skip }, async t => {
  const { start, join, put, call, week, db, tick } = await setup(t);
  const g = await start();
  const mia = await join(g.code, 'Mia', '10.5.5.1');
  tick(1000);
  const ben = await join(g.code, 'Ben', '10.5.5.2');
  tick(1000);
  const ivy = await join(g.code, 'Ivy', '10.5.5.4');
  await put(g.id, mia.me, { hunch: GOOD.hunch });
  // The week says who the keeper is.
  assert.equal((await week(g.id, ben.me)).body.keeper, g.me.id);
  // Anyone else is turned away, and nothing changes.
  const no = await call('DELETE', `/api/groups/${g.id}/members/${mia.me.id}`, { auth: ben.me });
  assert.deepEqual([no.status, no.body], [403, { error: 'Only the keeper can remove someone', code: 'not-keeper' }]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM members WHERE id = ?').get(mia.me.id).n, 1);
  // The keeper may: their results go, and their phone is told the group is gone.
  const v = (await week(g.id, g.me)).body.version;
  const r = await call('DELETE', `/api/groups/${g.id}/members/${mia.me.id}`, { auth: g.me });
  assert.deepEqual([r.status, r.body], [200, { ok: true }]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM results WHERE member_id = ?').get(mia.me.id).n, 0);
  const board = (await week(g.id, g.me)).body;
  assert.deepEqual(board.members.map(m => m.name), ['Sam', 'Ben', 'Ivy']);
  assert.equal(board.version, v + 1);
  for (const asked of [week(g.id, mia.me), put(g.id, mia.me, { sorted: { g: 1 } })]) {
    const gone = await asked;
    assert.deepEqual([gone.status, gone.body], [404, { error: 'No such group', code: 'gone' }]);
  }
  // Again, someone unknown, or someone in another group: no such person. Yourself: leave instead.
  const other = await start('Other', 'Zed', '10.5.5.3');
  for (const id of [mia.me.id, 'n'.repeat(16), other.me.id]) {
    const none = await call('DELETE', `/api/groups/${g.id}/members/${id}`, { auth: g.me });
    assert.deepEqual([none.status, none.body.code], [404, 'no-member'], id);
  }
  assert.equal((await call('DELETE', `/api/groups/${g.id}/members/${g.me.id}`, { auth: g.me })).status, 400);
  assert.equal((await call('GET', `/api/groups/${g.id}/members/${ben.me.id}`, { auth: g.me })).status, 405);
  // The starter leaves: the keeper is now whoever has been in longest.
  await call('DELETE', `/api/groups/${g.id}/me`, { auth: g.me });
  assert.equal((await week(g.id, ivy.me)).body.keeper, ben.me.id);
  assert.equal((await call('DELETE', `/api/groups/${g.id}/members/${ben.me.id}`, { auth: ivy.me })).status, 403);
  assert.equal((await call('DELETE', `/api/groups/${g.id}/members/${ivy.me.id}`, { auth: ben.me })).status, 200);
});

test('a rename goes through the word filter, and a group is renamed six times an hour at most', { skip }, async t => {
  const { start, join, call, tick } = await setup(t);
  const g = await start();
  const you = await join(g.code, 'Mia');
  const r = await call('PATCH', `/api/groups/${g.id}`, { body: { name: 'The 5lut club' }, auth: you.me });
  assert.equal(r.body.name, 'The *** club');
  for (let i = 0; i < 5; i++) assert.equal((await call('PATCH', `/api/groups/${g.id}`, { body: { name: `Name ${i}` }, auth: i % 2 ? g.me : you.me })).status, 200);
  const no = await call('PATCH', `/api/groups/${g.id}`, { body: { name: 'One more' }, auth: g.me });
  assert.deepEqual([no.status, no.body.code], [429, 'too-many']);
  // Your own name is not held by it.
  assert.equal((await call('PATCH', `/api/groups/${g.id}/me`, { body: { name: 'Samuel' }, auth: g.me })).status, 200);
  tick(60 * 60 * 1000 + 1);
  assert.equal((await call('PATCH', `/api/groups/${g.id}`, { body: { name: 'Later' }, auth: g.me })).status, 200);
});

// ---------------------------------------------------------------- no spoilers

test('until you have finished a game that day, other people\'s results on it come as their grade alone', { skip }, async t => {
  const { start, join, put, week } = await setup(t);
  const g = await start();
  const mia = await join(g.code, 'Mia');
  // Mia's Overland gives the shortest route (best 4); her Slugle, par.
  const overland = { g: 1, w: 1, n: 6, b: 4, v: '221122' }, slugle = { g: 1, w: 1, s: 7, p: 5, h: 1, v: 'sshssss' };
  await put(g.id, mia.me, { overland, slugle, sorted: { g: 0, w: 0, m: 4, s: 1, t: 4, v: '0xxxx' } });
  const held = (await week(g.id, g.me)).body.days[TODAY][mia.me.id];
  assert.deepEqual(held, { slugle: { g: 1 }, sorted: { g: 0 }, overland: { g: 1 } });
  // Mia's own always come whole.
  assert.deepEqual((await week(g.id, mia.me)).body.days[TODAY][mia.me.id], { slugle, sorted: { g: 0, w: 0, m: 4, s: 1, t: 4, v: '0xxxx' }, overland });
  // Once Sam's Overland is in, Mia's comes whole; her Slugle stays a grade.
  await put(g.id, g.me, { overland: { g: 0, w: 0, n: 9, b: 4, v: '011101110' } });
  const after = (await week(g.id, g.me)).body.days[TODAY][mia.me.id];
  assert.deepEqual(after.overland, overland);
  assert.deepEqual(after.slugle, { g: 1 });
  // Yesterday's Overland is another day: held until Sam has one for that day too.
  await put(g.id, mia.me, { overland: { g: 2, w: 1, n: 4, b: 4, v: '2222' } }, addDays(TODAY, -1));
  assert.deepEqual((await week(g.id, g.me)).body.days[addDays(TODAY, -1)][mia.me.id].overland, { g: 2 });
  // Nothing held back ever carries a number or picture, whatever the game.
  await put(g.id, mia.me, GOOD);
  for (const r of Object.values((await week(g.id, g.me)).body.days[TODAY][mia.me.id])) if (!('w' in r)) assert.deepEqual(Object.keys(r), ['g']);
});

// ---------------------------------------------------------------- limits

test('ten wrong codes an hour from one network, then 429 until the hour is up; hits do not count', { skip }, async t => {
  const { start, call, tick, db } = await setup(t);
  const g = await start('A', 'Sam', '10.1.1.1');
  for (let i = 0; i < 5; i++) assert.equal((await call('GET', `/api/codes/${g.code}`)).status, 200);
  for (let i = 0; i < 10; i++) {
    const r = await call(i % 2 ? 'GET' : 'POST', i % 2 ? '/api/codes/AAAA' : '/api/codes/AAAA/join', { body: { me: 'x' } });
    assert.equal(r.status, 404);
    assert.deepEqual(r.body, { error: 'No such code', code: 'no-code' });
  }
  const r = await call('GET', `/api/codes/${g.code}`);
  assert.equal(r.status, 429);
  assert.deepEqual(r.body, { error: 'Too many tries', code: 'too-many' });
  assert.equal((await call('POST', `/api/codes/${g.code}/join`, { body: { me: 'x' } })).status, 429);
  // Another network is not held up.
  assert.equal((await call('GET', `/api/codes/${g.code}`, { ip: '2001:db8:1:2:3:4:5:6' })).status, 200);
  // The address is kept only as a short hashed stub.
  const stubs = db.prepare('SELECT who FROM guesses').all();
  assert.equal(stubs.length, 1);
  assert.match(stubs[0].who, /^[0-9a-f]{16}$/);
  assert.ok(!JSON.stringify(db.prepare('SELECT * FROM counts').all()).includes('203.0.113.5'));
  tick(60 * 60 * 1000 + 1);
  assert.equal((await call('GET', `/api/codes/${g.code}`)).status, 200);
});

test('an IPv6 address counts by its network, written out in full first, so no part of the host is kept', { skip }, async t => {
  const { call } = await setup(t);
  const miss = ip => call('GET', '/api/codes/AAAA', { ip });
  for (const ip of ['2001:db8::1', '2001:db8::2', '2001:DB8:0:0:1:2:3:4', '2001:db8:0:0::ff', '2001:0db8:0000:0000:9::9']) assert.equal((await miss(ip)).status, 404, ip);
  for (let i = 0; i < 5; i++) await miss('2001:db8::' + (i + 10));
  // All one network: the eleventh miss is 429. Another /64 is not held up.
  assert.equal((await miss('2001:db8::abcd')).status, 429);
  assert.equal((await miss('2001:db8:0:1::1')).status, 404);
  assert.equal((await miss('2001:db8:1::1')).status, 404);
});

test('a network may start ten groups a day', { skip }, async t => {
  const { call, tick } = await setup(t);
  for (let i = 0; i < 10; i++) assert.equal((await call('POST', '/api/groups', { body: { name: `G${i}`, me: 'Sam' } })).status, 201);
  assert.equal((await call('POST', '/api/groups', { body: { name: 'G', me: 'Sam' } })).status, 429);
  assert.equal((await call('POST', '/api/groups', { body: { name: 'G', me: 'Sam' }, ip: '10.2.2.2' })).status, 201);
  tick(864e5 + 1);
  assert.equal((await call('POST', '/api/groups', { body: { name: 'G', me: 'Sam' } })).status, 201);
});

test('a network may join twenty times an hour', { skip }, async t => {
  const { start, call, tick } = await setup(t);
  const codes = [];
  for (let i = 0; i < 2; i++) codes.push((await start(`G${i}`, 'Sam', `10.3.3.${i}`)).code);
  let n = 0;
  for (let i = 0; i < 20; i++) n += (await call('POST', `/api/codes/${codes[i % 2]}/join`, { body: { me: `P${i}` } })).status === 201;
  assert.equal(n, 20);
  assert.equal((await call('POST', `/api/codes/${codes[0]}/join`, { body: { me: 'More' } })).status, 429);
  tick(60 * 60 * 1000 + 1);
  assert.equal((await call('POST', `/api/codes/${codes[0]}/join`, { body: { me: 'More' } })).status, 201);
});

test('a member may make thirty changes a minute; reading is not counted', { skip }, async t => {
  const { start, put, week, call, tick } = await setup(t);
  const g = await start();
  for (let i = 0; i < 30; i++) assert.equal((await put(g.id, g.me, { hunch: { g: 1 } })).status, 200);
  assert.equal((await put(g.id, g.me, { hunch: { g: 1 } })).status, 429);
  assert.equal((await call('PATCH', `/api/groups/${g.id}/me`, { body: { name: 'X' }, auth: g.me })).status, 429);
  assert.equal((await week(g.id, g.me)).status, 200);
  tick(60 * 1000 + 1);
  assert.equal((await put(g.id, g.me, { hunch: { g: 1 } })).status, 200);
});

// ---------------------------------------------------------------- bodies, methods, paths

test('bodies over 2 KB are 413, with or without a length said; bad JSON is 400', { skip }, async t => {
  const { start, call } = await setup(t);
  const g = await start();
  const big = JSON.stringify({ name: 'x'.repeat(3000), me: 'Sam' });
  assert.equal((await call('POST', '/api/groups', { raw: big })).status, 413);
  assert.equal((await call('PUT', `/api/groups/${g.id}/days/${TODAY}`, { raw: big, auth: g.me })).status, 413);
  assert.equal((await call('GET', `/api/codes/${g.code}`, { raw: undefined, headers: { 'Content-Length': '99999' } })).status, 413);
  const just = JSON.stringify({ name: 'G', me: 'x'.repeat(2048 - 20) });
  assert.equal(Buffer.byteLength(just), 2048);
  assert.equal((await call('POST', '/api/groups', { raw: just })).status, 201);
  for (const [raw, error] of [['{', 'Not JSON'], ['[1]', 'Not an object'], ['null', 'Not an object'], ['"x"', 'Not an object']]) {
    const r = await call('POST', '/api/groups', { raw });
    assert.equal(r.status, 400);
    assert.deepEqual(r.body, { error, code: 'bad-request' });
  }
});

test('wrong methods are 405 and unknown paths 404', { skip }, async t => {
  const { start, call } = await setup(t);
  const g = await start();
  assert.equal((await call('GET', '/api/groups')).status, 405);
  assert.equal((await call('POST', `/api/codes/${g.code}`)).status, 405);
  assert.equal((await call('GET', `/api/codes/${g.code}/join`)).status, 405);
  for (const [method, url] of [['PUT', `/api/groups/${g.id}`], ['GET', `/api/groups/${g.id}/me`], ['GET', `/api/groups/${g.id}/code`], ['DELETE', `/api/groups/${g.id}`], ['GET', `/api/groups/${g.id}/days/${TODAY}`]]) {
    const r = await call(method, url, { auth: g.me });
    assert.equal(r.status, 405, `${method} ${url}`);
    assert.deepEqual(r.body, { error: 'Not allowed', code: 'not-allowed' });
  }
  // Without a member, even a wrong method is just "no such group".
  assert.equal((await call('PUT', `/api/groups/${g.id}`)).status, 404);
  for (const url of ['/api/', '/api/nothing', '/api/groups/short', `/api/groups/${g.id}/days/today`, `/api/groups/${g.id}/other`]) {
    assert.equal((await call('GET', url, { auth: g.me })).status, 404, url);
  }
});

test('every answer is private and never kept', { skip }, async t => {
  const { start, call } = await setup(t);
  const g = await start();
  for (const r of [await call('GET', `/api/codes/${g.code}`), await call('GET', '/api/codes/AAAA'), await call('GET', `/api/groups/${g.id}?week=${MONDAY}`, { auth: g.me })]) {
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
    assert.equal(r.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal(r.headers.get('X-Robots-Tag'), 'noindex');
    assert.equal(r.headers.get('Content-Type'), 'application/json');
  }
});

test('without its database (the slugle and ladder Workers) the API is 503 and the rest as before', { skip }, async t => {
  const worker = await load();
  for (const env of [undefined, {}]) {
    const r = await worker.fetch(new Request('https://slugle.example/api/groups', { method: 'POST', body: '{}' }), env);
    assert.equal(r.status, 503);
    assert.deepEqual(await r.json(), { error: 'Try again', code: 'try-again' });
  }
  assert.equal((await worker.fetch(new Request('https://slugle.example/now'))).status, 200);
});

test('a fault in the database is a 503 that says nothing more', { skip }, async t => {
  const worker = await load();
  const broken = { prepare() { throw new Error('secret detail Sam'); }, batch() { throw new Error('x'); } };
  const r = await worker.fetch(new Request('https://dailies.teloone.au/api/groups', { method: 'POST', body: JSON.stringify({ name: 'G', me: 'Sam' }) }), { DB: broken });
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { error: 'Try again', code: 'try-again' });
});

// ---------------------------------------------------------------- CORS

test('CORS answers the site and the two apps, and no one else: not a computer\'s own test server either', { skip }, async t => {
  const { start, call } = await setup(t);
  const g = await start();
  for (const origin of ['https://dailies.teloone.au', 'https://appassets.androidplatform.net', 'app://dailies']) {
    const pre = await call('OPTIONS', `/api/groups/${g.id}/days/${TODAY}`, { headers: { Origin: origin, 'Access-Control-Request-Method': 'PUT', 'Access-Control-Request-Headers': 'authorization, content-type' } });
    assert.equal(pre.status, 204, origin);
    assert.equal(pre.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(pre.headers.get('Access-Control-Allow-Methods'), 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    assert.equal(pre.headers.get('Access-Control-Allow-Headers'), 'Authorization, Content-Type, If-None-Match');
    assert.equal(pre.headers.get('Access-Control-Allow-Credentials'), null);
    assert.match(pre.headers.get('Vary'), /Origin/);
    const r = await call('GET', `/api/groups/${g.id}?week=${MONDAY}`, { auth: g.me, headers: { Origin: origin } });
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), origin);
    assert.equal(r.headers.get('Access-Control-Expose-Headers'), 'ETag');
    // Refusals carry it too, so the page can read why.
    assert.equal((await call('GET', '/api/codes/AAAA', { headers: { Origin: origin }, ip: '10.8.8.8' })).headers.get('Access-Control-Allow-Origin'), origin);
  }
  for (const origin of ['https://evil.example', 'https://dailies.teloone.au.evil.example', 'http://dailies.teloone.au', 'app://other', 'null', 'http://localhost.evil.example', 'http://localhost:5207', 'http://127.0.0.1:8080', 'http://localhost']) {
    const pre = await call('OPTIONS', '/api/groups', { headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' } });
    assert.equal(pre.status, 403, origin);
    assert.equal(pre.headers.get('Access-Control-Allow-Origin'), null);
    const r = await call('GET', `/api/codes/${g.code}`, { headers: { Origin: origin } });
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), null, origin);
  }
  assert.equal((await call('GET', `/api/codes/${g.code}`)).headers.get('Access-Control-Allow-Origin'), null);
});

// ---------------------------------------------------------------- links

test('an invite link goes on to the home page, which offers to join', { skip }, async () => {
  const worker = await load();
  const get = p => worker.fetch(new Request('https://dailies.teloone.au' + p));
  for (const [p, code] of [['/g/BXMT', 'BXMT'], ['/g/bxmt', 'BXMT'], ['/g/QHRN/', 'QHRN']]) {
    const r = await get(p);
    assert.equal(r.status, 302);
    assert.equal(r.headers.get('Location'), `/?join=${code}`);
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
  }
  assert.equal((await get('/g/BXM')).status, 404);
  assert.equal((await get('/g/BXMTX')).status, 404);
  assert.equal((await worker.fetch(new Request('https://dailies.teloone.au/g/BXMT', { method: 'POST' }))).status, 405);
});

test('the apps\' link files: Apple\'s names the app for /g/*; Android\'s names both its signing keys', { skip }, async () => {
  const worker = await load();
  const r = await worker.fetch(new Request('https://dailies.teloone.au/.well-known/apple-app-site-association'));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('Content-Type'), 'application/json');
  assert.deepEqual(await r.json(), { applinks: { details: [{ appIDs: ['4CN49LRZ9H.com.matisseduffield.ladder'], components: [{ '/': '/g/*' }] }] } });
  const a = await worker.fetch(new Request('https://dailies.teloone.au/.well-known/assetlinks.json'));
  assert.equal(a.status, 200);
  assert.equal(a.headers.get('Content-Type'), 'application/json');
  assert.deepEqual(await a.json(), [{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: 'com.matisseduffield.ladder', sha256_cert_fingerprints: [
      '99:51:23:22:7C:D8:A2:B0:3F:CB:94:4D:86:E4:66:98:78:43:E4:E4:75:69:3A:48:A1:77:D1:26:73:E3:A0:DD',
      '5D:41:B0:7F:2A:8E:22:B5:24:41:76:E2:71:E6:0F:87:0E:E7:25:9B:CA:52:5E:FE:2C:D9:75:4C:25:B8:3D:B5',
    ] },
  }]);
});

test('the old addresses send pages on to the site, and keep answering everything the apps and older pages ask for', { skip }, async t => {
  const worker = await load();
  t.mock.method(globalThis, 'fetch', async () => new Response('x', { status: 200 }));
  const get = (host, p) => worker.fetch(new Request(`https://${host}${p}`));
  for (const host of ['slugle.matisseduffield.workers.dev', 'ladder.matisseduffield.workers.dev', 'dailies.matisseduffield.workers.dev']) {
    for (const p of ['/', '/index.html', '/slugle/', '/slugle/index.html', '/slugle', '/g/BXMT', '/?join=BXMT']) {
      const r = await get(host, p);
      assert.equal(r.status, 301, `${host}${p}`);
      assert.equal(r.headers.get('Location'), `https://dailies.teloone.au${p}`);
    }
    // As before: the clock the apps read, the APK link, the link files, the API, and every file a page loads.
    assert.equal((await get(host, '/now')).status, 200);
    assert.ok((await get(host, '/app')).headers.get('Location').startsWith('https://play.google.com/'));
    assert.equal((await get(host, '/.well-known/apple-app-site-association')).status, 200);
    for (const p of ['/shared.css', '/clock.js?v=4', '/sw.js', '/manifest.json', '/slugle/words.js', '/fonts/hanken-grotesk-latin.woff2', '/icons/icon-192.png']) assert.equal((await get(host, p)).status, 200, `${host}${p}`);
    assert.equal((await worker.fetch(new Request(`https://${host}/api/codes/BXMT`), {})).status, 503);
  }
  // The site itself, and a computer's own test server, are not sent anywhere.
  assert.equal((await get('dailies.teloone.au', '/')).status, 200);
  assert.equal((await get('localhost', '/slugle/')).status, 200);
});

test('wrangler.toml keeps logs off, the workers.dev address on, and only dailies.teloone.au as its domain', () => {
  const toml = fs.readFileSync(path.join(__dirname, '../worker/wrangler.toml'), 'utf8').replace(/\r/g, '');
  assert.match(toml, /\n\[observability\]\nenabled = false\n/);
  assert.match(toml, /\nworkers_dev = true\b/);
  assert.match(toml, /\nroutes = \[\{ pattern = "dailies\.teloone\.au", custom_domain = true \}\]\n/);
  assert.equal((toml.match(/pattern =/g) || []).length, 1);
  assert.match(toml, /database_id = "[0-9a-f-]{36}"/);
});

// ---------------------------------------------------------------- housekeeping

test('housekeeping: results older than 35 days go; newer ones stay', { skip }, async t => {
  const { start, put, week, tick, housekeeping, db } = await setup(t);
  const g = await start();
  await put(g.id, g.me, { hunch: GOOD.hunch });
  tick(35 * DAY);
  await week(g.id, g.me); // still in use
  await housekeeping();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM results').get().n, 1);
  tick(DAY);
  await housekeeping();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM results').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM groups').get().n, 1);
});

test('housekeeping: a group unused for 90 days goes with everything in it; one in use stays', { skip }, async t => {
  const { start, join, put, week, tick, housekeeping, db, call } = await setup(t);
  const idle = await start('Idle', 'Sam', '10.4.4.1');
  await join(idle.code, 'Mia', '10.4.4.2');
  await put(idle.id, idle.me, { hunch: GOOD.hunch });
  const busy = await start('Busy', 'Ivy', '10.4.4.3');
  await call('POST', `/api/groups/${idle.id}/report`, { auth: idle.me });
  for (let d = 0; d < 9; d++) { tick(10 * DAY); await week(busy.id, busy.me); }
  tick(DAY);
  // A missed run only delays it: nothing ran for 91 days, and one run does it all.
  await housekeeping();
  assert.deepEqual(db.prepare('SELECT name FROM groups').all().map(r => r.name), ['Busy']);
  assert.deepEqual(db.prepare('SELECT name FROM members').all().map(r => r.name), ['Ivy']);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM results').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM codes').get().n, 0); // Busy's ran out long ago
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reports').get().n, 0); // over 30 days old
  assert.equal((await week(idle.id, idle.me)).status, 404);
});

test('housekeeping: codes that ran out, and network stubs and counts after a day', { skip }, async t => {
  const { start, call, tick, housekeeping, db } = await setup(t);
  const g = await start();
  await call('GET', '/api/codes/AAAA');
  await housekeeping();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guesses').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM codes').get().n, 1);
  tick(DAY + 1);
  await call('GET', `/api/groups/${g.id}?week=${MONDAY}`, { auth: g.me });
  await housekeeping();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guesses').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM counts').get().n, 0);
  tick(6 * DAY);
  await housekeeping();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM codes').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM groups').get().n, 1);
});

test('housekeeping without a database does nothing', { skip }, async () => {
  const worker = await load();
  await worker.scheduled({}, {});
  await worker.scheduled({}, undefined);
});

// ---------------------------------------------------------------- the same answers as the stand-in

test('the Worker answers a scripted conversation exactly as the stand-in server does', { skip }, async t => {
  const { serve } = await import('../scripts/groups-mock.mjs');
  const today = key(Date.now()), monday = mondayOf(today);
  const server = await serve({ port: 0, today, empty: true, quiet: true });
  t.after(() => server.close());
  const port = server.address().port;
  const worker = await load();
  const env = { DB: fakeD1() };

  // Each side is a function (method, path, body, auth, headers) -> { status, body, etag }.
  const viaMock = async (method, p, body, auth, headers = {}) => {
    const h = { ...headers };
    if (auth) h.Authorization = `Bearer ${auth.id}.${auth.secret}`;
    const res = await fetch(`http://127.0.0.1:${port}/api${p}`, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, etag: res.headers.get('ETag') };
  };
  const viaWorker = async (method, p, body, auth, headers = {}) => {
    const h = { 'CF-Connecting-IP': '127.0.0.1', ...headers };
    if (auth) h.Authorization = `Bearer ${auth.id}.${auth.secret}`;
    const res = await worker.fetch(new Request(`https://dailies.teloone.au/api${p}`, { method, headers: h, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), env);
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, etag: res.headers.get('ETag') };
  };

  async function conversation(ask) {
    const log = [];
    const say = async (what, ...args) => { const r = await ask(...args); log.push({ what, ...r }); return r; };
    const a = (await say('start', 'POST', '/groups', { name: ' Thursday\tlot ', me: 'Sam' })).body;
    await say('start without names', 'POST', '/groups', { name: '', me: 'Sam' });
    await say('look', 'GET', `/codes/${a.code}`);
    await say('look, lower case', 'GET', `/codes/${a.code.toLowerCase()}`);
    await say('look, a miss', 'GET', '/codes/AAAA');
    const b = (await say('join', 'POST', `/codes/${a.code}/join`, { me: 'Mia <3' })).body;
    await say('join without a name', 'POST', `/codes/${a.code}/join`, { me: '  ' });
    await say('read', 'GET', `/groups/${a.id}?week=${monday}`, undefined, a.me);
    await say('send', 'PUT', `/groups/${a.id}/days/${today}`, { results: { hunch: GOOD.hunch, sorted: { g: 1 } } }, a.me);
    await say('send again', 'PUT', `/groups/${a.id}/days/${today}`, { results: { hunch: { g: 0 }, slugle: GOOD.slugle } }, a.me);
    await say('send, theirs', 'PUT', `/groups/${a.id}/days/${today}`, { results: { reach: GOOD.reach, cluey: GOOD.cluey } }, b.me);
    await say('send an unknown game', 'PUT', `/groups/${a.id}/days/${today}`, { results: { chess: { g: 1 } } }, a.me);
    await say('send a wrong grade', 'PUT', `/groups/${a.id}/days/${today}`, { results: { overland: { ...GOOD.overland, g: 1 } } }, a.me);
    await say('send a bad picture', 'PUT', `/groups/${a.id}/days/${today}`, { results: { dated: { ...GOOD.dated, v: '1' } } }, a.me);
    await say('send no results', 'PUT', `/groups/${a.id}/days/${today}`, { results: {} }, a.me);
    await say('send a day long past', 'PUT', `/groups/${a.id}/days/2020-01-01`, { results: { hunch: { g: 1 } } }, a.me);
    const read = await say('read again', 'GET', `/groups/${a.id}?week=${monday}`, undefined, b.me);
    await say('read, unchanged', 'GET', `/groups/${a.id}?week=${monday}`, undefined, b.me, { 'If-None-Match': read.etag });
    await say('read, not a Monday', 'GET', `/groups/${a.id}?week=${today === monday ? addDays(today, 1) : today}`, undefined, a.me);
    await say('read, wrong secret', 'GET', `/groups/${a.id}?week=${monday}`, undefined, { id: a.me.id, secret: b.me.secret });
    await say('rename', 'PATCH', `/groups/${a.id}`, { name: 'Thursdays' }, b.me);
    await say('rename to nothing', 'PATCH', `/groups/${a.id}`, { name: '<>' }, b.me);
    await say('rename me', 'PATCH', `/groups/${a.id}/me`, { name: 'Samuel' }, a.me);
    await say('invite', 'POST', `/groups/${a.id}/code`, undefined, a.me);
    const c = (await say('a third joins', 'POST', `/codes/${a.code}/join`, { me: 'Ben' })).body;
    await say('theirs, a day the group does not take', 'PUT', `/groups/${a.id}/days/2020-01-01`, { results: { chess: { g: 1 } } }, c.me);
    await say('theirs, held back from the others', 'PUT', `/groups/${a.id}/days/${today}`, { results: { overland: GOOD.overland, slugle: { g: 1, w: 1, s: 7, p: 5, h: 1 } } }, c.me);
    await say('read, held back', 'GET', `/groups/${a.id}?week=${monday}`, undefined, a.me);
    await say('read, their own whole', 'GET', `/groups/${a.id}?week=${monday}`, undefined, c.me);
    await say('report', 'POST', `/groups/${a.id}/report`, {}, b.me);
    await say('report a person', 'POST', `/groups/${a.id}/report`, { member: c.me.id }, b.me);
    await say('report yourself', 'POST', `/groups/${a.id}/report`, { member: b.me.id }, b.me);
    await say('remove yourself', 'DELETE', `/groups/${a.id}/members/${b.me.id}`, undefined, b.me);
    await say('remove, not the keeper', 'DELETE', `/groups/${a.id}/members/${c.me.id}`, undefined, b.me);
    await say('remove a person', 'DELETE', `/groups/${a.id}/members/${c.me.id}`, undefined, a.me);
    await say('remove them again', 'DELETE', `/groups/${a.id}/members/${c.me.id}`, undefined, a.me);
    await say('the removed read', 'GET', `/groups/${a.id}?week=${monday}`, undefined, c.me);
    await say('new code', 'POST', `/groups/${a.id}/code`, { fresh: true }, a.me);
    await say('the old code after', 'GET', `/codes/${a.code}`);
    await say('wrong method', 'PUT', `/groups/${a.id}`, {}, a.me);
    await say('not JSON', 'POST', '/groups', '{');
    await say('too long', 'POST', '/groups', { name: 'x'.repeat(3000), me: 'Sam' });
    await say('nowhere', 'GET', '/nothing');
    await say('they leave', 'DELETE', `/groups/${a.id}/me`, undefined, b.me);
    await say('they read', 'GET', `/groups/${a.id}?week=${monday}`, undefined, b.me);
    await say('read after', 'GET', `/groups/${a.id}?week=${monday}`, undefined, a.me);
    await say('last one leaves', 'DELETE', `/groups/${a.id}/me`, undefined, a.me);
    await say('the code after', 'GET', `/codes/${a.code}`);
    return log;
  }

  // Ids, secrets and codes differ by nature: each is named by when it first appeared.
  function normalise(log) {
    const names = new Map();
    const label = s => { if (!names.has(s)) names.set(s, `<${names.size}>`); return names.get(s); };
    const tokens = /^[A-Za-z0-9_-]{16}$|^[A-Za-z0-9_-]{32}$|^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;
    const walk = (x, k) => {
      if (Array.isArray(x)) return k === 'games' ? [...x].sort() : x.map(y => walk(y));
      if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([kk, v]) => [tokens.test(kk) ? label(kk) : kk, walk(v, kk)]));
      if (k === 'until') return typeof x === 'number' && Math.abs(x - Date.now() - 7 * DAY) < 60000 ? 'a week on' : x;
      return typeof x === 'string' && tokens.test(x) && k !== 'name' ? label(x) : x;
    };
    // A 304 is compared on its status alone (the Worker also repeats the ETag, as HTTP has it).
    return log.map(({ what, status, body, etag }) => ({ what, status, body: walk(body), etag: status === 304 ? null : etag || null }));
  }

  const want = normalise(await conversation(viaMock));
  const got = normalise(await conversation(viaWorker));
  assert.equal(got.length, want.length);
  for (let i = 0; i < want.length; i++) assert.deepEqual(got[i], want[i], want[i].what);
});

// ---------------------------------------------------------------- link previews

// The page comes from the releases repo; here it is the file in web/, so the real tags are the ones checked.
async function withPages(run) {
  const real = globalThis.fetch;
  globalThis.fetch = async at => new Response(fs.readFileSync(path.join(__dirname, '../web', String(at).split('/web/')[1]), 'utf8'));
  try { return await run(); } finally { globalThis.fetch = real; }
}
const ogTitle = html => (html.match(/<meta property="og:title" content="([^"]*)">/) || [])[1];

test("an invite's card names the group, and a wrong code's page counts as a wrong guess", { skip }, async t => {
  const { worker, env, db, start, call } = await setup(t);
  const g = await start('Tom & "the" lot');
  const page = async (at, ip = '203.0.113.5') =>
    (await worker.fetch(new Request('https://dailies.teloone.au' + at, { headers: { 'CF-Connecting-IP': ip } }), env)).text();
  await withPages(async () => {
    assert.equal(ogTitle(await page('/')), 'Dailies');
    assert.equal(ogTitle(await page(`/?join=${g.code}`)), 'Join Tom &amp; &quot;the&quot; lot on Dailies');
    assert.equal(ogTitle(await page(`/?join=${g.code.toLowerCase()}`)), 'Join Tom &amp; &quot;the&quot; lot on Dailies');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM guesses').get().n, 0, 'a hit is not a guess');
    const wrong = g.code === 'BBBB' ? 'CCCC' : 'BBBB';
    for (let k = 0; k < 10; k++) assert.equal(ogTitle(await page(`/?join=${wrong}`, '198.51.100.7')), 'Dailies');
    assert.equal(ogTitle(await page(`/?join=${g.code}`, '198.51.100.7')), 'Dailies', 'cut off: the page says nothing');
    assert.equal((await call('GET', `/api/codes/${g.code}`, { ip: '198.51.100.7' })).status, 429);
    // The game pages are never looked up, whatever follows the question mark.
    assert.equal(ogTitle(await page(`/hunch/?join=${g.code}`)), 'Hunch');
  });
});

test('the home page and every game carry the card: a title, a line and the picture', () => {
  const web = path.join(__dirname, '../web');
  const pages = ['index.html', ...fs.readdirSync(web).filter(d => fs.existsSync(path.join(web, d, 'index.html'))).map(d => `${d}/index.html`)];
  assert.equal(pages.length, 11);
  for (const p of pages) {
    const html = fs.readFileSync(path.join(web, p), 'utf8');
    assert.match(html, /<meta property="og:title" content="[A-Z][a-z]+">/, p);
    assert.match(html, /<meta property="og:description" content="[A-Z][^"]{20,}">/, p);
    assert.match(html, /<meta property="og:image" content="https:\/\/dailies\.teloone\.au\/icons\/share\.png">/, p);
    // Between the cut marks, so the iPhone app's copy carries none of it.
    const cut = html.split('<!-- ios:cut -->').slice(1).map(part => part.split('<!-- ios:end -->')[0]).join('');
    assert.match(cut, /og:image/, p);
  }
  assert.ok(fs.statSync(path.join(web, 'icons/share.png')).size < 100 * 1024);
});

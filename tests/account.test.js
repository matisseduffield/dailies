// Accounts on the phone (web/account.js): what a saved copy coming back may change.
// The phone's storage and the server are stood in for here.
const test = require('node:test');
const assert = require('node:assert');

const mem = new Map();
globalThis.localStorage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { mem.set(k, String(v)); },
  removeItem: k => { mem.delete(k); },
  key: i => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
};
// The server: one saved copy, read with GET and replaced with PUT.
let server = {};
let restored = 0;
globalThis.dispatchEvent = e => { if (e.type === 'account-restored') restored++; return true; };
// down: the server can't be reached for reading ('GET'), or at all (true). puts: saves that arrived.
let down = false, puts = 0;
globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
  if (down === true || down === method) throw new TypeError('Failed to fetch');
  if (method === 'PUT') { server = JSON.parse(body).data; puts++; }
  return { ok: true, status: 200, json: async () => (method === 'GET' ? { data: server } : { updated: 1 }) };
};
require('../web/account.js');
const A = globalThis.Account;

const FRI = 'Fri Dec 11 2026', SAT = 'Sat Dec 12 2026';
const json = v => JSON.stringify(v);
const lost = { date: FRI, text: 'Out of tries', card: 'Hunch X/6 ⬜⬜⬜⬜⬜ ⬜⬜🟨⬜⬜ ⬜🟨⬜⬜🟩 ⬜⬜🟩🟩🟩 ⬜🟩🟩🟩🟩 🟨⬜🟩🟩🟩', lost: true };
const won = { date: SAT, text: 'Got it in 3', card: 'Hunch 3/6 ⬜⬜⬜⬜🟩 🟩⬜🟩🟩🟩 🟩🟩🟩🟩🟩', lost: false };
const get = k => JSON.parse(mem.get(k));

function fresh(phone = {}, copy = {}) {
  mem.clear();
  for (const [k, v] of Object.entries(phone)) mem.set(k, json(v));
  server = Object.fromEntries(Object.entries(copy).map(([k, v]) => [k, json(v)]));
  restored = 0;
  down = false;
  puts = 0;
}
const signIn = () => A.arrive({ token: 't', email: 'a@b.c' });

test('today’s result stays when the saved copy still has yesterday’s longer one', async () => {
  // Signed in and saved yesterday, after a lost game.
  fresh({ 'hub.hunch': lost });
  await signIn();
  assert.deepStrictEqual(JSON.parse(server['hub.hunch']), lost);
  // Today's game is played in its own page, then the home screen opens and reads the copy.
  mem.set('hub.hunch', json(won));
  assert.ok(json(won).length < json(lost).length);
  await A.pull();
  assert.deepStrictEqual(get('hub.hunch'), won);
  assert.strictEqual(restored, 0);
  // And it's saved when the app is put away.
  await A.push();
  assert.deepStrictEqual(JSON.parse(server['hub.hunch']), won);
});

test('a game only begun today stays begun over yesterday’s finished one', async () => {
  fresh({ 'hub.hunch': lost });
  await signIn();
  mem.set('hub.hunch', json({ date: SAT, started: true }));
  await A.pull();
  assert.deepStrictEqual(get('hub.hunch'), { date: SAT, started: true });
});

test('a switch turned back on stays on', async () => {
  fresh({ 'hub.haptics': false });
  await signIn();
  mem.set('hub.haptics', 'true');
  await A.pull();
  assert.strictEqual(mem.get('hub.haptics'), 'true');
});

test('a phone updated from the old way, with nothing to go by, still keeps today’s', async () => {
  fresh({ 'hub.hunch': won, 'account.v1': { token: 't', email: 'a@b.c' } }, { 'hub.hunch': lost });
  await A.pull();
  assert.deepStrictEqual(get('hub.hunch'), won);
});

test('what another phone played since comes in', async () => {
  fresh({ 'hub.hunch': lost, 'hunch.state': { days: { 38: { guesses: ['a'], done: true } }, hard: false } });
  await signIn();
  // The other phone plays today and saves.
  server['hub.hunch'] = json(won);
  server['hunch.state'] = json({ days: { 38: { guesses: ['a'], done: true }, 39: { guesses: ['b'], done: true, won: true } }, hard: false });
  server['hub.sorted'] = json({ date: SAT, text: '1 mistake' });
  await A.pull();
  assert.deepStrictEqual(get('hub.hunch'), won);
  assert.deepStrictEqual(Object.keys(get('hunch.state').days), ['38', '39']);
  assert.deepStrictEqual(get('hub.sorted'), { date: SAT, text: '1 mistake' });
  assert.strictEqual(restored, 1);
});

test('played on both phones since: the later day, and finished over begun', () => {
  assert.strictEqual(A.join('hub.hunch', json(won), json(lost)), json(won));
  assert.strictEqual(A.join('hub.hunch', json(lost), json(won)), json(won));
  const begun = json({ date: SAT, started: true });
  assert.strictEqual(A.join('hub.hunch', begun, json(won)), json(won));
  assert.strictEqual(A.join('hub.hunch', json(won), begun), json(won));
  // Both finished the same day: this phone's.
  const other = json({ ...won, text: 'Got it in 4' });
  assert.strictEqual(A.join('hub.hunch', json(won), other), json(won));
});

test('a game’s progress from two phones keeps every day, finished over unfinished', () => {
  const here = { days: { 37: { guesses: ['a', 'b'], done: true }, 39: { guesses: ['x'], done: false } }, practice: { answer: 'might', guesses: [] }, hard: true, mode: 'daily' };
  const saved = { days: { 38: { guesses: ['c'], done: true }, 39: { guesses: ['x', 'y'], done: true, won: true } }, practice: null, hard: false, mode: 'practice' };
  const out = JSON.parse(A.join('hunch.state', json(here), json(saved)));
  assert.deepStrictEqual(Object.keys(out.days), ['37', '38', '39']);
  assert.deepStrictEqual(out.days[39], saved.days[39]);
  assert.strictEqual(out.hard, true);
  assert.deepStrictEqual(out.practice, here.practice);
  // A day finished here isn't swapped for one further on but unfinished.
  const back = JSON.parse(A.join('hunch.state', json(saved), json(here)));
  assert.deepStrictEqual(back.days[39], saved.days[39]);
});

test('the home screen’s days take the most either phone saw', () => {
  const out = JSON.parse(A.join('hub.days', json({ '2026-12-11': 3, '2026-12-12': 1 }), json({ '2026-12-10': 9, '2026-12-11': 5 })));
  assert.deepStrictEqual(out, { '2026-12-10': 9, '2026-12-11': 5, '2026-12-12': 1 });
});

test('signing in on a new phone brings everything back, and joins the groups', async () => {
  fresh({ 'groups.list': [{ id: 'g1' }], 'hub.hunch': { date: SAT, started: true } },
    { 'groups.list': [{ id: 'g2' }, { id: 'g1' }], 'hub.hunch': lost, 'hub.days': { '2026-12-11': 4 }, 'slugle.state': { days: { 1: { done: true } } } });
  await signIn();
  assert.deepStrictEqual(get('groups.list').map(g => g.id), ['g1', 'g2']);
  assert.deepStrictEqual(get('hub.hunch'), { date: SAT, started: true });
  assert.deepStrictEqual(get('hub.days'), { '2026-12-11': 4 });
  assert.deepStrictEqual(get('slugle.state'), { days: { 1: { done: true } } });
  assert.strictEqual(restored, 1);
  // The phone's own notes about the account are never sent.
  assert.ok(!Object.keys(server).some(k => k.startsWith('account.')));
});

test('signing out forgets what the copy held, so another account starts clean', async () => {
  fresh({ 'hub.hunch': lost });
  await signIn();
  assert.ok(mem.has('account.base'));
  A.signOut();
  assert.ok(!mem.has('account.base'));
  assert.ok(!mem.has('account.v1'));
});

// ---- a save only ever goes on top of a copy that was just read ----

test('signing in with no signal for the read sends nothing: the account’s copy stays', async () => {
  // A new phone, nothing played on it; the account holds weeks of play.
  const kept = { 'hub.hunch': lost, 'hunch.state': { days: { 37: { guesses: ['crane'], done: true, won: true } } } };
  fresh({}, kept);
  down = 'GET';
  await signIn();
  assert.strictEqual(puts, 0);
  assert.deepStrictEqual(JSON.parse(server['hunch.state']), kept['hunch.state']);
  // Put away, still unread: still nothing sent.
  await A.push();
  assert.strictEqual(puts, 0);
  // The signal is back: the copy is read and joined first, and only then is anything sent.
  down = false;
  await A.sync();
  assert.deepStrictEqual(get('hunch.state'), kept['hunch.state']);
  assert.deepStrictEqual(JSON.parse(server['hunch.state']), kept['hunch.state']);
  A.signOut();
});

test('a home screen that opened with no signal doesn’t save over what another phone played', async () => {
  fresh({ 'hub.hunch': lost });
  await signIn();
  // Another phone plays today and saves; this one opens offline, then is put away once the signal is back for saving only.
  server['hub.hunch'] = json(won);
  server['hunch.state'] = json({ days: { 38: { guesses: ['crane', 'slate', 'pious'], done: true, won: true } } });
  down = 'GET';
  await A.sync();
  puts = 0;
  await A.push();
  assert.strictEqual(puts, 0);
  assert.deepStrictEqual(JSON.parse(server['hub.hunch']), won);
  down = false;
  await A.push();
  assert.deepStrictEqual(get('hub.hunch'), won);
  assert.ok(get('hunch.state').days[38].won);
  A.signOut();
});

test('nothing is sent when the account already holds what is here', async () => {
  fresh({ 'hub.hunch': won });
  await signIn();
  assert.strictEqual(puts, 1);
  await A.push();
  await A.sync();
  assert.strictEqual(puts, 1);
  assert.ok(A.me().saved > 0);
  // A game played since is sent, once.
  mem.set('hub.sorted', json({ date: SAT, text: 'No mistakes', lost: false }));
  await A.push();
  await A.push();
  assert.strictEqual(puts, 2);
  A.signOut();
});

test('the note of a game just opened from the home screen is neither saved nor brought back', async () => {
  fresh({ 'hub.hunch': won }, { 'hub.went': 5 });
  await signIn();
  assert.strictEqual(mem.has('hub.went'), false);
  const n = puts;
  mem.set('hub.went', '123');
  await A.push();
  assert.strictEqual(puts, n);
  assert.strictEqual('hub.went' in A.snapshot(), false);
});

test('signed out by the server while reading: nothing is sent and the phone signs out', async () => {
  fresh({ 'hub.hunch': won });
  await signIn();
  const real = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ code: 'signed-out' }) });
  puts = 0;
  await A.sync();
  globalThis.fetch = real;
  assert.strictEqual(puts, 0);
  assert.strictEqual(A.signedIn(), false);
});

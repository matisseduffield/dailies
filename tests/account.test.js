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
globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
  if (method === 'PUT') server = JSON.parse(body).data;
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

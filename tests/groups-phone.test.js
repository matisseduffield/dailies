// Groups on the phone (web/groups.js) against answers made up here: what it keeps, what it
// sends, and when it forgets a group. fetch and localStorage are stand-ins; nothing here
// touches the network.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '../web/groups.js');
// A fresh copy each time, so what one test sent or was refused doesn't carry into the next.
const fresh = () => { delete require.cache[require.resolve(FILE)]; return require(FILE); };

// localStorage as a browser has it; `broken` makes every write throw (a private window, or
// storage that is full), `deaf` makes writes vanish without a word.
function fakeStorage({ broken = false, deaf = false } = {}) {
  const m = new Map();
  return {
    map: m,
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { if (broken) throw new Error('QuotaExceededError'); if (!deaf) m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
  };
}
// fetch that answers from a list of handlers, and writes down what was asked.
function fakeFetch(answer) {
  const asked = [];
  const f = async (url, init = {}) => {
    const call = { url: String(url).replace('https://dailies.teloone.au/api', ''), method: init.method, body: init.body ? JSON.parse(init.body) : null, auth: init.headers && init.headers.Authorization };
    asked.push(call);
    return answer(call);
  };
  f.asked = asked;
  return f;
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const html = (status, text = '<html><body>Just a moment...</body></html>') => new Response(text, { status, headers: { 'Content-Type': 'text/html' } });

function setup(t, { storage = {}, answer = () => json(200, {}) } = {}) {
  const ls = fakeStorage(storage), fetch = fakeFetch(answer);
  const was = { ls: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), fetch: globalThis.fetch };
  Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
  globalThis.fetch = fetch;
  t.after(() => {
    if (was.ls) Object.defineProperty(globalThis, 'localStorage', was.ls); else delete globalThis.localStorage;
    globalThis.fetch = was.fetch;
  });
  return { G: fresh(), ls, fetch };
}
const GROUP = { id: 'thursdaylot00001', name: 'Thursday lot', me: { id: 'samsamsamsamsam1', secret: 'x'.repeat(32) }, since: '2026-11-30', code: 'BXMT', until: 0, board: null, sent: {} };
const kept = ls => JSON.parse(ls.getItem('groups.list') || '[]');
const inGroup = (G, group = GROUP) => G.put({ ...group });

// ---------------------------------------------------------------- forgetting a group

test('a group is forgotten only when our server says so: 404 with the code gone, in JSON', async t => {
  const { G, ls } = setup(t, { answer: () => json(404, { error: 'No such group', code: 'gone' }) });
  inGroup(G);
  assert.equal(await G.read(GROUP.id, '2026-12-03'), 'gone');
  assert.deepEqual(kept(ls), []);
});

test('any other 401, 403 or 404 is only "can\'t connect", and the group stays', async t => {
  const answers = [
    () => html(403), () => html(404, 'Not found'), () => html(401), () => new Response('Not found', { status: 404 }),
    () => json(404, { error: 'No such group' }), () => json(404, { error: 'Not found', code: 'not-found' }), () => json(403, { error: 'Not allowed', code: 'not-allowed' }),
    // A code it knows, but not with the status it goes with: not trusted either.
    () => json(403, { code: 'gone' }), () => json(200, null), () => html(200), () => json(500, { code: 'gone' }),
  ];
  for (const answer of answers) {
    const { G, ls } = setup(t, { answer });
    inGroup(G);
    assert.equal(await G.read(GROUP.id, '2026-12-03'), 'net', String(answer));
    await G.send({ '2026-12-03': { hunch: { g: 1, w: 1, n: 4 } } }, '2026-12-03');
    assert.equal(await (await G.leave(GROUP)).ok, false);
    assert.equal(kept(ls).length, 1, String(answer));
    assert.deepEqual(kept(ls)[0].sent, {}, 'nothing marked sent');
  }
});

test('a 429 is "try again shortly", not "can\'t connect", JSON or not', async t => {
  for (const answer of [() => json(429, { error: 'Too many tries', code: 'too-many' }), () => html(429)]) {
    const { G } = setup(t, { answer });
    inGroup(G);
    assert.equal(await G.read(GROUP.id, '2026-12-03'), 'many');
  }
});

test('the page says the right thing for each of them', () => {
  const page = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  assert.match(page, /note = got === 'net' \? "Can't connect\. These are the last results seen\." : got === 'many' \? 'Busy just now\. Try again shortly\.' : '';/);
  assert.match(page, /if \(got === 'gone'\) \{ page\.close\(\); return openGroups\('list'\); \}/);
});

// The server counts wrong codes and joins over an hour (worker.js GUESSES, JOINS) and groups
// started over a day (CREATES), so each says its own wait, and nothing that goes through the
// same count (a group's link is a code lookup) is offered as a way round it.
test('too many tries says the wait for what was being done', () => {
  const page = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  assert.match(page, /many: 'Too many tries\. Try again in an hour\.'/);
  assert.match(page, /started: 'Too many groups started\. Try again in a day\.'/);
  assert.match(page, /await G\.start\(gs\.me, gs\.name\);\s+busy\(false\);\s+(?:\/\/[^\n]*\n\s+)?if \(!r\.ok\) return say\(r\.why === 'many' \? 'started' : r\.why\);/);
  assert.match(page, /naming === 'group' \? 'Too many renames\. Try again in an hour\.' : 'Too many changes\. Try again shortly\.'/);
  assert.doesNotMatch(page, /Wait an hour|open the group's link/);
  const worker = fs.readFileSync(path.join(__dirname, '../worker/worker.js'), 'utf8');
  assert.match(worker, /limit\(db, 'create', await network\(request, env\), DAY, CREATES, now\)/);
  assert.match(worker, /limit\(db, 'join', who, HOUR, JOINS, now\)/);
  assert.match(worker, /limit\(db, 'rename', groupId, HOUR, RENAMES, now\)/);
  assert.match(worker, /FROM guesses WHERE who = \? AND since > \?'\)\.bind\(who, now - HOUR\)/);
});

// ---------------------------------------------------------------- sending results

const TODAY = '2026-12-03';
const HUNCH = { g: 1, w: 1, n: 4 }, SORTED = { g: 2, w: 1, m: 0, s: 4, t: 4 };

test('a day is marked sent when the server has it, or says it never takes that day (400, bad-day)', async t => {
  const { G, ls, fetch } = setup(t, { answer: c => (c.url.endsWith('2026-12-01') ? json(400, { error: 'Not a day this group takes', code: 'bad-day' }) : json(200, { day: TODAY, games: ['hunch'] })) });
  inGroup(G);
  await G.send({ [TODAY]: { hunch: HUNCH }, '2026-12-01': { sorted: SORTED } }, TODAY);
  assert.deepEqual(kept(ls)[0].sent, { [TODAY]: ['hunch'], '2026-12-01': ['sorted'] });
  // And so neither goes again.
  await G.send({ [TODAY]: { hunch: HUNCH }, '2026-12-01': { sorted: SORTED } }, TODAY);
  assert.equal(fetch.asked.length, 2);
});

test('a 400 without our code (a server older or newer than the app) marks nothing sent', async t => {
  const { G, ls } = setup(t, { answer: () => json(400, { error: 'Not a day this group takes' }) });
  inGroup(G);
  await G.send({ [TODAY]: { hunch: HUNCH } }, TODAY);
  assert.deepEqual(kept(ls)[0].sent, {});
});

test('a result the server refuses (422) is kept, the rest of the day still goes, and it is tried again next start', async t => {
  // This server takes Sorted but not Hunch.
  const answer = c => (c.body.results.hunch ? json(422, { error: 'Not a result for hunch', code: 'bad-result' }) : json(200, { day: TODAY, games: Object.keys(c.body.results) }));
  const { G, ls, fetch } = setup(t, { answer });
  inGroup(G);
  await G.send({ [TODAY]: { hunch: HUNCH, sorted: SORTED } }, TODAY);
  assert.deepEqual(kept(ls)[0].sent, { [TODAY]: ['sorted'] });
  assert.deepEqual(fetch.asked.map(c => Object.keys(c.body.results).join()), ['hunch,sorted', 'hunch', 'sorted']);
  // Not again while the app is open...
  await G.send({ [TODAY]: { hunch: HUNCH, sorted: SORTED } }, TODAY);
  assert.equal(fetch.asked.length, 3);
  // ...but after a start (a fresh copy of the file, as a page load is), with storage as it was.
  const again = fresh();
  await again.send({ [TODAY]: { hunch: HUNCH, sorted: SORTED } }, TODAY);
  assert.deepEqual(fetch.asked.slice(3).map(c => Object.keys(c.body.results).join()), ['hunch']);
  assert.deepEqual(kept(ls)[0].sent, { [TODAY]: ['sorted'] });
});

test('a group gone while sending is forgotten; can\'t connect stops and tries later', async t => {
  const { G, ls } = setup(t, { answer: () => json(404, { error: 'No such group', code: 'gone' }) });
  inGroup(G);
  await G.send({ [TODAY]: { hunch: HUNCH } }, TODAY);
  assert.deepEqual(kept(ls), []);
});

test('a game finished just before midnight goes to its own day, not the day it is sent on', async t => {
  const { G, fetch } = setup(t, { answer: c => json(200, { day: c.url.slice(-10), games: Object.keys(c.body.results) }) });
  inGroup(G);
  // Saved by the game on Wednesday at 11.59 pm; Home is next shown on Thursday.
  const saved = [null, { date: 'Wed Dec 02 2026', text: 'Got it in 4', lost: false, grade: 1, score: { w: 1, n: 4 } }, null, null, null, null, null, null, null, null];
  await G.send(G.dayResults(saved, r => !!r.lost), TODAY);
  assert.deepEqual(fetch.asked.map(c => c.url), [`/groups/${GROUP.id}/days/2026-12-02`]);
});

// ---------------------------------------------------------------- storage

test('with storage that throws, Start and Join are refused before anything is sent', async t => {
  const { G, fetch } = setup(t, { storage: { broken: true } });
  assert.equal(G.canKeep(), false);
  assert.deepEqual(await G.start('Sam', 'Crew'), { ok: false, why: 'storage' });
  assert.deepEqual(await G.join('BXMT', 'Sam'), { ok: false, why: 'storage' });
  assert.equal(fetch.asked.length, 0);
});

test('storage that takes nothing, without a word, is refused just the same', async t => {
  const { G, fetch } = setup(t, { storage: { deaf: true } });
  assert.equal(G.canKeep(), false);
  assert.equal((await G.start('Sam', 'Crew')).why, 'storage');
  assert.equal(fetch.asked.length, 0);
});

test('the page refuses on its own line, and says why once', () => {
  const page = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  assert.match(page, /storage: "This device can't save a group right now\.",/);
  assert.equal((page.match(/if \(!G\.canKeep\(\)\) return say\('storage'\);/g) || []).length, 2);
});

// ---------------------------------------------------------------- names, codes, joining

test('the name kept on the phone is the server\'s, as its filter left it', async t => {
  const { G, ls } = setup(t, { answer: () => json(201, { id: GROUP.id, name: 'Crew', me: { id: GROUP.me.id, secret: GROUP.me.secret, name: 'Sam ***' }, code: 'BXMT', until: 1 }) });
  const r = await G.start('Sam rude', 'Crew');
  assert.equal(r.ok, true);
  assert.equal(G.myName(), 'Sam ***');
  // Only the id and secret of you are kept in the group, nothing else.
  assert.deepEqual(kept(ls)[0].me, GROUP.me);
});

test('joining a group already on this phone gives the new place back and keeps the one there', async t => {
  const { G, ls, fetch } = setup(t, { answer: c => (c.method === 'POST' ? json(201, { id: GROUP.id, name: 'Thursday lot', me: { id: 'newnewnewnewnew1', secret: 'y'.repeat(32), name: 'Sam' } }) : json(200, { ok: true })) });
  inGroup(G);
  const r = await G.join('QHRN', 'Sam');
  assert.equal(r.ok, true);
  assert.equal(r.group.me.id, GROUP.me.id);
  assert.deepEqual(fetch.asked.map(c => `${c.method} ${c.url} ${c.auth || ''}`), ['POST /codes/QHRN/join ', `DELETE /groups/${GROUP.id}/me Bearer newnewnewnewnew1.${'y'.repeat(32)}`]);
  assert.equal(kept(ls).length, 1);
});

test('New code asks for a fresh one; Invite asks for the live one', async t => {
  const { G, fetch } = setup(t, { answer: () => json(200, { code: 'QHRN', until: 5 }) });
  inGroup(G);
  await G.code(GROUP);
  await G.code(GROUP, true);
  assert.deepEqual(fetch.asked.map(c => c.body), [null, { fresh: true }]);
  assert.equal(G.find(GROUP.id).code, 'QHRN');
});

test('reporting and removing a person name them; removing sends nothing else', async t => {
  const { G, fetch } = setup(t, { answer: c => json(c.method === 'POST' ? 202 : 200, { ok: true }) });
  inGroup(G);
  await G.report(GROUP, 'miamiamiamiamia1');
  await G.report(GROUP);
  assert.equal((await G.remove(GROUP, 'miamiamiamiamia1')).ok, true);
  assert.deepEqual(fetch.asked.map(c => [c.method, c.url, c.body]), [
    ['POST', `/groups/${GROUP.id}/report`, { member: 'miamiamiamiamia1' }],
    ['POST', `/groups/${GROUP.id}/report`, {}],
    ['DELETE', `/groups/${GROUP.id}/members/miamiamiamiamia1`, null],
  ]);
});

// ---------------------------------------------------------------- hiding, and the agreement

test('a hidden person drops out of every board on this phone, and can be shown again; you are never hidden', t => {
  const { G, ls } = setup(t);
  const board = { members: [{ id: 'm', name: 'Mia' }, { id: 's', name: 'Sam' }, { id: 'b', name: 'Ben' }], days: { [TODAY]: { m: { hunch: { g: 2 } }, b: { hunch: { g: 1 } } } } };
  G.hide({ id: 'm', name: 'Mia' }, GROUP.id);
  G.hide({ id: 's', name: 'Sam' }, GROUP.id);
  assert.deepEqual(G.hidden(), [{ id: 'm', name: 'Mia', group: GROUP.id }, { id: 's', name: 'Sam', group: GROUP.id }]);
  assert.deepEqual(G.dayBoard(board, 's', TODAY, G.hiddenIds()).map(r => [r.place, r.name]), [[1, 'Ben'], [2, 'Sam']]);
  assert.deepEqual(G.weekBoard(board, 's', TODAY, G.hiddenIds()).map(r => r.name), ['Ben', 'Sam']);
  G.unhide('m');
  assert.deepEqual(G.dayBoard(board, 's', TODAY, G.hiddenIds()).map(r => r.name), ['Mia', 'Ben', 'Sam']);
  // Kept on the phone, and sent nowhere.
  assert.ok(ls.getItem('groups.hidden').includes('"s"'));
  assert.equal(globalThis.fetch.asked.length, 0);
});

test('the agreement is asked once and remembered on the phone', t => {
  const { G, ls } = setup(t);
  assert.equal(G.agreed(), false);
  G.agree();
  assert.equal(G.agreed(), true);
  assert.equal(ls.getItem('groups.agreed'), 'true');
  const page = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  const sheet = page.slice(page.indexOf('<dialog class="sheet" id="agreeSheet"'), page.indexOf('</dialog>', page.indexOf('id="agreeSheet"')));
  // A title, two plain lines, the two links and one button: no box to tick, no field.
  assert.doesNotMatch(sheet, /<input|checkbox|<select/);
  assert.equal((sheet.match(/<button class="btn/g) || []).length, 1);
  assert.match(sheet, /href="https:\/\/teloone\.au\/apps\/dailies\/terms\/"/);
  assert.match(sheet, /href="https:\/\/teloone\.au\/apps\/dailies\/privacy\/"/);
  assert.match(sheet, /<h2 id="agreeTitle" tabindex="-1" autofocus>/);
  // Asked before starting and before joining, by a link or a code.
  assert.equal((page.match(/needAgree\(\(\) => \{/g) || []).length, 3);
});

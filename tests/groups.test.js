const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../web/groups.js');

const WEB = path.join(__dirname, '../web');
const lib = game => require(`../web/${game}/lib.js`);

// ---- each game's clean solve ----
test('Slugle is clean at or under par with no hints, and never lost', () => {
  const { grade } = lib('slugle');
  assert.equal(grade(5, 5, 0), 2);
  assert.equal(grade(4, 5, 0), 2);
  assert.equal(grade(6, 5, 0), 1);
  assert.equal(grade(5, 5, 1), 1);
});
test('Hunch is clean in three tries or fewer', () => {
  const { grade } = lib('hunch');
  assert.deepEqual([1, 2, 3, 4, 6].map(n => grade(true, n)), [2, 2, 2, 1, 1]);
  assert.equal(grade(false, 6), 0);
});
test('Sorted is clean with no mistakes', () => {
  const { grade } = lib('sorted');
  assert.equal(grade(true, 0), 2);
  assert.equal(grade(true, 2), 1);
  assert.equal(grade(false, 4), 0);
});
test('Reach is clean in par moves', () => {
  const { grade } = lib('reach');
  assert.equal(grade(true, 3, 3), 2);
  assert.equal(grade(true, 4, 3), 1);
  assert.equal(grade(false, 0, 3), 0);
});
test('Cluey is clean with no check, reveal or wrong finish, as the game itself says', () => {
  const { grade, clean } = lib('cluey');
  const g = extra => ({ won: true, checks: 0, reveals: 0, misses: 0, ...extra });
  assert.equal(grade(g()), 2);
  assert.equal(clean(g()), true);
  for (const k of ['checks', 'reveals', 'misses']) assert.equal(grade(g({ [k]: 1 })), 1, k);
  assert.equal(grade(g({ won: false })), 0);
});
test('Mend is clean in the fewest swaps, every spare one left', () => {
  const { grade, SHAPES } = lib('mend');
  const spare = Object.values(SHAPES)[0].spare;
  assert.equal(grade(true, spare, spare), 2);
  assert.equal(grade(true, spare - 1, spare), 1);
  assert.equal(grade(false, 0, spare), 0);
});
test('Dated is clean with no life lost', () => {
  const { grade, LIVES } = lib('dated');
  assert.equal(grade(true, LIVES), 2);
  assert.equal(grade(true, LIVES - 1), 1);
  assert.equal(grade(false, 0), 0);
});
test('Overland is clean by a shortest route', () => {
  const { grade } = lib('overland');
  assert.equal(grade(true, 4, 4), 2);
  assert.equal(grade(true, 5, 4), 1);
  assert.equal(grade(false, 7, 4), 0);
});
test('Splice is clean when right at the first check', () => {
  const { grade } = lib('splice');
  assert.equal(grade(true, 1), 2);
  assert.equal(grade(true, 2), 1);
  assert.equal(grade(false, 3), 0);
});
test('Shunt is clean at or under par, Hard or not', () => {
  const { grade } = lib('shunt');
  assert.equal(grade(true, 12, 12), 2);
  assert.equal(grade(true, 13, 12), 1);
  assert.equal(grade(false, 20, 12), 0);
});
test('every game saves its grade with its result for the home screen, and only from the day\'s game', () => {
  for (const game of G.GAMES) {
    const page = fs.readFileSync(path.join(WEB, game, 'index.html'), 'utf8');
    const saves = page.match(/localStorage\.setItem\('hub\.[a-z]+', JSON\.stringify\(\{[^\n]*\}\)\)/g) || [];
    assert.equal(saves.length, 1, game);
    assert.match(saves[0], /grade: L\.grade\(/, game);
    // report() reads the day's record (state.days[today]), never Practice's
    const report = page.slice(page.indexOf('function report('), page.indexOf(saves[0]));
    assert.match(report, /const rec = state\.days\[today\];/, game);
  }
});

// ---- from saved results to a day's grades ----
const lostOf = r => !!r.lost;
test('a result counts once finished: lost 0, solved 1, clean 2; an older one without a grade is solved unless lost', () => {
  assert.equal(G.gradeOf(null, false), null);
  assert.equal(G.gradeOf({ date: 'x', started: true }, false), null);
  assert.equal(G.gradeOf({ text: 'Got it in 2', grade: 2 }, false), 2);
  assert.equal(G.gradeOf({ text: 'Got it in 5' }, false), 1);
  assert.equal(G.gradeOf({ text: 'Out of tries' }, true), 0);
  assert.equal(G.gradeOf({ text: 'Odd', grade: 7 }, false), 1);
});
test('the saved results become each day\'s grades, in the home screen\'s order', () => {
  const today = 'Thu Dec 03 2026', yesterday = 'Wed Dec 02 2026';
  const results = [
    { date: today, text: '', grade: 2 }, { date: today, started: true }, { date: yesterday, text: '', lost: true, grade: 0 },
    null, { date: today, text: '' }, null, null, null, null, { date: today, text: '', lost: true },
  ];
  assert.deepEqual(G.dayGrades(results, lostOf), { '2026-12-03': '2---1----0', '2026-12-02': '--0-------' });
  assert.equal(G.keyOf('Mon Nov 30 2026'), '2026-11-30');
  assert.equal(G.keyOf('nonsense'), null);
});
test('a day is out of 20: a point a solve, two a clean one', () => {
  assert.equal(G.points('2222222222'), 20);
  assert.equal(G.points('21-0------'), 3);
  assert.equal(G.points('----------'), 0);
  assert.equal(G.points('bad'), 0);
  assert.equal(G.played('21-0------'), 3);
});
test('what was recorded first stands; gaps are filled', () => {
  assert.equal(G.merge('2-0-------', '11111-----'), '21011-----');
  assert.equal(G.merge(undefined, '1---------'), '1---------');
  assert.equal(G.merge('2---------', 'junk'), '2---------');
});

// ---- places ----
const row = (name, points, me = false) => ({ id: name.toLowerCase(), name, points, played: points ? 1 : 0, me });
test('ties share a place, and the next place skips', () => {
  const ranked = G.rank([row('Sam', 8, true), row('Mia', 15), row('Ruby', 8), row('Theo', 0), row('Ben', 10), row('Lola', 3)]);
  assert.deepEqual(ranked.map(r => `${r.place} ${r.name}`), ['1 Mia', '2 Ben', '3 Ruby', '3 Sam', '5 Lola', '6 Theo']);
  assert.deepEqual(ranked.map(r => r.tied), [false, false, true, true, false, false]);
  assert.deepEqual(G.rank([row('A', 0), row('B', 0)]).map(r => r.place), [1, 1]);
});
test('a group\'s day and week from its board', () => {
  const board = {
    members: [{ id: 'm', name: 'Mia' }, { id: 's', name: 'Sam' }],
    days: { '2026-11-30': { m: '2222222222', s: '1111111111' }, '2026-12-02': { s: '2222222222' }, '2026-12-03': { m: '21--------' }, '2026-11-29': { m: '2222222222' } },
  };
  const day = G.dayBoard(board, 's', '2026-12-03');
  assert.deepEqual(day.map(r => [r.place, r.name, r.points, r.grades, r.me]), [[1, 'Mia', 3, '21--------', false], [2, 'Sam', 0, '----------', true]]);
  const week = G.weekBoard(board, 's', '2026-12-03');
  // Monday 30 November to Sunday 6 December; the Sunday before is another week, and days to come are null.
  assert.deepEqual(week.map(r => [r.name, r.points, r.days]), [
    ['Sam', 30, [10, 0, 20, 0, null, null, null]],
    ['Mia', 23, [20, 0, 0, 3, null, null, null]],
  ]);
  assert.deepEqual(G.weekKeys('2026-12-06'), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  assert.equal(G.monday('2026-11-30'), '2026-11-30');
});

// ---- the strip's words ----
test('the one-line strip says where you stand in a few words', () => {
  const board = rows => G.rank(rows);
  assert.equal(G.standing(board([row('Mia', 0), row('Sam', 0, true)])), 'No one has played yet');
  assert.equal(G.standing(board([row('Mia', 6), row('Sam', 0, true)])), 'Mia leads on 6');
  assert.equal(G.standing(board([row('Mia', 15), row('Ben', 10), row('Sam', 8, true), row('Lola', 3)])), '3rd of 4 · Mia leads on 15');
  assert.equal(G.standing(board([row('Mia', 15), row('Ben', 15), row('Sam', 8, true)])), '3rd of 3 · Ben and Mia lead on 15');
  assert.equal(G.standing(board([row('Mia', 9), row('Ruby', 8), row('Sam', 8, true)])), 'Joint 2nd of 3 · Mia leads on 9');
  assert.equal(G.standing(board([row('Mia', 9), row('Ruby', 8), row('Sam', 8, true)]), true), '2nd of 3 · Mia leads on 9');
  assert.equal(G.standing(board([row('Mia', 2), row('Sam', 8, true)])), '1st of 2 on 8');
  assert.equal(G.standing(board([row('Mia', 8), row('Sam', 8, true)])), 'Joint 1st of 2 on 8');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map(G.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st']);
});
test('the small board shows the top three, you always among them', () => {
  const ranked = G.rank([row('Mia', 15), row('Ben', 10), row('Ruby', 9), row('Sam', 8, true), row('Lola', 3)]);
  assert.deepEqual(G.topThree(ranked).map(r => r.name), ['Mia', 'Ben', 'Sam']);
  const up = G.rank([row('Mia', 15), row('Sam', 12, true), row('Ruby', 9), row('Lola', 3)]);
  assert.deepEqual(G.topThree(up).map(r => r.name), ['Mia', 'Sam', 'Ruby']);
});

// ---- what people type, and links ----
test('names are one line, trimmed and cut to length', () => {
  assert.equal(G.cleanName('  Sam \n  Smith\t'), 'Sam Smith');
  assert.equal(G.cleanName('x'.repeat(40)).length, G.NAME_MAX);
  assert.equal(G.cleanName('y'.repeat(60), G.GROUP_MAX).length, G.GROUP_MAX);
  assert.equal(G.cleanName(null), '');
  assert.equal(G.cleanName('a b'), 'a b');
});
test('codes are four letters with no vowels, from typing or a link', () => {
  assert.equal(G.cleanCode('bx-m t9q'), 'BXMT');
  assert.equal(G.cleanCode('aeiou'), '');
  assert.equal(G.goodCode('BXMT'), true);
  assert.equal(G.goodCode('BXM'), false);
  assert.equal(G.goodCode('BAMT'), false);
  assert.equal(G.codeIn('/g/bxmt', ''), 'BXMT');
  assert.equal(G.codeIn('/', '?join=QHRN'), 'QHRN');
  assert.equal(G.codeIn('/', '?strip=b&join=QHRN'), 'QHRN');
  assert.equal(G.codeIn('/g/BAMT', ''), '');
  assert.equal(G.codeIn('/g/BXMTX', ''), '');
  assert.equal(G.inviteLink('BXMT'), 'https://dailies.teloone.au/g/BXMT');
});

// ---- sending ----
test('a day is sent once it has something the group hasn\'t been sent, and only from the day the phone joined', () => {
  const group = { since: '2026-12-01', sent: { '2026-12-02': '21--------' } };
  const byDay = { '2026-11-30': '2222222222', '2026-12-02': '21--------', '2026-12-03': '1---------' };
  assert.deepEqual(G.toSend(group, byDay), { '2026-12-03': '1---------' });
  assert.deepEqual(G.toSend(group, { '2026-12-02': '210-------' }), { '2026-12-02': '210-------' });
  // A grade can't be changed once sent, so a different one is nothing new
  assert.deepEqual(G.toSend(group, { '2026-12-02': '12--------' }), {});
  const kept = G.keepSent({ '2026-11-01': '1---------', '2026-12-02': '2---------', '2026-12-03': 'bad' }, '2026-12-03');
  assert.deepEqual(kept, { '2026-12-02': '2---------' });
});

// ---- the stand-in server keeps the API's promises ----
test('the API: start, join by code, results first-stands, no secrets in answers', async t => {
  const { serve } = await import('../scripts/groups-mock.mjs');
  const server = await serve({ port: 0, today: '2026-12-03', empty: true, quiet: true });
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api`;
  const ask = async (method, p, body, me) => {
    const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', ...(me ? { Authorization: `Bearer ${me.id}.${me.secret}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json().catch(() => null) };
  };
  const made = await ask('POST', '/groups', { name: '  Thursday   lot ', me: 'Sam' });
  assert.equal(made.status, 201);
  assert.equal(made.data.name, 'Thursday lot');
  assert.ok(G.goodCode(made.data.code));
  const sam = made.data.me, id = made.data.id;
  const look = await ask('GET', `/codes/${made.data.code.toLowerCase()}`);
  assert.deepEqual([look.status, look.data.name, look.data.members, look.data.full], [200, 'Thursday lot', 1, false]);
  const mia = (await ask('POST', `/codes/${made.data.code}/join`, { me: 'Mia' })).data.me;
  // Results: the first one stands; sending again changes nothing.
  assert.deepEqual((await ask('PUT', `/groups/${id}/days/2026-12-03`, { grades: '21--------' }, sam)).data, { day: '2026-12-03', grades: '21--------' });
  assert.deepEqual((await ask('PUT', `/groups/${id}/days/2026-12-03`, { grades: '0221------' }, sam)).data.grades, '2121------');
  assert.equal((await ask('PUT', `/groups/${id}/days/2026-11-01`, { grades: '1---------' }, sam)).status, 400);
  assert.equal((await ask('PUT', `/groups/${id}/days/2026-12-03`, { grades: '9---------' }, sam)).status, 400);
  const read = await ask('GET', `/groups/${id}?week=2026-11-30`, null, mia);
  assert.equal(read.status, 200);
  assert.deepEqual(read.data.members.map(m => m.name), ['Sam', 'Mia']);
  assert.deepEqual(read.data.days, { '2026-12-03': { [sam.id]: '2121------' } });
  assert.ok(!JSON.stringify(read.data).includes(sam.secret) && !JSON.stringify(read.data).includes('hash'));
  // A wrong secret is no group at all; so is a member of another group.
  assert.equal((await ask('GET', `/groups/${id}?week=2026-11-30`, null, { id: sam.id, secret: 'x'.repeat(32) })).status, 404);
  assert.equal((await ask('GET', `/groups/${id}?week=2026-12-01`, null, sam)).status, 400);
  // Leaving erases you and your days.
  assert.equal((await ask('DELETE', `/groups/${id}/me`, null, sam)).status, 200);
  const after = await ask('GET', `/groups/${id}?week=2026-11-30`, null, mia);
  assert.deepEqual([after.data.members.map(m => m.name), after.data.days], [['Mia'], {}]);
  assert.equal((await ask('GET', `/groups/${id}?week=2026-11-30`, null, sam)).status, 404);
  // Codes that miss are counted, and cut off.
  for (let i = 0; i < 10; i++) await ask('GET', '/codes/ZZZZ');
  assert.equal((await ask('GET', '/codes/ZZZZ')).status, 429);
});

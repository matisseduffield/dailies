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

test('every game saves its grade and score with its result for the home screen, and only from the day\'s game', () => {
  for (const game of G.GAMES) {
    const page = fs.readFileSync(path.join(WEB, game, 'index.html'), 'utf8');
    const saves = page.match(/localStorage\.setItem\('hub\.[a-z]+', JSON\.stringify\(\{[^\n]*\}\)\)/g) || [];
    assert.equal(saves.length, 1, game);
    assert.match(saves[0], /grade: L\.grade\([^\n]*, score: \{ w: /, game);
    // Every field the score names is one Groups knows, and every one it knows is there
    const fields = [...saves[0].slice(saves[0].indexOf('score: {')).matchAll(/\b([a-z]): /g)].map(m => m[1]);
    assert.deepEqual(fields.filter(f => f !== 'v').sort(), Object.keys(G.SPEC[game].fields).sort(), game);
    // and its picture, made where it can't stop the result saving
    assert.match(saves[0], /\.\.\.\(\(\) => \{ try \{ return \{ v: /, game);
    // report() reads the day's record (state.days[today]), never Practice's
    const report = page.slice(page.indexOf('function report('), page.indexOf(saves[0]));
    assert.match(report, /const rec = state\.days\[today\];/, game);
  }
});

// ---- each game's line, rebuilt on another phone from its score ----
const line = (game, r) => G.lineOf(game, G.check(game, { ...r, g: G.gradeFrom(game, r) }));
test('each game\'s line is rebuilt from a few numbers in the game\'s own words', () => {
  assert.equal(line('slugle', { w: 1, s: 5, p: 5, h: 0 }), 'Solved in 5, par 5');
  assert.equal(line('slugle', { w: 1, s: 7, p: 5, h: 2 }), 'Solved in 7, par 5, 2 hints');
  assert.equal(line('hunch', { w: 1, n: 4 }), 'Got it in 4');
  assert.equal(line('hunch', { w: 0, n: 6 }), 'Out of tries');
  const S = lib('sorted');
  assert.equal(line('sorted', { w: 1, m: 0, s: 4, t: 4 }), 'No mistakes');
  assert.equal(line('sorted', { w: 1, m: 2, s: 4, t: 4 }), S.mistakeText(2));
  assert.equal(line('sorted', { w: 0, m: 4, s: 2, t: 4 }), '2 of 4 sorted');
  assert.equal(line('reach', { w: 1, n: 4, p: 3 }), 'Solved in 4, par 3');
  assert.equal(line('reach', { w: 0, n: 2, p: 3 }), 'Gave up');
  const C = lib('cluey');
  // Clean is said by the tag beside the name, so the line is the time alone
  assert.equal(line('cluey', { w: 1, h: 0, t: 252 }), C.clock(252000));
  assert.equal(line('cluey', { w: 1, h: 2, t: 3725 }), `${C.clock(3725000)}, 2 helps`);
  assert.equal(line('cluey', { w: 0, h: 1, t: 60 }), 'Gave up');
  assert.equal(line('mend', { w: 1, l: 2, a: 24, e: 3, u: 0 }), '2 of 24 swaps left');
  assert.equal(line('mend', { w: 0, l: 0, a: 24, e: 3, u: 1 }), 'Gave up');
  assert.equal(line('mend', { w: 0, l: 0, a: 24, e: 3, u: 0 }), 'Out of swaps');
  const D = lib('dated');
  assert.equal(line('dated', { w: 1, n: 7, t: 7, l: 1 }), `7 of 7, ${D.livesText(1)}`);
  assert.equal(line('dated', { w: 1, n: 7, t: 7, l: 3 }), `7 of 7, ${D.livesText(3)}`);
  assert.equal(line('dated', { w: 0, n: 5, t: 7, l: 0 }), '5 of 7, out of lives');
  const O = lib('overland');
  assert.equal(line('overland', { w: 1, n: 6, b: 5 }), O.scoreText({ best: 5 }, { won: true, used: 6 }));
  assert.equal(line('overland', { w: 1, n: 1, b: 1 }), O.scoreText({ best: 1 }, { won: true, used: 1 }));
  assert.equal(line('overland', { w: 0, n: 8, b: 5 }), O.scoreText({ best: 5 }, { won: false, used: 8 }));
  assert.equal(line('splice', { w: 1, c: 1, u: 0 }), 'Solved with 1 check');
  assert.equal(line('splice', { w: 0, c: 3, u: 0 }), 'Out of checks');
  const T = lib('shunt');
  assert.equal(line('shunt', { w: 1, n: 14, p: 12, u: 0 }), T.scoreText(14, 12, { won: true }));
  assert.equal(line('shunt', { w: 0, n: 5, p: 12, u: 1 }), T.scoreText(5, 12, { won: false, gaveUp: true }));
  assert.equal(line('shunt', { w: 0, n: 30, p: 12, u: 0 }), T.scoreText(30, 12, { won: false, gaveUp: false }));
  // No more than a grade (held back, or saved before scores), or nothing at all
  assert.equal(G.lineOf('hunch', { g: 1 }), 'Solved');
  assert.equal(G.lineOf('hunch', { g: 2 }), 'Clean');
  assert.equal(G.lineOf('hunch', { g: 0 }), 'Lost');
  assert.equal(G.lineOf('hunch', null), 'Not played');
});
test('the grade worked out from a score agrees with each game\'s own rule', () => {
  const pairs = {
    slugle: [[{ w: 1, s: 5, p: 5, h: 0 }, [5, 5, 0]], [{ w: 1, s: 5, p: 5, h: 1 }, [5, 5, 1]], [{ w: 1, s: 6, p: 5, h: 0 }, [6, 5, 0]]],
    hunch: [[{ w: 1, n: 3 }, [true, 3]], [{ w: 1, n: 4 }, [true, 4]], [{ w: 0, n: 6 }, [false, 6]]],
    sorted: [[{ w: 1, m: 0, s: 4, t: 4 }, [true, 0]], [{ w: 1, m: 1, s: 4, t: 4 }, [true, 1]], [{ w: 0, m: 4, s: 1, t: 4 }, [false, 4]]],
    reach: [[{ w: 1, n: 3, p: 3 }, [true, 3, 3]], [{ w: 1, n: 4, p: 3 }, [true, 4, 3]], [{ w: 0, n: 1, p: 3 }, [false, 1, 3]]],
    mend: [[{ w: 1, l: 3, a: 24, e: 3, u: 0 }, [true, 3, 3]], [{ w: 1, l: 1, a: 24, e: 3, u: 0 }, [true, 1, 3]], [{ w: 0, l: 0, a: 24, e: 3, u: 1 }, [false, 0, 3]]],
    dated: [[{ w: 1, n: 7, t: 7, l: 3 }, [true, 3]], [{ w: 1, n: 7, t: 7, l: 2 }, [true, 2]], [{ w: 0, n: 4, t: 7, l: 0 }, [false, 0]]],
    overland: [[{ w: 1, n: 4, b: 4 }, [true, 4, 4]], [{ w: 1, n: 5, b: 4 }, [true, 5, 4]], [{ w: 0, n: 9, b: 4 }, [false, 9, 4]]],
    splice: [[{ w: 1, c: 1, u: 0 }, [true, 1]], [{ w: 1, c: 2, u: 0 }, [true, 2]], [{ w: 0, c: 3, u: 1 }, [false, 3]]],
    shunt: [[{ w: 1, n: 12, p: 12, u: 0 }, [true, 12, 12]], [{ w: 1, n: 13, p: 12, u: 0 }, [true, 13, 12]], [{ w: 0, n: 3, p: 12, u: 1 }, [false, 3, 12]]],
  };
  for (const [game, cases] of Object.entries(pairs)) for (const [score, args] of cases) assert.equal(G.gradeFrom(game, score), lib(game).grade(...args), `${game} ${JSON.stringify(score)}`);
  for (const h of [0, 2]) for (const w of [0, 1]) assert.equal(G.gradeFrom('cluey', { w, h, t: 100 }), lib('cluey').grade({ won: !!w, checks: h, reveals: 0, misses: 0 }));
});
test('a result is shared only whole and in range, with its grade agreeing: nothing else gets through', () => {
  assert.deepEqual(G.check('hunch', { g: 1, w: 1, n: 4 }), { g: 1, w: 1, n: 4 });
  assert.deepEqual(G.check('hunch', { g: 2 }), { g: 2 });
  assert.equal(G.check('hunch', { g: 2, w: 1, n: 4 }), null, 'grade that disagrees');
  assert.equal(G.check('hunch', { g: 1, w: 1, n: 7 }), null, 'out of range');
  assert.equal(G.check('hunch', { g: 1, w: 1, n: 4.5 }), null, 'not whole');
  assert.equal(G.check('hunch', { g: 1, w: 1, n: '4' }), null, 'a string');
  assert.equal(G.check('hunch', { g: 1, w: 1 }), null, 'missing');
  assert.equal(G.check('hunch', { g: 1, w: 1, n: 4, text: 'hi' }), null, 'extra');
  assert.equal(G.check('hunch', { g: 3 }), null);
  assert.equal(G.check('chess', { g: 1 }), null);
  assert.equal(G.check('hunch', [1]), null);
  assert.equal(G.check('sorted', { g: 1, w: 1, m: 1, s: 4, t: 5 }), null);
});
test('a picture goes with a result only when it is short and agrees with the score', () => {
  const ok = (game, r) => assert.deepEqual(G.check(game, r), r, `${game} ${r.v}`);
  const no = (game, r) => assert.equal(G.check(game, r), null, `${game} ${r.v}`);
  ok('slugle', { g: 1, w: 1, s: 6, p: 5, h: 1, v: 'sshsss' });
  no('slugle', { g: 1, w: 1, s: 6, p: 5, h: 0, v: 'sshsss' });
  no('slugle', { g: 1, w: 1, s: 6, p: 5, h: 1, v: 'sssss' });
  ok('hunch', { g: 1, w: 1, n: 4, v: '00100' + '01200' + '22021' + '22222' });
  no('hunch', { g: 1, w: 1, n: 4, v: '22222' + '01200' + '22021' + '22222' });
  no('hunch', { g: 0, w: 0, n: 6, v: '00100'.repeat(5) + '22222' });
  ok('hunch', { g: 0, w: 0, n: 6, v: '00100'.repeat(6) });
  ok('sorted', { g: 1, w: 1, m: 1, s: 4, t: 4, v: '0x123' });
  no('sorted', { g: 1, w: 1, m: 1, s: 4, t: 4, v: '0x113' });
  ok('reach', { g: 2, w: 1, n: 3, p: 3, v: '+x/' });
  no('reach', { g: 2, w: 1, n: 3, p: 3, v: '+7/' });
  ok('cluey', { g: 1, w: 1, h: 2, t: 300, v: '....#' + '.c...' + '..#..' + '...r.' + '#....' });
  no('cluey', { g: 2, w: 1, h: 0, t: 300, v: '....#' + '.c...' + '..#..' + '.....' + '#....' });
  no('cluey', { g: 1, w: 1, h: 2, t: 300, v: '....#.c...' });
  ok('mend', { g: 1, w: 1, l: 2, a: 24, e: 3, u: 0, v: '2'.repeat(22) });
  no('mend', { g: 1, w: 1, l: 2, a: 24, e: 3, u: 0, v: '2'.repeat(20) });
  ok('dated', { g: 1, w: 1, n: 7, t: 7, l: 2, v: '11101111' });
  no('dated', { g: 1, w: 1, n: 7, t: 7, l: 2, v: '1111111' });
  ok('overland', { g: 1, w: 1, n: 5, b: 4, v: '22122' });
  ok('splice', { g: 1, w: 1, c: 2, u: 0, v: '110101|111111' });
  no('splice', { g: 1, w: 1, c: 2, u: 0, v: '110101|111011' });
  no('splice', { g: 1, w: 1, c: 2, u: 0, v: '110101|1111' });
  ok('shunt', { g: 1, w: 1, n: 14, p: 12, u: 0, v: 'h' });
  no('shunt', { g: 1, w: 1, n: 14, p: 12, u: 0, v: 'hard' });
  // Never words, never long, never without a score
  no('hunch', { g: 1, w: 1, n: 4, v: 'a'.repeat(20) });
  no('overland', { g: 1, w: 1, n: 40, b: 4, v: '1'.repeat(82) });
  no('hunch', { g: 1, v: '22222' });
});
test('every game says what clean is in a few plain words, beside the rule that grades it', () => {
  for (const game of G.GAMES) {
    const rule = G.SPEC[game].rule;
    assert.ok(typeof rule === 'string' && rule.length > 3 && rule.length <= 40, game);
    assert.match(rule, /^[A-Z][a-z ,]+$/, game);
  }
  // One wording for one rule: each game clean at par or under says so the same way.
  for (const game of ['slugle', 'reach', 'shunt']) assert.match(G.SPEC[game].rule, /^At par or under\b/, game);
  // The sheet is built from those words, in Home's order
  const page = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  assert.match(page, /\$\('rulesList'\)\.replaceChildren\(\.\.\.GAMES\.map\(game => \{[\s\S]*?G\.SPEC\[game\.id\]\.rule/);
  // Reached from the group's menu, first in it; the rule is said once, at the sheet's top
  assert.match(page, /<div class="menu" id="groupMenu" role="menu" hidden>\s*<button class="menu-row" id="rulesRow"[^\n]*<span>How scoring works<\/span><\/button>/);
  assert.match(page, /\$\('rulesRow'\)\.addEventListener\('click'/);
  assert.equal((page.match(/One point a solve, two for a clean one/g) || []).length, 1);
  assert.doesNotMatch(page, /gp-foot|rulesBtn/);
});
test('each picture has words for a screen reader that give nothing away', () => {
  const said = {
    slugle: [{ w: 1, s: 7, p: 5, h: 1, v: 'sshssss' }, '7 steps, par 5, 1 helped by a hint'],
    hunch: [{ w: 1, n: 2, v: '0120022222' }, '2 tries, the last all right'],
    sorted: [{ w: 1, m: 1, s: 4, t: 4, v: '0x123' }, '5 tries: 1 wrong one, 4 groups found'],
    reach: [{ w: 1, n: 3, p: 3, v: '+x/' }, '3 moves: plus, times, divide'],
    cluey: [{ w: 1, h: 0, t: 99, v: '....#' + '.....' + '..#..' + '.....' + '#....' }, 'A 5 by 5 grid, all filled unaided'],
    mend: [{ w: 1, l: 2, a: 24, e: 3, u: 0, v: '2'.repeat(20) + '10' }, '22 swaps of 24: 20 put two letters right, 1 one, 1 none'],
    dated: [{ w: 1, n: 7, t: 7, l: 2, v: '11101111' }, '8 cards: 7 right, 1 wrong'],
    overland: [{ w: 1, n: 5, b: 4, v: '22122' }, '5 guesses: 4 on a shortest route, 1 joined but off it'],
    splice: [{ w: 1, c: 2, u: 0, v: '110101|111111' }, '2 checks: 4 of 6, then 6 of 6 links right'],
    shunt: [{ w: 1, n: 14, p: 12, u: 0, v: 'h' }, '14 moves against par 12, Hard mode'],
  };
  for (const game of G.GAMES) assert.equal(G.describe(game, said[game][0]), said[game][1], game);
  assert.equal(G.describe('hunch', { g: 1 }), '');
  // A day's row, in one sentence
  assert.equal(G.daySummary({ hunch: { g: 2 }, sorted: { g: 2 }, reach: { g: 1 }, mend: { g: 0 } }), '2 clean, 1 solved, 1 lost, 6 not played');
  assert.equal(G.daySummary({}), '10 not played');
});
test('how someone did is shown whole only to someone who has finished that game today', () => {
  assert.equal(G.canSee('hunch', { hunch: { g: 0 } }), true);
  assert.equal(G.canSee('hunch', { hunch: { g: 2, w: 1, n: 2 } }), true);
  assert.equal(G.canSee('hunch', { sorted: { g: 1 } }), false);
  assert.equal(G.canSee('hunch', {}), false);
  assert.equal(G.canSee('hunch', undefined), false);
  // Before then: the grade alone, and its line is Solved, Clean or Lost. Nothing the game hides.
  const overland = { g: 1, w: 1, n: 6, b: 4, v: '221122' }, slugle = { g: 2, w: 1, s: 5, p: 5, h: 0, v: 'sssss' };
  assert.deepEqual(G.seen('overland', overland, {}, false), { g: 1 });
  assert.equal(G.lineOf('overland', G.seen('overland', overland, {}, false)), 'Solved');
  assert.equal(G.lineOf('slugle', G.seen('slugle', slugle, { hunch: { g: 1 } }, false)), 'Clean');
  assert.equal(G.lineOf('dated', G.seen('dated', { g: 0, w: 0, n: 5, t: 7, l: 0 }, {}, false)), 'Lost');
  for (const [game, r] of [['overland', overland], ['slugle', slugle]]) assert.doesNotMatch(G.lineOf(game, G.seen(game, r, {}, false)), /\d|best|par/);
  // Once finished, or for your own: whole, the line in the game's words.
  assert.equal(G.lineOf('overland', G.seen('overland', overland, { overland: { g: 0 } }, false)), '6 guesses, best 4');
  assert.equal(G.lineOf('slugle', G.seen('slugle', slugle, {}, true)), 'Solved in 5, par 5');
  assert.equal(G.seen('hunch', null, {}, false), null);
  // The page draws every line and picture from what seen() gives, and Clean once
  const page = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  assert.match(page, /const res = G\.seen\(game\.id, r\.results\[game\.id\] \|\| null, mine, r\.me\)/);
  assert.match(page, /const pic = whole \? picture\(game\.id, res\) : null;/);
  assert.match(page, /if \(whole && res\.g === 2\) top\.append\(el\('span', 'clean-tag', 'Clean'\)\);/);
  assert.match(page, /const mine = myResults\(\)\[todayKey\(\)\] \|\| \{\};/);
});

// ---- from saved results to a day's results ----
const lostOf = r => !!r.lost;
test('a game counts once finished; one saved before grades goes only if lost, as a win then can\'t say if it was clean', () => {
  assert.equal(G.resultOf('hunch', null, false), null);
  assert.equal(G.resultOf('hunch', { started: true }, false), null);
  assert.deepEqual(G.resultOf('hunch', { text: 'Got it in 2', grade: 2, score: { w: 1, n: 2 } }, false), { g: 2, w: 1, n: 2 });
  assert.equal(G.resultOf('hunch', { text: 'Got it in 2' }, false), null);
  assert.deepEqual(G.resultOf('hunch', { text: 'Got it in 5', grade: 1 }, false), { g: 1 });
  assert.deepEqual(G.resultOf('hunch', { text: 'Out of tries' }, true), { g: 0 });
  assert.deepEqual(G.resultOf('hunch', { text: 'Odd', grade: 2, score: { w: 1, n: 99 } }, false), { g: 2 });
  // A picture that doesn't agree is left off, and the rest still goes
  assert.deepEqual(G.resultOf('hunch', { text: 'Got it in 2', score: { w: 1, n: 2, v: 'nonsense' } }, false), { g: 2, w: 1, n: 2 });
  assert.deepEqual(G.resultOf('hunch', { text: 'Got it in 2', score: { w: 1, n: 2, v: '0120022222' } }, false), { g: 2, w: 1, n: 2, v: '0120022222' });
});
test('the saved results become each day\'s results', () => {
  const today = 'Thu Dec 03 2026', yesterday = 'Wed Dec 02 2026';
  const saved = [
    { date: today, text: '', grade: 2, score: { w: 1, s: 5, p: 5, h: 0 } }, { date: today, started: true }, { date: yesterday, text: '', lost: true, grade: 0, score: { w: 0, m: 4, s: 1, t: 4 } },
    null, { date: today, text: '' }, null, null, null, null, { date: today, text: '', lost: true },
  ];
  assert.deepEqual(G.dayResults(saved, lostOf), {
    '2026-12-03': { slugle: { g: 2, w: 1, s: 5, p: 5, h: 0 }, shunt: { g: 0 } },
    '2026-12-02': { sorted: { g: 0, w: 0, m: 4, s: 1, t: 4 } },
  });
  assert.equal(G.keyOf('Mon Nov 30 2026'), '2026-11-30');
  assert.equal(G.keyOf('nonsense'), null);
});
test('a day is out of 20, and what was recorded first stands', () => {
  const all = Object.fromEntries(G.GAMES.map(g => [g, { g: 2 }]));
  assert.equal(G.points(all), 20);
  assert.equal(G.points({ hunch: { g: 1 }, sorted: { g: 0 }, nonsense: { g: 2 } }), 1);
  assert.equal(G.played({ hunch: { g: 1 }, sorted: { g: 0 } }), 2);
  assert.deepEqual(G.merge({ hunch: { g: 2 } }, { hunch: { g: 1 }, sorted: { g: 0 } }), { hunch: { g: 2 }, sorted: { g: 0 } });
  assert.deepEqual(G.merge(undefined, { hunch: { g: 9 } }), {});
});

// ---- places ----
const row = (name, points, me = false) => ({ id: name.toLowerCase(), name, points, played: points ? 1 : 0, me });
test('ties share a place, and the next place skips', () => {
  const ranked = G.rank([row('Sam', 8, true), row('Mia', 15), row('Ruby', 8), row('Theo', 0), row('Ben', 10), row('Lola', 3)]);
  assert.deepEqual(ranked.map(r => `${r.place} ${r.name}`), ['1 Mia', '2 Ben', '3 Ruby', '3 Sam', '5 Lola', '6 Theo']);
  assert.deepEqual(ranked.map(r => r.tied), [false, false, true, true, false, false]);
  assert.deepEqual(G.rank([row('A', 0), row('B', 0)]).map(r => r.place), [1, 1]);
});
const BOARD = {
  members: [{ id: 'm', name: 'Mia' }, { id: 's', name: 'Sam' }, { id: 'b', name: 'Ben' }],
  days: {
    '2026-11-29': { m: Object.fromEntries(G.GAMES.map(g => [g, { g: 2 }])) },
    '2026-11-30': { m: { hunch: { g: 2, w: 1, n: 3 } }, s: { hunch: { g: 1, w: 1, n: 5 }, sorted: { g: 1 } } },
    '2026-12-02': { s: { shunt: { g: 2 } } },
    '2026-12-03': { m: { hunch: { g: 1, w: 1, n: 5 } }, b: { hunch: { g: 1, w: 1, n: 4 }, sorted: { g: 0 } }, s: { sorted: { g: 2, w: 1, m: 0, s: 4, t: 4 } } },
  },
};
test('a group\'s day, and its week from Monday with the days each played', () => {
  const day = G.dayBoard(BOARD, 's', '2026-12-03');
  assert.deepEqual(day.map(r => [r.place, r.name, r.points, r.played, r.me]), [[1, 'Sam', 2, 1, true], [2, 'Ben', 1, 2, false], [2, 'Mia', 1, 1, false]]);
  const week = G.weekBoard(BOARD, 's', '2026-12-03');
  // The Sunday before is another week.
  assert.deepEqual(week.map(r => [r.name, r.points, r.days]), [['Sam', 6, 3], ['Mia', 3, 2], ['Ben', 1, 1]]);
  assert.deepEqual(G.weekKeys('2026-12-06'), ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
  assert.equal(G.monday('2026-11-30'), '2026-11-30');
});
test('your group\'s line in Groups says where you stand today', () => {
  const ranked = rows => G.rank(rows);
  assert.equal(G.todayLine(ranked([row('Mia', 0), row('Sam', 0, true)])), 'No one has played today');
  assert.equal(G.todayLine(ranked([row('Mia', 6), row('Sam', 0, true)])), 'Not played yet today');
  assert.equal(G.todayLine(ranked([row('Mia', 15), row('Ben', 10), row('Sam', 8, true), row('Lola', 3), row('Theo', 0), row('Ruby', 2)])), '3rd of 6 today');
  assert.equal(G.todayLine(ranked([row('Mia', 9), row('Ruby', 8), row('Sam', 8, true)])), 'Joint 2nd of 3 today');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101].map(G.ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st']);
});

// ---- what people type, and links ----
test('names are one line, trimmed and cut to length', () => {
  assert.equal(G.cleanName('  Sam \n  Smith\t'), 'Sam Smith');
  assert.equal(G.cleanName('x'.repeat(40)).length, G.NAME_MAX);
  assert.equal(G.cleanName('y'.repeat(60), G.GROUP_MAX).length, G.GROUP_MAX);
  assert.equal(G.cleanName(null), '');
  assert.equal(G.cleanName('a\u2028b'), 'a b');
});
test('codes are four letters with no vowels, from typing or a link', () => {
  assert.equal(G.cleanCode('bx-m t9q'), 'BXMT');
  assert.equal(G.cleanCode('aeiou'), '');
  assert.equal(G.goodCode('BXMT'), true);
  assert.equal(G.goodCode('BXM'), false);
  assert.equal(G.goodCode('BAMT'), false);
  assert.equal(G.codeIn('?join=QHRN'), 'QHRN');
  assert.equal(G.codeIn('?join=qhrn'), 'QHRN');
  assert.equal(G.codeIn('?a=1&join=QHRN'), 'QHRN');
  assert.equal(G.codeIn('?join=BAMT'), '');
  assert.equal(G.codeIn('?join=BXMTX'), '');
  assert.equal(G.codeIn(''), '');
  assert.equal(G.inviteLink('BXMT'), 'https://dailies.teloone.au/g/BXMT');
});

// ---- sending ----
test('a game is sent once, and only from the day the phone joined', () => {
  const group = { since: '2026-12-01', sent: { '2026-12-02': ['hunch'] } };
  const byDay = { '2026-11-30': { hunch: { g: 1 } }, '2026-12-02': { hunch: { g: 2 } }, '2026-12-03': { sorted: { g: 1 }, junk: { g: 1 } } };
  assert.deepEqual(G.toSend(group, byDay), { '2026-12-03': { sorted: { g: 1 } } });
  assert.deepEqual(G.toSend(group, { '2026-12-02': { hunch: { g: 2 }, reach: { g: 0 } } }), { '2026-12-02': { reach: { g: 0 } } });
  const kept = G.keepSent({ '2026-11-01': ['hunch'], '2026-12-02': ['hunch', 'chess'], '2026-12-03': 'bad' }, '2026-12-03');
  assert.deepEqual(kept, { '2026-12-02': ['hunch'] });
});

// ---- Home is the games ----
test('Home draws nothing about groups but the friends button, and fetches nothing: it only sends this phone\'s results', () => {
  const page = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  const main = page.slice(page.indexOf('<main>'), page.indexOf('</main>'));
  assert.doesNotMatch(main, /group|strip/i);
  const render = page.slice(page.indexOf('  function render() {'), page.indexOf('  // The record beside the day'));
  assert.match(render, /sendResults\(\);/);
  assert.doesNotMatch(render, /G\.read|drawGroup|Groups/);
  // The way in is the friends button at the top, beside the menu, outside the games
  assert.ok(page.indexOf('id="groupsBtn"') > 0 && page.indexOf('id="groupsBtn"') < page.indexOf('id="menuBtn"') && page.indexOf('id="groupsBtn"') < page.indexOf('<main>'));
  assert.doesNotMatch(page, /id="groupsRow"/);
  assert.doesNotMatch(page, /#menuBtn[^{]*group/i);
  // Sent too when the app comes back to the front (and on iPhone, when the clock is retaken)
  assert.match(page, /document\.addEventListener\('visibilitychange', \(\) => \{ if \(!document\.hidden\) render\(\); \}\);/);
  assert.match(page, /addEventListener\('clock', render\);/);
  // The ten game pages load no Groups and talk to no server
  for (const game of G.GAMES) assert.doesNotMatch(fs.readFileSync(path.join(WEB, game, 'index.html'), 'utf8'), /groups\.js|fetch\(/, game);
});

// ---- the stand-in server keeps the API's promises ----
test('the API: start, join by code, results checked and first-stands, no secrets in answers', async t => {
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
  assert.deepEqual([look.status, look.data], [200, { name: 'Thursday lot', members: 1 }]);
  const mia = (await ask('POST', `/codes/${made.data.code}/join`, { me: 'Mia' })).data.me;
  const day = `/groups/${id}/days/2026-12-03`;
  assert.deepEqual((await ask('PUT', day, { results: { hunch: { g: 1, w: 1, n: 4 } } }, sam)).data, { day: '2026-12-03', games: ['hunch'] });
  // A picture that doesn't agree with its score is refused
  assert.equal((await ask('PUT', day, { results: { reach: { g: 2, w: 1, n: 3, p: 3, v: '+x' } } }, sam)).status, 422);
  // The first one stands; a gap is filled
  assert.deepEqual((await ask('PUT', day, { results: { hunch: { g: 2, w: 1, n: 2 }, sorted: { g: 2, w: 1, m: 0, s: 4, t: 4 } } }, sam)).data.games.sort(), ['hunch', 'sorted']);
  // Anything not whole, in range and agreeing is refused, as is a day out of range
  for (const results of [{ hunch: { g: 1, w: 1, n: 9 } }, { hunch: { g: 2, w: 1, n: 5 } }, { hunch: { g: 1, w: 1, n: 4, note: 'hi' } }, { chess: { g: 1 } }, {}, 'x']) {
    assert.equal((await ask('PUT', day, { results }, sam)).status, 422, JSON.stringify(results));
  }
  assert.equal((await ask('PUT', `/groups/${id}/days/2026-11-01`, { results: { hunch: { g: 1 } } }, sam)).status, 400);
  const read = await ask('GET', `/groups/${id}?week=2026-11-30`, null, mia);
  assert.equal(read.status, 200);
  assert.deepEqual(read.data.members.map(m => m.name), ['Sam', 'Mia']);
  // Mia has played neither, so Sam's come as their grades alone.
  assert.deepEqual(read.data.days, { '2026-12-03': { [sam.id]: { hunch: { g: 1 }, sorted: { g: 2 } } } });
  assert.ok(!JSON.stringify(read.data).includes(sam.secret) && !JSON.stringify(read.data).includes('hash'));
  // A wrong secret is no group at all.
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

// ---- the invite's QR code ----
test('qr: an invite link becomes a 29-square code with its three finders, the same every time', () => {
  const m = G.qr(G.inviteLink('DMWN'));
  assert.equal(m.length, 29);
  assert.ok(m.every(r => r.length === 29));
  for (const [x0, y0] of [[0, 0], [22, 0], [0, 22]]) {
    for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) {
      assert.equal(m[y0 + y][x0 + x], Math.max(Math.abs(x - 3), Math.abs(y - 3)) !== 2, `finder at ${x0},${y0}`);
    }
  }
  // Checked once with a QR reader (jsQR) to read back as the link; held to that here.
  const bits = m.map(r => r.map(b => (b ? 1 : 0)).join('')).join('\n');
  assert.equal(require('node:crypto').createHash('sha256').update(bits).digest('hex').slice(0, 16), 'ea2630088ac1e258');
  assert.equal(G.qr('a').length, 21);
  assert.throws(() => G.qr('x'.repeat(200)));
});

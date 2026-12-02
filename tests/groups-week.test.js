// The Week on a group's page: each person's seven days, from the board the page already reads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../web/groups.js');

const BOARD = {
  members: [{ id: 'm', name: 'Mia', since: '2026-11-16' }, { id: 's', name: 'Sam', since: '2026-11-16' }, { id: 'a', name: 'Alex', since: '2026-12-02' }],
  days: {
    '2026-11-30': { m: { hunch: { g: 2 }, sorted: { g: 1 } }, s: { hunch: { g: 2 }, sorted: { g: 1 } } },
    '2026-12-01': { m: { hunch: { g: 0 } } },
    '2026-12-02': { s: { hunch: { g: 1 } }, a: { hunch: { g: 2 } } },
  },
};

test('the week has each day: its points, the best in the group marked (shared when level), a day not played', () => {
  const week = Object.fromEntries(G.weekBoard(BOARD, 's', '2026-12-02').map(r => [r.name, r.week]));
  // Monday: level, so both best. Tuesday: Mia played and lost all, Sam didn't play.
  assert.deepEqual(week.Mia.slice(0, 3), [{ points: 3, played: true, best: true }, { points: 0, played: true, best: false }, { points: 0, played: false, best: false }]);
  assert.deepEqual(week.Sam.slice(0, 3), [{ points: 3, played: true, best: true }, { points: 0, played: false, best: false }, { points: 1, played: true, best: false }]);
});

test('nothing for a day still to come, or before someone joined', () => {
  const week = Object.fromEntries(G.weekBoard(BOARD, 's', '2026-12-02').map(r => [r.name, r.week]));
  assert.deepEqual(week.Alex, [null, null, { points: 2, played: true, best: true }, null, null, null, null]);
  assert.deepEqual(week.Sam.slice(3), [null, null, null, null]);
  // Totals and days played still rank the week
  assert.deepEqual(G.weekBoard(BOARD, 's', '2026-12-02').map(r => [r.name, r.points, r.days]), [['Sam', 4, 2], ['Mia', 3, 2], ['Alex', 2, 1]]);
});

test('a Monday with only Monday played is a week of one day', () => {
  const board = { members: [{ id: 's', name: 'Sam' }], days: { '2026-11-30': { s: { hunch: { g: 2 } } } } };
  assert.deepEqual(G.weekBoard(board, 's', '2026-11-30')[0].week, [{ points: 2, played: true, best: true }, null, null, null, null, null, null]);
});

test('the page draws seven cells, says each row as one sentence and the rule once in How scoring works', () => {
  const page = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
  assert.match(page, /const body = today \? gameIcons\(r\.results\) : weekCells\(r\);/);
  assert.match(page, /: \$\{weekWords\(r\)\}`/);
  assert.match(page, /'MTWTFSS'/);
  assert.match(page, /In the week, gold marks the best score of each day\./);
  assert.doesNotMatch(page, /weekRace|race-bar/);
});

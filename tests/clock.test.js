const test = require('node:test');
const assert = require('node:assert');

process.env.TZ = 'Australia/Sydney';   // UTC+11 on these dates
const Clock = require('../web/clock.js');

const NOON_UTC = Date.UTC(2026, 10, 5, 12, 0, 0);   // 11 pm in Sydney, the 5th

const fields = d => [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()];

test('the time comes from the reading, not the phone', () => {
  assert.deepStrictEqual(fields(Clock.wall({ now: NOON_UTC, offset: 660 })), [2026, 11, 5, 23]);
});

test('a phone zone ahead of the connection brings nothing early', () => {
  // The player is in Perth, UTC+8, with the phone set to Sydney.
  assert.deepStrictEqual(fields(Clock.wall({ now: NOON_UTC, offset: 480 })), [2026, 11, 5, 20]);
  // Past midnight on the phone, still the 5th where the connection is.
  const later = NOON_UTC + 2 * 36e5;
  assert.strictEqual(fields(Clock.wall({ now: later, offset: 480 }))[2], 5);
});

test('a phone zone behind the connection only holds the day back', () => {
  // The connection is in Kiritimati, UTC+14, the phone in Sydney.
  assert.strictEqual(fields(Clock.wall({ now: NOON_UTC, offset: 840 }))[2], 5);
});

test('with no zone from the server the phone zone is used', () => {
  assert.deepStrictEqual(fields(Clock.wall({ now: NOON_UTC, offset: null })), [2026, 11, 5, 23]);
});

test('midnight falls where the reading says', () => {
  const justBefore = Date.UTC(2026, 10, 5, 12, 59, 59);
  assert.strictEqual(fields(Clock.wall({ now: justBefore, offset: 660 }))[2], 5);
  assert.strictEqual(fields(Clock.wall({ now: justBefore + 1000, offset: 660 }))[2], 6);
});

test('before any reading the phone clock is all there is', () => {
  const before = Date.now();
  const now = Clock.now().getTime();
  assert.ok(now >= before && now <= Date.now());
});

test('the app reading wins over the phone clock', () => {
  globalThis.ladderClock = { read: () => JSON.stringify({ now: NOON_UTC, offset: 660 }) };
  assert.deepStrictEqual(fields(Clock.now()), [2026, 11, 5, 23]);
  globalThis.ladderClock = { read: () => '' };
  assert.ok(Math.abs(Clock.now() - Date.now()) < 5000);
  delete globalThis.ladderClock;
});

// A fresh copy of clock.js with a page to tap on.
function page() {
  const handlers = {};
  globalThis.addEventListener = (type, fn) => { handlers[type] = fn; };
  delete require.cache[require.resolve('../web/clock.js')];
  const C = require('../web/clock.js');
  delete globalThis.addEventListener;
  return { C, tap: () => handlers.pointerdown() };
}

test('a game in hand at midnight is held, and its result stays once finished', () => {
  const { C, tap } = page();
  assert.strictEqual(C.hold(5, true, false), false, 'nobody has touched it');
  tap();
  assert.strictEqual(C.hold(5, false, false), false, 'not started');
  assert.strictEqual(C.hold(5, true, false), true);
  assert.strictEqual(C.hold(5, true, true), true, 'finished after midnight');
});

test('a game finished before midnight lets the new day in', () => {
  const { C, tap } = page();
  tap();
  assert.strictEqual(C.hold(5, true, true), false);
  // The next night it was in hand, so that one is held.
  assert.strictEqual(C.hold(6, true, false), true);
  assert.strictEqual(C.hold(6, true, true), true);
  assert.strictEqual(C.hold(7, true, true), false);
});

test('the result says the next game is out while a held day is up', () => {
  assert.strictEqual(Clock.untilNext('word', 4, 5), 'Next word is out');
  assert.match(Clock.untilNext('word', 5, 5), /^Next word in (\d+ h( \d+ min)?|\d+ min)$/);
});

test('the countdown says a whole hour as one', () => {
  const read = h => { globalThis.ladderClock = { read: () => JSON.stringify({ now: Date.UTC(2026, 10, 9, h - 11, 0), offset: 660 }) }; };
  try {
    read(22);
    assert.strictEqual(Clock.untilNext('word', 5, 5), 'Next word in 2 h');
    read(23);
    assert.strictEqual(Clock.untilNext('word', 5, 5), 'Next word in 1 h');
    globalThis.ladderClock = { read: () => JSON.stringify({ now: Date.UTC(2026, 10, 9, 12, 30), offset: 660 }) };
    assert.strictEqual(Clock.untilNext('word', 5, 5), 'Next word in 30 min');
    globalThis.ladderClock = { read: () => JSON.stringify({ now: Date.UTC(2026, 10, 9, 9, 15), offset: 660 }) };
    assert.strictEqual(Clock.untilNext('word', 5, 5), 'Next word in 3 h 45 min');
  } finally { delete globalThis.ladderClock; }
});

// Sydney wall time on 9 Nov 2026 (UTC+11), as the app's reading.
const at = (h, m) => { globalThis.ladderClock = { read: () => JSON.stringify({ now: Date.UTC(2026, 10, 9, h - 11, m), offset: 660 }) }; };

test('a game finished after midnight with no check in between is kept', () => {
  const { C, tap } = page();
  tap();
  at(24, 0);                       // just past midnight, the page still on day 5
  C.keep(5, 6);
  assert.strictEqual(C.hold(5, true, true), true);
  delete globalThis.ladderClock;
});

test('a game finished in the last minutes before midnight is kept, earlier ones not', () => {
  let { C, tap } = page();
  tap();
  at(23, 57);
  C.keep(5, 5);
  assert.strictEqual(C.hold(5, true, true), true);
  ({ C, tap } = page());
  tap();
  at(22, 0);
  C.keep(5, 5);
  assert.strictEqual(C.hold(5, true, true), false);
  delete globalThis.ladderClock;
});

test('the widget: today\'s games in order, and the days in a row', () => {
  const now = new Date(2026, 11, 8, 9);
  const saved = {
    widgetGames: [['hunch', 'Hunch'], ['sorted', 'Sorted'], ['reach', 'Reach'], ['cluey', 'Cluey']],
    days: { '2026-12-05': 3, '2026-12-06': 10, '2026-12-07': 2 },
    hunch: { date: now.toDateString(), text: '3 of 6' },
    sorted: { date: now.toDateString(), text: 'Gave up' },
    reach: { date: now.toDateString(), started: true },
    cluey: { date: new Date(2026, 11, 7).toDateString(), text: 'Solved' },
  };
  const s = Clock.widget(k => saved[k] ?? null, now);
  assert.deepStrictEqual(s.games.map(g => g.state), ['done', 'lost', 'open', 'open']);
  assert.deepStrictEqual([s.day, s.last, s.run], ['2026-12-08', '2026-12-08', 4]);
});

test('the widget: a run waits for today, and ends after a day missed', () => {
  const games = [['hunch', 'Hunch']];
  const at = (log, d) => Clock.widget(k => (k === 'widgetGames' ? games : k === 'days' ? log : null), new Date(2026, 11, d, 9));
  assert.deepStrictEqual([at({ '2026-12-06': 1, '2026-12-07': 1 }, 8).last, at({ '2026-12-06': 1, '2026-12-07': 1 }, 8).run], ['2026-12-07', 2]);
  assert.deepStrictEqual([at({ '2026-12-05': 1 }, 8).last, at({ '2026-12-05': 1 }, 8).run], ['2026-12-05', 1]);
  assert.strictEqual(at({}, 8).run, 0);
  assert.strictEqual(Clock.widget(() => null, new Date()), null);
});

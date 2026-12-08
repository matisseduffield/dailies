// The time the games go by. Moving the phone's clock or time zone mustn't bring
// tomorrow's puzzle early, so the day comes from our server.
/* ios:cut */
// The app keeps a server reading (see TrustedClock.kt), and on the site the Worker
// writes one into each page.
/* ios:end */
// The phone's own clock is only used before any reading exists, such as a first
// open with no connection.
(function (root) {
  const zoneAt = time => -new Date(time).getTimezoneOffset();

  // A Date whose local fields show the player's wall clock, so it goes anywhere
  // `new Date()` would. The server's zone comes from the connection and can be
  // off by a little, so the phone may hold the day back but never bring it on.
  function wall({ now, offset }) {
    const zone = zoneAt(now);
    const at = new Date(now + (offset == null ? zone : Math.min(offset, zone)) * 6e4);
    return new Date(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate(),
      at.getUTCHours(), at.getUTCMinutes(), at.getUTCSeconds());
  }

  /* ios:cut */
  let site = null;   // the page's reading, and when it was taken
  const keep = reading => { site = { ...reading, mark: performance.now() }; };

  /* ios:end */
  function reading() {
    /* ios:cut */
    if (root.ladderClock) {
    /* ios:end */
      try { return JSON.parse(root.ladderClock.read()); } catch { return null; }
    /* ios:cut */
    }
    return site && { now: site.now + performance.now() - site.mark, offset: site.offset };
    /* ios:end */
  }

  function now() {
    const known = reading();
    return known ? wall(known) : new Date();
  }

  /* ios:cut */
  // A page left open on the site can sleep through midnight.
  async function refresh() {
    try {
      const res = await fetch('/now', { cache: 'no-store' });
      keep(await res.json());
      root.dispatchEvent(new Event('clock'));
    } catch {}
  }

  if (root.serverClock) {
    keep(root.serverClock);
    root.document.addEventListener('visibilitychange', () => { if (!root.document.hidden) refresh(); });
    root.addEventListener('pageshow', e => { if (e.persisted) refresh(); });
  }

  /* ios:end */
  // Someone mid-game at midnight finishes the day they're on before the new one
  // takes its place; coming back to it hours later, they get the new day.
  let touched = -Infinity;
  /* ios:cut */ if (root.addEventListener) /* ios:end */ for (const type of ['pointerdown', 'keydown']) root.addEventListener(type, () => { touched = Date.now(); }, true);
  const playing = () => Date.now() - touched < 30 * 6e4;

  // Whether a page keeps the day it shows once the clock has moved on: a game
  // in hand stays to be finished, and one finished after midnight, or in the
  // last minutes before it, keeps its result up, so it isn't swapped for an
  // empty board while it's being read or shared. A game finished earlier isn't
  // held. Either lets go after a long break, or when the player moves on (a
  // reload, Practice).
  let held = null;
  function hold(day, started, done) {
    if (!started || !playing()) return false;
    if (!done) held = day;
    return held === day;
  }
  // A game has just ended on `day` with the clock on `current`: hold() keeps it
  // if that was after midnight, even with no check of the day in between.
  function keepDay(day, current) {
    const at = now();
    if (current !== day || (at.getHours() === 23 && at.getMinutes() >= 55)) held = day;
  }

  // The result's line about the next game: a countdown to midnight, or, while
  // a held day is still on screen, that the next one is out.
  function untilNext(noun, shown, today) {
    if (shown !== today) return `Next ${noun} is out`;
    const at = now();
    const mins = Math.max(1, Math.ceil((new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1) - at) / 6e4));
    const h = Math.floor(mins / 60), m = mins % 60;
    // A whole hour is said as one: 2 h, not 2 h 0 min.
    return `Next ${noun} in ${[h && `${h} h`, (m || !h) && `${m} min`].filter(Boolean).join(' ')}`;
  }

  // The home screen widget: what it shows, worked out from what the games saved. The
  // home screen keeps the list of games (hub.widgetGames, [id, name] in its order); each
  // game's result is hub.<id>, { date, text, lost } once finished, { date, started }
  // while under way. The app keeps the last one sent and, past midnight, shows the new
  // day as not yet played with the run kept if yesterday was played.
  const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const back = (k, n) => { const [y, m, d] = k.split('-').map(Number); return key(new Date(y, m - 1, d - n)); };
  // The home screen's test for a lost game, for results saved before games said so.
  const LOST = /^(Out of |Gave up|Lost,)|out of lives$|^\d+ of \d+ sorted$/;
  // get(name) reads hub.<name>, parsed, or null.
  function widgetState(get, now) {
    const games = get('widgetGames');
    if (!Array.isArray(games) || !games.length) return null;
    const day = now.toDateString(), today = key(now);
    const played = new Set();
    const log = get('days');
    if (log && typeof log === 'object') for (const k of Object.keys(log)) if (log[k] > 0 && k <= today) played.add(k);
    const list = games.map(([id, name]) => {
      const r = get(id);
      const done = !!r && !r.started && typeof r.date === 'string';
      if (done) { const d = new Date(r.date); if (!isNaN(d) && key(d) <= today) played.add(key(d)); }
      const state = done && r.date === day ? ((typeof r.lost === 'boolean' ? r.lost : LOST.test(r.text || '')) ? 'lost' : 'done') : 'open';
      return { id: String(id), name: String(name), state };
    });
    // The last day with a game finished, and the days in a row up to it.
    let last = '', run = 0;
    for (let at = 0; at < 60 && !last; at++) if (played.has(back(today, at))) last = back(today, at);
    if (last) while (played.has(back(last, run))) run++;
    return { day: today, games: list, last, run };
  }
  const Clock = { now, wall, playing, hold, keep: keepDay, untilNext, widget: widgetState };
  root.Clock = Clock;
  if (typeof module === 'object' && module.exports) module.exports = Clock;
})(globalThis);

// The home screen widget (see Clock.widget above): sent to the app whenever a page is
// left or the home screen is drawn. The app keeps the last one sent.
(function (root) {
  /* ios:cut */
  if (!root.ladderApp) return;
  /* ios:end */
  const get = name => { try { return JSON.parse(localStorage.getItem('hub.' + name)); } catch (e) { return null; } };
  let sent = '';
  root.ladderWidget = () => {
    try {
      const state = root.Clock.widget(get, root.Clock.now());
      const text = state && JSON.stringify({ type: 'widget', ...state });
      if (!text || text === sent) return;
      sent = text;
      root.ladderApp.postMessage(text);
    } catch (e) {}
  };
  root.addEventListener('pagehide', root.ladderWidget);
  root.document.addEventListener('visibilitychange', () => { if (root.document.hidden) root.ladderWidget(); });
})(globalThis);

/* ios:cut */
// The daily reminder in the Android app: the same plan the iPhone app's own script makes.
// One for each of the next two weeks at the time picked in Settings, and none today once a
// game has been opened; the app sets them as alarms. The website has none.
(function (root) {
  if (!root.ladderApp || root.ladderRemind || !root.addEventListener) return;
  root.ladderRemind = () => {
    const items = [];
    try {
      if (localStorage.getItem('hub.remind') === 'true') {
        let hour = 18, minute = 0;
        try {
          const t = /^(\d\d):(\d\d)$/.exec(JSON.parse(localStorage.getItem('hub.remindAt')) || '');
          if (t) { hour = Math.min(23, +t[1]); minute = Math.min(59, +t[2]); }
        } catch {}
        const day = (root.Clock ? root.Clock.now() : new Date()).toDateString();
        let played = false;
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (!key.startsWith('hub.')) continue;
          try {
            const saved = JSON.parse(localStorage.getItem(key));
            if (saved && saved.date === day) played = true;
          } catch {}
        }
        for (let d = 0; d < 14; d++) {
          if (!d && played) continue;
          const at = new Date();
          at.setDate(at.getDate() + d);
          at.setHours(hour, minute, 0, 0);
          if (at.getTime() > Date.now()) items.push({ id: 'day-' + d, at: at.getTime(), title: 'Dailies', body: "Today's puzzles are waiting." });
        }
      }
      root.ladderApp.postMessage(JSON.stringify({ type: 'notify', items }));
    } catch {}
  };
  root.addEventListener('pagehide', root.ladderRemind);
  root.document.addEventListener('visibilitychange', () => { if (root.document.hidden) root.ladderRemind(); });
})(globalThis);
/* ios:end */

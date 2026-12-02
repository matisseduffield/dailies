// Groups: friends who play the same puzzles and see how each other went.
// Everything that talks to the server is in this file (docs/groups-api.md has
// the API). There are no accounts: a phone keeps, for each group it is in, a
// random member id and secret, and nothing else about anyone.
//
// What is shared: the name someone chose, and for each day and game they have
// finished, a few numbers the game's own line is rebuilt from (Hunch: the
// tries; Sorted: the mistakes) and its grade. Never answers, guesses, times or
// anything typed.
//
// Scoring, in one sentence: a point for each puzzle solved, two for a clean
// solve, nothing for a loss or a puzzle not played. A day is out of 20.
(function (root) {
  // The games in the home screen's order.
  const GAMES = ['slugle', 'hunch', 'sorted', 'reach', 'cluey', 'mend', 'dated', 'overland', 'splice', 'shunt'];
  const MAX_GROUPS = 3;
  const MAX_MEMBERS = 20;
  const NAME_MAX = 24;
  const GROUP_MAX = 40;
  // Join codes: four letters, no vowels, so they never spell anything.
  const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
  const HOME = 'https://dailies.teloone.au';
  /* ios:cut */
  // A page with a server of its own (the site, or the test server on this computer) asks
  // that server. The Android app's pages have none, so they ask the site's.
  const loc = root.location || {};
  const own = /^https?:$/.test(loc.protocol || '') && loc.hostname !== 'appassets.androidplatform.net';
  /* ios:end */
  const API = /* ios:cut */ own ? '/api' : /* ios:end */ HOME + '/api';

  // ---- each game's result ----
  // A game's score: whole numbers in the ranges below, every one of them, nothing else.
  // w is 1 if solved. From them: whether it was clean, its line in the game's own
  // words (as the home screen shows it), and an order for who did best (lower first).
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const WON = [0, 1];
  const SPEC = {
    slugle: {
      fields: { w: [1, 1], s: [1, 99], p: [1, 20], h: [0, 99] },
      clean: r => !r.h && r.s <= r.p,
      line: r => `Solved in ${r.s}, par ${r.p}${r.h ? `, ${plural(r.h, 'hint')}` : ''}`,
      order: r => r.s - r.p + r.h,
    },
    hunch: {
      fields: { w: WON, n: [1, 6] },
      clean: r => r.n <= 3,
      line: r => (r.w ? `Got it in ${r.n}` : 'Out of tries'),
      order: r => r.n,
    },
    sorted: {
      fields: { w: WON, m: [0, 4], s: [0, 4], t: [4, 4] },
      clean: r => !r.m,
      line: r => (r.w ? (r.m ? plural(r.m, 'mistake') : 'No mistakes') : `${r.s} of ${r.t} sorted`),
      order: r => r.m,
    },
    reach: {
      fields: { w: WON, n: [0, 5], p: [1, 5] },
      clean: r => r.n <= r.p,
      line: r => (r.w ? `Solved in ${r.n}, par ${r.p}` : 'Gave up'),
      order: r => r.n - r.p,
    },
    // Cluey's own line starts with the time it took, which isn't shared: the helps are its line.
    cluey: {
      fields: { w: WON, h: [0, 99] },
      clean: r => !r.h,
      line: r => (r.w ? (r.h ? plural(r.h, 'help') : 'No help') : 'Gave up'),
      order: r => r.h,
    },
    mend: {
      fields: { w: WON, l: [0, 20], a: [1, 40], e: [0, 20], u: WON },
      clean: r => r.l >= r.e,
      line: r => (r.w ? `${r.l} of ${r.a} swaps left` : r.u ? 'Gave up' : 'Out of swaps'),
      order: r => -r.l,
    },
    dated: {
      fields: { w: WON, n: [0, 20], t: [1, 20], l: [0, 3] },
      clean: r => r.l >= 3,
      line: r => `${r.n} of ${r.t}, ${r.w ? (r.l === 1 ? '1 life left' : `${r.l} lives left`) : 'out of lives'}`,
      order: r => -r.l,
    },
    overland: {
      fields: { w: WON, n: [1, 40], b: [1, 20] },
      clean: r => r.n <= r.b,
      line: r => (r.w ? `${plural(r.n, 'guess', 'guesses')}, best ${r.b}` : `Lost, best ${r.b}`),
      order: r => r.n - r.b,
    },
    splice: {
      fields: { w: WON, c: [0, 20], u: WON },
      clean: r => r.c <= 1,
      line: r => (r.w ? `Solved with ${plural(r.c, 'check')}` : r.u ? 'Gave up' : 'Out of checks'),
      order: r => r.c,
    },
    shunt: {
      fields: { w: WON, n: [0, 999], p: [1, 99], u: WON },
      clean: r => r.n <= r.p,
      line: r => (r.w ? `${plural(r.n, 'move')}, par ${r.p}` : r.u ? 'Gave up' : 'Out of moves'),
      order: r => r.n - r.p,
    },
  };
  const gradeFrom = (game, r) => (!r.w ? 0 : SPEC[game].clean(r) ? 2 : 1);

  // A game's result as it may be shared: { g } alone (a result saved before games kept a
  // score), or { g, ...score } where the score is whole and in range and g agrees with it.
  // Anything else is null. The server checks with this same rule.
  function check(game, r) {
    const spec = SPEC[game];
    if (!spec || !r || typeof r !== 'object' || Array.isArray(r) || ![0, 1, 2].includes(r.g)) return null;
    const keys = Object.keys(r).filter(k => k !== 'g');
    if (!keys.length) return { g: r.g };
    const names = Object.keys(spec.fields);
    if (keys.length !== names.length || !names.every(k => Number.isInteger(r[k]) && r[k] >= spec.fields[k][0] && r[k] <= spec.fields[k][1])) return null;
    const out = { g: r.g };
    for (const k of names) out[k] = r[k];
    return gradeFrom(game, out) === r.g ? out : null;
  }
  const full = r => !!r && Object.keys(r).length > 1;
  // Its line in the game's own words, or plain words for a result with no score.
  const lineOf = (game, r) => (!r ? 'Not played' : full(r) ? SPEC[game].line(r) : r.g ? 'Solved' : 'Lost');

  // From what a game saved for the home screen: its result to share, or null if not
  // finished. One saved before games gave a grade counts as solved if it wasn't lost.
  function resultOf(game, saved, lost) {
    if (!saved || saved.started) return null;
    const scored = saved.score && check(game, { ...saved.score, g: gradeFrom(game, saved.score) });
    if (scored) return scored;
    return { g: lost ? 0 : saved.grade === 0 || saved.grade === 1 || saved.grade === 2 ? saved.grade : 1 };
  }
  // Date.toDateString() ('Thu Dec 03 2026') as a key ('2026-12-03'), or null.
  const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
  function keyOf(date) {
    const m = /^\w{3} (\w{3}) (\d\d) (\d{4})$/.exec(String(date || ''));
    const month = m ? MONTHS.indexOf(m[1]) / 3 : -1;
    if (!Number.isInteger(month) || month < 0) return null;
    return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2]}`;
  }
  // The saved results, in GAMES order, by day: { '2026-12-03': { hunch: { g, w, n } } }.
  // lostOf says whether a result was lost (the home screen's own reading of it).
  function dayResults(saved, lostOf) {
    const out = {};
    saved.forEach((s, i) => {
      const r = resultOf(GAMES[i], s, s && lostOf(s)), key = r && keyOf(s.date);
      if (key) (out[key] ||= {})[GAMES[i]] = r;
    });
    return out;
  }
  // A day's results, kept to the games and shapes there are.
  function tidyDay(day) {
    const out = {};
    if (day && typeof day === 'object') for (const game of GAMES) { const r = check(game, day[game]); if (r) out[game] = r; }
    return out;
  }
  // Two readings of one day: what was recorded first stands, gaps are filled.
  const merge = (a, b) => ({ ...tidyDay(b), ...tidyDay(a) });
  const points = day => Object.values(tidyDay(day)).reduce((n, r) => n + r.g, 0);
  const played = day => Object.keys(tidyDay(day)).length;

  // Places: most points first; people level share a place, and the next place
  // after them skips (1, 1, 3). Level people are listed by name.
  function rank(rows) {
    const sorted = [...rows].sort((a, b) => b.points - a.points || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
    let place = 0;
    return sorted.map((r, i) => {
      if (i === 0 || r.points !== sorted[i - 1].points) place = i + 1;
      return { ...r, place, tied: sorted.some((o, j) => j !== i && o.points === r.points) };
    });
  }

  // Days as keys, in the phone's own calendar. A week is Monday to Sunday.
  const keyFor = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const shift = (key, n) => { const [y, m, d] = key.split('-').map(Number); return keyFor(new Date(y, m - 1, d + n)); };
  const monday = key => { const [y, m, d] = key.split('-').map(Number); return shift(key, -((new Date(y, m - 1, d).getDay() + 6) % 7)); };
  const weekKeys = key => Array.from({ length: 7 }, (_, i) => shift(monday(key), i));

  const members = board => (board && board.members) || [];
  const dayOf = (board, key, id) => tidyDay(((board && board.days) || {})[key] && board.days[key][id]);
  // A group's day, ranked: [{ id, name, results, points, played, place, tied, me }].
  const dayBoard = (board, meId, key) => rank(members(board).map(m => {
    const results = dayOf(board, key, m.id);
    return { id: m.id, name: m.name, results, points: points(results), played: played(results), me: m.id === meId };
  }));
  // The week to date, ranked, with how many days each played.
  const weekBoard = (board, meId, key) => rank(members(board).map(m => {
    const days = weekKeys(key).filter(k => k <= key).map(k => dayOf(board, k, m.id));
    return { id: m.id, name: m.name, points: days.reduce((n, d) => n + points(d), 0), days: days.filter(d => played(d)).length, me: m.id === meId };
  }));
  // One game today: who played it, best first (a better grade, then the game's own
  // order), people level sharing a place; then those who haven't, by name.
  function gameBoard(board, meId, key, game) {
    const rows = members(board).map(m => ({ id: m.id, name: m.name, me: m.id === meId, result: dayOf(board, key, m.id)[game] || null }));
    const rate = r => (full(r) ? SPEC[game].order(r) : 0);
    const done = rows.filter(r => r.result).sort((a, b) => b.result.g - a.result.g || rate(a.result) - rate(b.result) || a.name.localeCompare(b.name));
    let place = 0;
    done.forEach((r, i) => {
      const p = done[i - 1];
      if (!p || p.result.g !== r.result.g || rate(p.result) !== rate(r.result)) place = i + 1;
      r.place = place;
    });
    return [...done, ...rows.filter(r => !r.result).sort((a, b) => a.name.localeCompare(b.name)).map(r => ({ ...r, place: 0 }))];
  }
  const names = list => (list.length === 1 ? list[0] : list.length === 2 ? `${list[0]} and ${list[1]}` : `${list.length} people`);
  // Who is ahead on a game, in a few words.
  function gameLead(rows) {
    const top = rows.filter(r => r.place === 1);
    if (!top.length) return 'Not played yet';
    if (rows.filter(r => r.result).length === 1) return `Only ${top[0].me ? 'you' : top[0].name}`;
    const who = names(top.map(r => (r.me ? 'you' : r.name)));
    return `${who[0].toUpperCase()}${who.slice(1)} ${top.length === 1 && !top[0].me ? 'is' : 'are'} ahead`;
  }

  const ordinal = n => {
    const t = n % 100, u = n % 10;
    return n + (t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th');
  };
  // Where you stand today, for your group's row in Groups.
  function todayLine(rows) {
    const me = rows.find(r => r.me);
    if (me && me.played) return `${me.tied ? 'Joint ' : ''}${ordinal(me.place)} of ${rows.length} today`;
    return rows.some(r => r.played) ? 'Not played yet today' : 'No one has played today';
  }
  const playedLine = n => `${n} of ${GAMES.length} played`;
  const daysLine = n => (n === 1 ? '1 day played' : `${n} days played`);

  // ---- what people type ----
  // One line, no control characters, at most `max` characters.
  const cleanName = (s, max = NAME_MAX) => [...String(s == null ? '' : s).replace(/[\x00-\x1F\x7F\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();
  // A code as it's being typed: capitals from the code's letters, four at most.
  const cleanCode = s => String(s || '').toUpperCase().split('').filter(c => LETTERS.includes(c)).join('').slice(0, 4);
  const goodCode = s => typeof s === 'string' && s.length === 4 && cleanCode(s) === s;
  // A code from a link: /g/CODE, or ?join=CODE once the link has brought someone here.
  function codeIn(path, search) {
    const m = /^\/g\/([A-Za-z]{4})\/?$/.exec(path || '') || /[?&]join=([A-Za-z]{4})(?:&|$)/.exec(search || '');
    const code = m ? m[1].toUpperCase() : '';
    return goodCode(code) ? code : '';
  }
  const inviteLink = code => `${HOME}/g/${code}`;

  // ---- what to send ----
  // The days a group still needs from this phone: the games it hasn't been sent, from
  // the day the phone joined on. { day: { game: result } }. group.sent is { day: [game, ...] }.
  function toSend(group, byDay) {
    const out = {};
    for (const [day, results] of Object.entries(byDay)) {
      if (group.since && day < group.since) continue;
      const sent = (group.sent && group.sent[day]) || [];
      const fresh = Object.entries(tidyDay(results)).filter(([game]) => !sent.includes(game));
      if (fresh.length) out[day] = Object.fromEntries(fresh);
    }
    return out;
  }
  // What's been sent is only kept for the last fortnight.
  function keepSent(sent, key) {
    const oldest = shift(key, -14), out = {};
    for (const [day, games] of Object.entries(sent || {})) if (day >= oldest && Array.isArray(games)) out[day] = games.filter(g => GAMES.includes(g));
    return out;
  }

  // ---- kept on the phone ----
  // groups.list: [{ id, name, me: { id, secret }, since, code, until, board, sent }]
  // board is the last one seen: { week, members, days, version, at }.
  const store = {
    get(k, fallback) { try { const v = JSON.parse(root.localStorage.getItem(k)); return v == null ? fallback : v; } catch { return fallback; } },
    set(k, v) { try { root.localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  };
  const tidyGroup = g => g && typeof g.id === 'string' && g.me && typeof g.me.id === 'string' && typeof g.me.secret === 'string';
  const list = () => store.get('groups.list', []).filter(tidyGroup).slice(0, MAX_GROUPS);
  const keep = groups => store.set('groups.list', groups.slice(0, MAX_GROUPS));
  const find = id => list().find(g => g.id === id) || null;
  function put(group) {
    const all = list(), i = all.findIndex(g => g.id === group.id);
    if (i >= 0) all[i] = group; else all.push(group);
    keep(all);
    return group;
  }
  const forget = id => keep(list().filter(g => g.id !== id));

  // ---- the server ----
  // Each answer is { ok, status, data } or { ok: false, why }: why is net (no
  // connection), none (no such code), many (too many tries), full, gone (the group,
  // or you in it, no longer there) or bad (refused as it was sent).
  const WAIT = 8000;
  async function call(method, path, body, group) {
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (group) headers.Authorization = `Bearer ${group.me.id}.${group.me.secret}`;
    if (group && group.board && group.board.version && method === 'GET') headers['If-None-Match'] = `"${group.board.version}"`;
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), WAIT);
    let res;
    try {
      res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: stop.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    } catch { return { ok: false, why: 'net' }; } finally { clearTimeout(timer); }
    if (res.status === 304) return { ok: true, status: 304, data: null };
    let data = null;
    try { data = await res.json(); } catch {}
    if (res.ok) return { ok: true, status: res.status, data };
    const why = res.status === 429 ? 'many' : res.status === 409 ? 'full' : res.status === 404 && !group ? 'none' : res.status === 404 || res.status === 403 || res.status === 401 ? 'gone' : res.status >= 500 ? 'net' : 'bad';
    return { ok: false, why, status: res.status };
  }

  const today = () => keyFor(root.Clock ? root.Clock.now() : new Date());
  const asGroup = (d, since) => ({ id: d.id, name: d.name, me: d.me, since, code: d.code || '', until: d.until || 0, board: null, sent: {} });

  // Start a group: your name, then the group's.
  async function start(me, name) {
    const r = await call('POST', '/groups', { name: cleanName(name, GROUP_MAX), me: cleanName(me) });
    if (!r.ok) return r;
    store.set('groups.name', cleanName(me));
    return { ok: true, group: put(asGroup(r.data, today())) };
  }
  // The group a code leads to: { id, name, members, full }.
  const look = code => call('GET', `/codes/${encodeURIComponent(code)}`);
  async function join(code, me) {
    const r = await call('POST', `/codes/${encodeURIComponent(code)}/join`, { me: cleanName(me) });
    if (!r.ok) return r;
    store.set('groups.name', cleanName(me));
    const had = find(r.data.id);
    return { ok: true, group: put(had ? { ...had, me: r.data.me, name: r.data.name } : asGroup(r.data, today())) };
  }
  // The group's code, given another week.
  async function code(group) {
    const r = await call('POST', `/groups/${group.id}/code`, null, group);
    if (!r.ok) return r;
    const g = find(group.id);
    if (g) put({ ...g, code: r.data.code, until: r.data.until });
    return { ok: true, code: r.data.code, until: r.data.until };
  }
  async function rename(group, name) {
    const r = await call('PATCH', `/groups/${group.id}`, { name: cleanName(name, GROUP_MAX) }, group);
    if (r.ok) { const g = find(group.id); if (g) put({ ...g, name: r.data.name, board: null }); }
    return r;
  }
  async function renameMe(group, name) {
    const r = await call('PATCH', `/groups/${group.id}/me`, { name: cleanName(name) }, group);
    if (r.ok) { store.set('groups.name', cleanName(name)); const g = find(group.id); if (g) put({ ...g, board: null }); }
    return r;
  }
  async function leave(group) {
    const r = await call('DELETE', `/groups/${group.id}/me`, null, group);
    if (r.ok || r.why === 'gone') { forget(group.id); return { ok: true }; }
    return r;
  }
  const report = group => call('POST', `/groups/${group.id}/report`, {}, group);

  // Sends each group what this phone has finished that it hasn't been sent, and draws
  // nothing. byDay is dayResults() of the saved results.
  let sending = null;
  function send(byDay, key = today()) {
    if (sending) return sending;
    sending = (async () => {
      for (const g of list()) {
        let group = g;
        for (const [day, results] of Object.entries(toSend(group, byDay))) {
          const r = await call('PUT', `/groups/${group.id}/days/${day}`, { results }, group);
          // Refused as sent (a day out of range, say): counted as sent, so it can't jam the rest.
          if (r.ok || r.why === 'bad') {
            const games = [...new Set([...((group.sent || {})[day] || []), ...Object.keys(results)])];
            group = put({ ...find(group.id), sent: keepSent({ ...group.sent, [day]: games }, key) });
          }
          if (r.why === 'gone') { forget(group.id); break; }
        }
      }
    })().finally(() => { sending = null; });
    return sending;
  }
  // Reads a group's week and keeps it. Resolves to 'ok', 'net' or 'gone'.
  async function read(id, key = today()) {
    const group = find(id);
    if (!group) return 'gone';
    const week = monday(key), fresh = group.board && group.board.week === week ? group : { ...group, board: null };
    const r = await call('GET', `/groups/${group.id}?week=${week}`, null, fresh);
    if (r.ok && r.data) put({ ...find(group.id), name: r.data.name, board: { week, members: r.data.members, days: r.data.days, version: r.data.version, at: Date.now() } });
    if (!r.ok && r.why === 'gone') { forget(group.id); return 'gone'; }
    return r.ok ? 'ok' : 'net';
  }

  const Groups = {
    GAMES, SPEC, MAX_GROUPS, MAX_MEMBERS, NAME_MAX, GROUP_MAX, LETTERS,
    gradeFrom, check, lineOf, resultOf, keyOf, dayResults, tidyDay, merge, points, played, rank,
    keyFor, shift, monday, weekKeys, dayBoard, weekBoard, gameBoard, gameLead,
    ordinal, todayLine, playedLine, daysLine, cleanName, cleanCode, goodCode, codeIn, inviteLink, toSend, keepSent,
    list, find, put, forget, myName: () => store.get('groups.name', ''),
    start, look, join, code, rename, renameMe, leave, report, send, read,
  };
  if (typeof module === 'object' && module.exports) module.exports = Groups;
  else root.Groups = Groups;
})(this);

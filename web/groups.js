// Groups: friends who play the same puzzles and see how each other went.
// Everything that talks to the server is in this file (docs/groups-api.md has
// the API). There are no accounts: a phone keeps, for each group it is in, a
// random member id and secret, and nothing else about anyone.
//
// What is shared: the name someone chose, and for each day and game one of
// not played, lost, solved or clean. Never answers, guesses or times.
//
// Scoring, in one sentence: a point for each puzzle solved, two for a clean
// solve, nothing for a loss or a puzzle not played. A day is out of 20.
(function (root) {
  // The games in the home screen's order: a day's grades are one character each, in this order.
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
  const NONE = '-'.repeat(GAMES.length);

  // ---- scoring ----
  // A game's result for a day, from what it saved for the home screen: null if not
  // finished, else 0 lost, 1 solved, 2 clean. One saved before games gave a grade
  // counts as solved if it wasn't lost.
  function gradeOf(result, lost) {
    if (!result || result.started) return null;
    if (lost) return 0;
    return result.grade === 0 || result.grade === 1 || result.grade === 2 ? result.grade : 1;
  }
  // Date.toDateString() ('Thu Dec 03 2026') as a key ('2026-12-03'), or null.
  const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';
  function keyOf(date) {
    const m = /^\w{3} (\w{3}) (\d\d) (\d{4})$/.exec(String(date || ''));
    const month = m ? MONTHS.indexOf(m[1]) / 3 : -1;
    if (!Number.isInteger(month) || month < 0) return null;
    return `${m[3]}-${String(month + 1).padStart(2, '0')}-${m[2]}`;
  }
  // The saved results, in GAMES order, as each day's grades: { '2026-12-03': '21-0------' }.
  // lostOf says whether a result was lost (the home screen's own reading of it).
  function dayGrades(results, lostOf) {
    const out = {};
    results.forEach((r, i) => {
      const g = gradeOf(r, r && lostOf(r));
      const key = g == null ? null : keyOf(r.date);
      if (!key) return;
      const was = out[key] || NONE;
      out[key] = was.slice(0, i) + g + was.slice(i + 1);
    });
    return out;
  }
  const valid = s => typeof s === 'string' && s.length === GAMES.length && /^[-012]+$/.test(s);
  // Two readings of one day: what was recorded first stands, gaps are filled.
  function merge(a, b) {
    const x = valid(a) ? a : NONE, y = valid(b) ? b : NONE;
    return [...x].map((c, i) => (c === '-' ? y[i] : c)).join('');
  }
  const points = s => (valid(s) ? [...s].reduce((n, c) => n + (c === '1' ? 1 : c === '2' ? 2 : 0), 0) : 0);
  const played = s => (valid(s) ? [...s].filter(c => c !== '-').length : 0);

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

  // A group's board for a day, ranked: [{ id, name, grades, points, place, tied, me }].
  function dayBoard(board, meId, key) {
    const day = (board && board.days && board.days[key]) || {};
    return rank(((board && board.members) || []).map(m => {
      const grades = valid(day[m.id]) ? day[m.id] : NONE;
      return { id: m.id, name: m.name, grades, points: points(grades), played: played(grades), me: m.id === meId };
    }));
  }
  // The week to date, ranked: each row has its seven days' points (null for a day still to come).
  function weekBoard(board, meId, key) {
    const keys = weekKeys(key);
    return rank(((board && board.members) || []).map(m => {
      const days = keys.map(k => (k > key ? null : points(((board.days || {})[k] || {})[m.id])));
      return { id: m.id, name: m.name, days, points: days.reduce((n, p) => n + (p || 0), 0), me: m.id === meId };
    }));
  }

  const ordinal = n => {
    const t = n % 100, u = n % 10;
    return n + (t >= 11 && t <= 13 ? 'th' : u === 1 ? 'st' : u === 2 ? 'nd' : u === 3 ? 'rd' : 'th');
  };
  const names = list => (list.length === 1 ? list[0] : list.length === 2 ? `${list[0]} and ${list[1]}` : `${list.length} people`);
  // Where you stand today, in a few words, for the home screen's one-line strip.
  // short: without "Joint", for the strip's one line (the group's page shows the tie).
  function standing(rows, short) {
    const me = rows.find(r => r.me);
    const lead = rows.filter(r => r.place === 1);
    if (!rows.some(r => r.played)) return 'No one has played yet';
    if (!me || !me.played) return `${names(lead.map(r => r.name))} ${lead.length === 1 ? 'leads' : 'lead'} on ${lead[0].points}`;
    const where = `${me.tied && !short ? 'Joint ' : ''}${ordinal(me.place)} of ${rows.length}`;
    if (me.place === 1) return `${where} on ${me.points}`;
    return `${where} · ${names(lead.map(r => r.name))} ${lead.length === 1 ? 'leads' : 'lead'} on ${lead[0].points}`;
  }
  // The few rows the small board shows: the top three, you always among them.
  function topThree(rows) {
    const top = rows.slice(0, 3);
    const me = rows.find(r => r.me);
    return !me || top.includes(me) ? top : [...rows.slice(0, 2), me];
  }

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
  // The days a group still needs from this phone: grades it hasn't been sent, from
  // the day the phone joined on. { day: grades }.
  function toSend(group, byDay) {
    const out = {};
    for (const [day, grades] of Object.entries(byDay)) {
      if (!valid(grades) || (group.since && day < group.since)) continue;
      const sent = group.sent && group.sent[day];
      if (merge(sent, grades) !== (valid(sent) ? sent : NONE)) out[day] = grades;
    }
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
  // The group a code leads to: { name, members, full }.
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

  // Sends what this phone has that its groups haven't been sent, then reads each
  // group's week. byDay is dayGrades() of the saved results. Resolves to
  // { [groupId]: 'ok' | 'net' | 'gone' }, and keeps what it read.
  let running = null;
  function sync(byDay, key = today()) {
    if (running) return running;
    running = (async () => {
      const out = {};
      for (const g of list()) {
        let group = g;
        for (const [day, grades] of Object.entries(toSend(group, byDay))) {
          const r = await call('PUT', `/groups/${group.id}/days/${day}`, { grades }, group);
          if (r.ok) group = put({ ...group, sent: keepSent({ ...group.sent, [day]: r.data.grades }, key) });
          else if (r.why === 'bad') group = put({ ...group, sent: keepSent({ ...group.sent, [day]: merge(group.sent && group.sent[day], grades) }, key) });
        }
        const week = monday(key), fresh = group.board && group.board.week === week ? group : { ...group, board: null };
        const r = await call('GET', `/groups/${group.id}?week=${week}`, null, fresh);
        if (r.ok && r.data) put({ ...find(group.id), name: r.data.name, board: { week, members: r.data.members, days: r.data.days, version: r.data.version, at: Date.now() } });
        if (!r.ok && r.why === 'gone') forget(group.id);
        out[group.id] = r.ok ? 'ok' : r.why === 'gone' ? 'gone' : 'net';
      }
      return out;
    })().finally(() => { running = null; });
    return running;
  }
  // What's been sent is only kept for the last fortnight.
  function keepSent(sent, key) {
    const oldest = shift(key, -14), out = {};
    for (const [day, grades] of Object.entries(sent || {})) if (day >= oldest && valid(grades)) out[day] = grades;
    return out;
  }

  const Groups = {
    GAMES, MAX_GROUPS, MAX_MEMBERS, NAME_MAX, GROUP_MAX, LETTERS, NONE,
    gradeOf, keyOf, dayGrades, merge, points, played, rank, keyFor, shift, monday, weekKeys, dayBoard, weekBoard,
    ordinal, standing, topThree, cleanName, cleanCode, goodCode, codeIn, inviteLink, toSend, keepSent,
    list, find, put, forget, myName: () => store.get('groups.name', ''),
    start, look, join, code, rename, renameMe, leave, report, sync,
  };
  if (typeof module === 'object' && module.exports) module.exports = Groups;
  else root.Groups = Groups;
})(this);

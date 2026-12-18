// Groups: friends who play the same puzzles and see how each other went.
// Everything that talks to the server is in this file (docs/groups-api.md has
// the API). There are no accounts: a phone keeps, for each group it is in, a
// random member id and secret, and nothing else about anyone.
//
// What is shared: the name someone chose, and for each day and game they have
// finished, a few numbers the game's own line is rebuilt from (Hunch: the
// tries; Sorted: the mistakes), its grade, and a short string a picture of the
// play is drawn from. Never answers, words or anything typed; Cluey's time is the
// one time shared.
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
  // words (as the home screen shows it).
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const count = (s, c) => s.split(c).length - 1;
  const clock = sec => { const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = String(sec % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`; };
  // A picture's string is at most this long, whatever the game.
  const PIC_MAX = 81;
  const WON = [0, 1];
  const SPEC = {
    slugle: {
      fields: { w: [1, 1], s: [1, 99], p: [1, 20], h: [0, 99] },
      clean: r => !r.h && r.s <= r.p,
      rule: 'At par or under, with no hints',
      line: r => `Solved in ${r.s}, par ${r.p}${r.h ? `, ${plural(r.h, 'hint')}` : ''}`,
      // A letter a step: s, or h for a step a hint gave.
      pic: (v, r) => /^[sh]+$/.test(v) && v.length === r.s && count(v, 'h') <= r.h,
    },
    hunch: {
      fields: { w: WON, n: [1, 6] },
      clean: r => r.n <= 3,
      rule: 'Three tries or fewer',
      line: r => (r.w ? `Got it in ${r.n}` : 'Out of tries'),
      // Five marks a try: 2 right place, 1 in the word, 0 not in it.
      pic: (v, r) => /^[012]+$/.test(v) && v.length === r.n * 5 && v.match(/.{5}/g).every((row, i, all) => (row === '22222') === (r.w === 1 && i === all.length - 1)),
    },
    sorted: {
      fields: { w: WON, m: [0, 4], s: [0, 4], t: [4, 4] },
      clean: r => !r.m,
      rule: 'No mistakes',
      line: r => (r.w ? (r.m ? plural(r.m, 'mistake') : 'No mistakes') : `${r.s} of ${r.t} sorted`),
      // A letter a try: the group's level 0 to 3 when it was right, x when it wasn't.
      pic: (v, r) => /^[0-3x]+$/.test(v) && v.length === r.s + r.m && count(v, 'x') === r.m && new Set(v.replace(/x/g, '')).size === r.s,
    },
    reach: {
      fields: { w: WON, n: [0, 5], p: [1, 5] },
      clean: r => r.n <= r.p,
      rule: 'At par or under',
      line: r => (r.w ? `Solved in ${r.n}, par ${r.p}` : 'Gave up'),
      // The sign of each move: + - x /. No numbers.
      pic: (v, r) => /^[-+x/]*$/.test(v) && v.length === r.n,
    },
    // Its time is shared: it's the game's own result. t is in seconds. A clean solve is
    // the time alone: Clean beside the game's name says the rest.
    cluey: {
      fields: { w: WON, h: [0, 99], t: [0, 359999] },
      clean: r => !r.h,
      rule: 'No check, reveal or wrong finish',
      line: r => (r.w ? (r.h ? `${clock(r.t)}, ${plural(r.h, 'help')}` : clock(r.t)) : 'Gave up'),
      // The grid's shape, a letter a square: # block, . filled unaided, c found by a check, r revealed.
      pic: (v, r) => /^[#.cr]+$/.test(v) && [3, 4, 5, 6, 7, 8, 9].includes(Math.sqrt(v.length)) && (r.h > 0 || !/[cr]/.test(v)),
    },
    mend: {
      fields: { w: WON, l: [0, 20], a: [1, 40], e: [0, 20], u: WON },
      clean: r => r.l >= r.e,
      rule: 'In the fewest swaps there are',
      line: r => (r.w ? `${r.l} of ${r.a} swaps left` : r.u ? 'Gave up' : 'Out of swaps'),
      // A digit a swap made: how many letters it put right, 0 to 2.
      pic: (v, r) => /^[012]*$/.test(v) && v.length <= r.a && (!r.w || v.length === r.a - r.l),
    },
    dated: {
      fields: { w: WON, n: [0, 20], t: [1, 20], l: [0, 3] },
      clean: r => r.l >= 3,
      rule: 'No life lost',
      line: r => `${r.n} of ${r.t}, ${r.w ? (r.l === 1 ? '1 life left' : `${r.l} lives left`) : 'out of lives'}`,
      // A digit a card, in the order dealt: 1 placed right, 0 wrong (a life).
      pic: (v, r) => /^[01]+$/.test(v) && count(v, '1') === r.n && count(v, '0') === 3 - r.l,
    },
    overland: {
      fields: { w: WON, n: [1, 40], b: [1, 20] },
      clean: r => r.n <= r.b,
      rule: 'By a shortest route',
      line: r => (r.w ? `${plural(r.n, 'guess', 'guesses')}, best ${r.b}` : `Lost, best ${r.b}`),
      // A digit a guess: 2 on a shortest route, 1 joined up but off it, 0 never joined.
      pic: (v, r) => /^[012]+$/.test(v) && v.length === r.n,
    },
    splice: {
      fields: { w: WON, c: [0, 20], u: WON },
      clean: r => r.c <= 1,
      rule: 'Right at the first check',
      line: r => (r.w ? `Solved with ${plural(r.c, 'check')}` : r.u ? 'Gave up' : 'Out of checks'),
      // A run of links a check, 1 right and 0 not, checks split by |.
      pic: (v, r) => { const rows = v.split('|'); return rows.length === r.c && rows.every(x => /^[01]{2,12}$/.test(x) && x.length === rows[0].length) && (!r.w || /^1+$/.test(rows[rows.length - 1])); },
    },
    shunt: {
      fields: { w: WON, n: [0, 999], p: [1, 99], u: WON },
      clean: r => r.n <= r.p,
      rule: 'At par or under',
      line: r => (r.w ? `${plural(r.n, 'move')}, par ${r.p}` : r.u ? 'Gave up' : 'Out of moves'),
      // Nothing to draw but the moves against par: h if it was played in Hard mode.
      pic: v => /^h?$/.test(v),
    },
  };
  const gradeFrom = (game, r) => (!r.w ? 0 : SPEC[game].clean(r) ? 2 : 1);

  // A game's result as it may be shared: { g } alone (a result saved before games kept a
  // score), or { g, ...score } where the score is whole and in range and g agrees with it,
  // and v, if there, is the game's picture string, short and agreeing with the score.
  // Anything else is null. The server checks with this same rule.
  function check(game, r) {
    const spec = SPEC[game];
    if (!spec || !r || typeof r !== 'object' || Array.isArray(r) || ![0, 1, 2].includes(r.g)) return null;
    const keys = Object.keys(r).filter(k => k !== 'g' && k !== 'v');
    if (!keys.length) return 'v' in r ? null : { g: r.g };
    const names = Object.keys(spec.fields);
    if (keys.length !== names.length || !names.every(k => Number.isInteger(r[k]) && r[k] >= spec.fields[k][0] && r[k] <= spec.fields[k][1])) return null;
    const out = { g: r.g };
    for (const k of names) out[k] = r[k];
    if (gradeFrom(game, out) !== r.g) return null;
    if (!('v' in r)) return out;
    if (typeof r.v !== 'string' || r.v.length > PIC_MAX || !spec.pic(r.v, out)) return null;
    return { ...out, v: r.v };
  }
  // A picture said in words, for a screen reader: what it shows, nothing the puzzle hides.
  const OP_WORDS = { '+': 'plus', '-': 'minus', x: 'times', '/': 'divide' };
  function describe(game, r) {
    if (!r || typeof r.v !== 'string') return '';
    const v = r.v, n = c => count(v, c);
    switch (game) {
      case 'slugle': return `${plural(r.s, 'step')}, par ${r.p}${n('h') ? `, ${n('h')} helped by a hint` : ''}`;
      case 'hunch': return `${plural(r.n, 'try', 'tries')}, ${r.w ? 'the last all right' : 'none all right'}`;
      case 'sorted': return `${plural(v.length, 'try', 'tries')}: ${r.m ? `${plural(r.m, 'wrong one')}, ` : ''}${plural(r.s, 'group')} found`;
      case 'reach': return v ? `${plural(v.length, 'move')}: ${[...v].map(c => OP_WORDS[c]).join(', ')}` : '';
      case 'cluey': { const k = Math.sqrt(v.length), help = [n('c') && `${plural(n('c'), 'square')} found by a check`, n('r') && `${n('r')} revealed`].filter(Boolean); return `A ${k} by ${k} grid, ${help.length ? help.join(', ') : 'all filled unaided'}${r.w ? '' : ', not finished'}`; }
      case 'mend': return `${plural(v.length, 'swap')} of ${r.a}: ${n('2')} put two letters right, ${n('1')} one, ${n('0')} none`;
      case 'dated': return `${plural(v.length, 'card')}: ${n('1')} right, ${n('0')} wrong`;
      case 'overland': return `${plural(v.length, 'guess', 'guesses')}: ${[`${n('2')} on a shortest route`, n('1') && `${n('1')} joined but off it`, n('0') && `${n('0')} never joined`].filter(Boolean).join(', ')}`;
      case 'splice': { const rows = v.split('|'); return `${plural(rows.length, 'check')}: ${rows.map(x => `${count(x, '1')} of ${x.length}`).join(', then ')} links right`; }
      case 'shunt': return `${plural(r.n, 'move')} against par ${r.p}${v === 'h' ? ', Hard mode' : ''}`;
      default: return '';
    }
  }
  // A person's day in one sentence, for a screen reader: how many of each.
  function daySummary(results) {
    const all = tidyDay(results), by = g => Object.values(all).filter(r => r.g === g).length, none = GAMES.length - Object.keys(all).length;
    return [[by(2), 'clean'], [by(1), 'solved'], [by(0), 'lost'], [none, 'not played']].filter(([k]) => k).map(([k, w]) => `${k} ${w}`).join(', ');
  }
  // How someone else did on a game is shown in full only to someone who has finished that
  // game today, or to the person themselves: a line or a pattern of guesses can give the
  // puzzle away (Overland's best, Slugle's par). Before then it is only its grade. The server
  // holds the rest back too; this is the same rule on the phone.
  const canSee = (game, mine) => !!(mine && mine[game]);
  const seen = (game, r, mine, own) => (!r || own || canSee(game, mine) ? r : { g: r.g });
  const full = r => !!r && Object.keys(r).length > 1;
  // Its line in the game's own words, or, with no more than a grade, Lost, Solved or Clean.
  const lineOf = (game, r) => (!r ? 'Not played' : full(r) ? SPEC[game].line(r) : ['Lost', 'Solved', 'Clean'][r.g]);

  // From what a game saved for the home screen: its result to share, or null if not
  // finished. One saved before games gave a grade goes only if it was lost: a win then
  // can't say whether it was clean, and the first result sent stands.
  function resultOf(game, saved, lost) {
    if (!saved || saved.started) return null;
    // A picture that doesn't check out is left off; the rest still goes.
    const score = saved.score && typeof saved.score === 'object' ? saved.score : null, plain = score && { ...score };
    if (plain) delete plain.v;
    const scored = score && (check(game, { ...score, g: gradeFrom(game, score) }) || check(game, { ...plain, g: gradeFrom(game, plain) }));
    if (scored) return scored;
    if (lost) return { g: 0 };
    return [0, 1, 2].includes(saved.grade) ? { g: saved.grade } : null;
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

  // The people in a board, less any this phone has hidden (never yourself).
  const members = (board, meId, hidden = []) => ((board && board.members) || []).filter(m => m.id === meId || !hidden.includes(m.id));
  const dayOf = (board, key, id) => tidyDay(((board && board.days) || {})[key] && board.days[key][id]);
  // A group's day, ranked: [{ id, name, results, points, played, place, tied, me }].
  const dayBoard = (board, meId, key, hidden) => rank(members(board, meId, hidden).map(m => {
    const results = dayOf(board, key, m.id);
    return { id: m.id, name: m.name, results, points: points(results), played: played(results), me: m.id === meId };
  }));
  // The week to date, ranked, with how many days each played, and each day Monday to Sunday:
  // { points, played, best } for a day they could play, best if no one in the group scored
  // more that day (and someone scored); null for a day still to come or before they joined.
  function weekBoard(board, meId, key, hidden) {
    const people = members(board, meId, hidden), keys = weekKeys(key);
    const top = keys.map(k => Math.max(0, ...people.map(m => points(dayOf(board, k, m.id)))));
    return rank(people.map(m => {
      const week = keys.map((k, i) => {
        // Blank only a day to come, or one before they joined with nothing on it: the join day
        // is the server's (UTC), and someone in the Americas can play the local day before it.
        const d = dayOf(board, k, m.id), n = points(d);
        if (k > key || (m.since && k < m.since && !played(d))) return null;
        return { points: n, played: played(d) > 0, best: n > 0 && n === top[i] };
      });
      const days = week.filter(Boolean);
      return { id: m.id, name: m.name, points: days.reduce((n, d) => n + d.points, 0), days: days.filter(d => d.played).length, week, me: m.id === meId };
    }));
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

  // ---- what people type ----
  // One line, no control characters, at most `max` characters.
  const cleanName = (s, max = NAME_MAX) => [...String(s == null ? '' : s).replace(/[\x00-\x1F\x7F\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();
  // A code as it's being typed: capitals from the code's letters, four at most.
  const cleanCode = s => String(s || '').toUpperCase().split('').filter(c => LETTERS.includes(c)).join('').slice(0, 4);
  const goodCode = s => typeof s === 'string' && s.length === 4 && cleanCode(s) === s;
  // A code from a link. Every edition opens the home page as ?join=CODE: the site sends
  // /g/CODE on to it, and the apps open it so when the link is opened on the phone.
  function codeIn(search) {
    const m = /[?&]join=([A-Za-z]{4})(?:&|$)/.exec(search || '');
    const code = m ? m[1].toUpperCase() : '';
    return goodCode(code) ? code : '';
  }
  const inviteLink = code => `${HOME}/g/${code}`;

  // A QR code for a short link (up to 80 bytes): its squares, row by row, true where dark.
  // Byte mode, error correction level M, versions 1 to 5, the mask that scores best.
  function qr(text) {
    const bytes = Array.from(new TextEncoder().encode(text));
    const ECC = [0, 10, 16, 26, 18, 24], BLOCKS = [0, 1, 1, 1, 2, 2];
    const raw = v => (16 * v + 128) * v + 64 - (v > 1 ? 25 : 0);
    let v = 1;
    while (v < 6 && Math.floor(raw(v) / 8) - ECC[v] * BLOCKS[v] < bytes.length + 2) v++;
    if (v > 5) throw new Error('Too long for a QR code');
    const size = v * 4 + 17, total = Math.floor(raw(v) / 8), cap = total - ECC[v] * BLOCKS[v];
    // The data: mode, length, the bytes, an end, then filler to the brim.
    const bits = [];
    const put = (n, len) => { for (let i = len - 1; i >= 0; i--) bits.push((n >>> i) & 1); };
    put(4, 4); put(bytes.length, 8); bytes.forEach(b => put(b, 8));
    put(0, Math.min(4, cap * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => a * 2 + b, 0));
    for (let pad = 0xEC; data.length < cap; pad ^= 0xEC ^ 0x11) data.push(pad);
    // Reed-Solomon over GF(256), each block with its own error correction, then interleaved.
    const mul = (x, y) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z; };
    const deg = ECC[v], div = new Array(deg).fill(0);
    div[deg - 1] = 1;
    for (let i = 0, root = 1; i < deg; i++, root = mul(root, 2)) {
      for (let j = 0; j < deg; j++) { div[j] = mul(div[j], root); if (j + 1 < deg) div[j] ^= div[j + 1]; }
    }
    const nb = BLOCKS[v], short = nb - total % nb, shortLen = Math.floor(total / nb), blocks = [];
    for (let i = 0, k = 0; i < nb; i++) {
      const dat = data.slice(k, k += shortLen - deg + (i < short ? 0 : 1)), rem = new Array(deg).fill(0);
      for (const b of dat) { const f = b ^ rem.shift(); rem.push(0); div.forEach((c, j) => { rem[j] ^= mul(c, f); }); }
      if (i < short) dat.push(0);
      blocks.push(dat.concat(rem));
    }
    const words = [];
    for (let i = 0; i < blocks[0].length; i++) blocks.forEach((b, j) => { if (i !== shortLen - deg || j >= short) words.push(b[i]); });
    // The fixed parts: three finders, timing lines, one alignment square from version 2.
    const dark = [...Array(size)].map(() => new Array(size).fill(false)), fixed = dark.map(r => r.slice());
    const set = (x, y, on) => { dark[y][x] = on; fixed[y][x] = true; };
    for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
    for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
      }
    }
    if (v > 1) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(size - 7 + dx, size - 7 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    const format = mask => {
      const d = mask; // level M is 00
      let r = d;
      for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      const b = ((d << 10) | r) ^ 0x5412, bit = i => ((b >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) set(8, i, bit(i));
      set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
      for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
      for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
      for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
      set(8, size - 8, true);
    };
    format(0);
    // The data, in two-wide columns snaking up and down from the bottom right.
    for (let right = size - 1, i = 0; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
        const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (!fixed[y][x] && i < words.length * 8) { dark[y][x] = ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++; }
      }
    }
    const MASKS = [(x, y) => (x + y) % 2, (x, y) => y % 2, x => x % 3, (x, y) => (x + y) % 3, (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2,
      (x, y) => x * y % 2 + x * y % 3, (x, y) => (x * y % 2 + x * y % 3) % 2, (x, y) => ((x + y) % 2 + x * y % 3) % 2];
    const flip = m => { for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && !MASKS[m](x, y)) dark[y][x] = !dark[y][x]; };
    // The penalty rules: long runs, 2x2 blocks, finder look-alikes, and too much of one colour.
    const score = () => {
      let p = 0, n = 0;
      const line = get => {
        let run = 1, s = '';
        for (let i = 0; i < size; i++) {
          s += get(i) ? '1' : '0';
          if (i && get(i) === get(i - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1;
        }
        s = '0000' + s + '0000';
        for (let i = s.indexOf('1011101'); i >= 0; i = s.indexOf('1011101', i + 1)) {
          if (s.slice(i - 4, i) === '0000' || s.slice(i + 7, i + 11) === '0000') p += 40;
        }
      };
      for (let k = 0; k < size; k++) { line(i => dark[k][i]); line(i => dark[i][k]); }
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (dark[y][x]) n++;
        if (x < size - 1 && y < size - 1 && dark[y][x] === dark[y][x + 1] && dark[y][x] === dark[y + 1][x] && dark[y][x] === dark[y + 1][x + 1]) p += 3;
      }
      return p + 10 * Math.floor(Math.abs(n * 20 - size * size * 10) / (size * size));
    };
    let best = 0, low = Infinity;
    for (let m = 0; m < 8; m++) { flip(m); format(m); const s = score(); if (s < low) { low = s; best = m; } flip(m); }
    flip(best); format(best);
    return dark;
  }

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
  // groups.name: the name last used, as the server cleaned it. groups.agreed: the one-time
  // agreement. groups.hidden: [{ id, name, group }], people this phone has hidden; kept here
  // and nowhere else.
  const ls = () => globalThis.localStorage;
  const store = {
    get(k, fallback) { try { const v = JSON.parse(ls().getItem(k)); return v == null ? fallback : v; } catch { return fallback; } },
    // Whether it was kept.
    set(k, v) { try { const text = JSON.stringify(v); ls().setItem(k, text); return ls().getItem(k) === text; } catch { return false; } },
  };
  // Whether this phone can keep a group at all (not in a private window, not full).
  const canKeep = () => { const k = 'groups.try'; const ok = store.set(k, Date.now()); try { ls().removeItem(k); } catch {} return ok; };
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
  // A group the server says this phone is no longer in (removed, or the group is gone):
  // forgotten, and its name kept to say so once (groups.lost: [{ id, name }]).
  function lose(id) {
    const g = find(id);
    if (g) store.set('groups.lost', [...lost().filter(x => x.id !== id), { id, name: g.name }].slice(-MAX_GROUPS));
    forget(id);
  }
  const lost = () => store.get('groups.lost', []).filter(x => x && typeof x.id === 'string' && typeof x.name === 'string');
  const clearLost = () => store.set('groups.lost', []);
  // Whether this phone is the group's keeper, the one who may remove people, as last read.
  const isKeeper = g => !!(g && g.board && g.board.keeper === g.me.id);
  const agreed = () => store.get('groups.agreed', false) === true;
  const agree = () => store.set('groups.agreed', true);
  const hidden = () => store.get('groups.hidden', []).filter(h => h && typeof h.id === 'string');
  const hiddenIds = () => hidden().map(h => h.id);
  const hide = (person, group) => store.set('groups.hidden', [...hidden().filter(h => h.id !== person.id), { id: person.id, name: String(person.name || ''), group }]);
  const unhide = id => store.set('groups.hidden', hidden().filter(h => h.id !== id));

  // ---- the server ----
  // Each answer is { ok, status, data } or { ok: false, why }. why comes from the code in
  // our server's own JSON refusal, never from a status alone: a challenge page, a proxy or
  // a server without /api can answer 401, 403 or 404 too, and that is only net (can't
  // connect). The others: gone (you are not in that group, or it is no more: the one this
  // phone forgets a group for), none (no such code), many (too many tries), full, day (a
  // day the group doesn't take), refused (a result that fails the check), name (a name
  // that can't be used) and nobody (no such person in the group).
  const WHY = { gone: 'gone', 'no-code': 'none', 'too-many': 'many', full: 'full', 'bad-day': 'day', 'bad-result': 'refused', 'bad-name': 'name', 'no-member': 'nobody', 'not-keeper': 'keeper' };
  const STATUS = { gone: 404, none: 404, many: 429, full: 409, day: 400, refused: 422, name: 400, nobody: 404, keeper: 403 };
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
    if (res.ok) return data && typeof data === 'object' ? { ok: true, status: res.status, data } : { ok: false, why: 'net', status: res.status };
    const said = data && typeof data === 'object' && typeof data.code === 'string' && Object.prototype.hasOwnProperty.call(WHY, data.code) ? WHY[data.code] : '';
    const why = said && STATUS[said] === res.status ? said : res.status === 429 ? 'many' : 'net';
    return { ok: false, why, status: res.status };
  }

  const today = () => keyFor(root.Clock ? root.Clock.now() : new Date());
  const asGroup = (d, since) => ({ id: d.id, name: d.name, me: { id: d.me.id, secret: d.me.secret }, since, code: d.code || '', until: d.until || 0, board: null, sent: {} });
  // Kept, or undone on the server: a member this phone can't remember is one nobody can use.
  async function kept(group, d) {
    put(group);
    if (find(group.id)) return { ok: true, group };
    await call('DELETE', `/groups/${d.id}/me`, null, { me: d.me });
    return { ok: false, why: 'storage' };
  }

  // Start a group: your name, then the group's. Refused before anything is sent if this
  // phone can't keep it.
  async function start(me, name) {
    if (!canKeep()) return { ok: false, why: 'storage' };
    const r = await call('POST', '/groups', { name: cleanName(name, GROUP_MAX), me: cleanName(me) });
    if (!r.ok) return r;
    store.set('groups.name', r.data.me.name || cleanName(me));
    return kept(asGroup(r.data, today()), r.data);
  }
  // The group a code leads to: { name, members }.
  const look = code => call('GET', `/codes/${encodeURIComponent(code)}`);
  async function join(code, me) {
    if (!canKeep()) return { ok: false, why: 'storage' };
    const r = await call('POST', `/codes/${encodeURIComponent(code)}/join`, { me: cleanName(me) });
    if (!r.ok) return r;
    // Already in it on this phone: the new place is given back, and the one there stays.
    const had = find(r.data.id);
    if (had) { await call('DELETE', `/groups/${r.data.id}/me`, null, { me: r.data.me }); return { ok: true, group: had }; }
    store.set('groups.name', r.data.me.name || cleanName(me));
    return kept({ ...asGroup(r.data, today()), code }, r.data);
  }
  // The group's code: the live one, or a new one once it has ended. fresh ends the old one now.
  async function code(group, fresh = false) {
    const r = await call('POST', `/groups/${group.id}/code`, fresh ? { fresh: true } : null, group);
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
    if (r.ok) { store.set('groups.name', r.data.name); const g = find(group.id); if (g) put({ ...g, board: null }); }
    return r;
  }
  async function leave(group) {
    const r = await call('DELETE', `/groups/${group.id}/me`, null, group);
    if (r.ok || r.why === 'gone') { forget(group.id); return { ok: true }; }
    return r;
  }
  // Someone else out of the group. Their phone is told the group is gone.
  async function remove(group, memberId) {
    const r = await call('DELETE', `/groups/${group.id}/members/${memberId}`, null, group);
    if (r.ok || r.why === 'nobody') { const g = find(group.id); if (g) put({ ...g, board: null }); return { ok: true }; }
    if (r.why === 'gone') lose(group.id);
    return r;
  }
  // The group, or one person in it.
  const report = (group, memberId) => call('POST', `/groups/${group.id}/report`, memberId ? { member: memberId } : {}, group);

  // Sends each group what this phone has finished that it hasn't been sent, and draws
  // nothing. byDay is dayResults() of the saved results. A game is marked sent only when
  // the server has it, or says it will never take that day (400, day). One it refuses
  // (422) is kept and tried again the next time the app starts: the server, or the app,
  // may have changed by then. The rest of that day's games go on their own meanwhile.
  let sending = null;
  const refused = new Set();
  function send(byDay, key = today()) {
    if (sending) return sending;
    sending = (async () => {
      for (const g of list()) {
        let group = g;
        const mark = (day, games) => {
          const now = find(group.id);
          if (!now) return;
          group = put({ ...now, sent: keepSent({ ...now.sent, [day]: [...new Set([...((now.sent || {})[day] || []), ...games])] }, key) });
        };
        outer: for (const [day, all] of Object.entries(toSend(group, byDay))) {
          const results = Object.fromEntries(Object.entries(all).filter(([game]) => !refused.has(`${group.id} ${day} ${game}`)));
          const games = Object.keys(results);
          if (!games.length) continue;
          const r = await call('PUT', `/groups/${group.id}/days/${day}`, { results }, group);
          if (r.ok || r.why === 'day') { mark(day, games); continue; }
          if (r.why === 'gone') { lose(group.id); break; }
          if (r.why !== 'refused') break;
          // One by one, so a result the server won't take doesn't hold back the others.
          for (const game of games) {
            const one = games.length > 1 ? await call('PUT', `/groups/${group.id}/days/${day}`, { results: { [game]: results[game] } }, group) : r;
            if (one.ok || one.why === 'day') mark(day, [game]);
            else if (one.why === 'refused') refused.add(`${group.id} ${day} ${game}`);
            else { if (one.why === 'gone') lose(group.id); break outer; }
          }
        }
      }
    })().finally(() => { sending = null; });
    return sending;
  }
  // Reads a group's week and keeps it. Resolves to 'ok', 'net', 'many' or 'gone'.
  async function read(id, key = today()) {
    const group = find(id);
    if (!group) return 'gone';
    const week = monday(key), fresh = group.board && group.board.week === week ? group : { ...group, board: null };
    const r = await call('GET', `/groups/${group.id}?week=${week}`, null, fresh);
    if (r.ok && r.data) put({ ...find(group.id), name: r.data.name, board: { week, keeper: r.data.keeper || null, members: r.data.members, days: r.data.days, version: r.data.version, at: Date.now() } });
    if (!r.ok && r.why === 'gone') { lose(group.id); return 'gone'; }
    return r.ok ? 'ok' : r.why === 'many' ? 'many' : 'net';
  }

  const Groups = {
    GAMES, SPEC, MAX_GROUPS, MAX_MEMBERS, NAME_MAX, GROUP_MAX, LETTERS,
    gradeFrom, check, canSee, seen, clock, describe, daySummary, lineOf, resultOf, keyOf, dayResults, tidyDay, merge, points, played, rank,
    keyFor, shift, monday, weekKeys, dayBoard, weekBoard,
    ordinal, todayLine, cleanName, cleanCode, goodCode, codeIn, inviteLink, qr, toSend, keepSent,
    list, find, put, forget, lost, clearLost, isKeeper, canKeep, agreed, agree, hidden, hiddenIds, hide, unhide, myName: () => store.get('groups.name', ''),
    start, look, join, code, rename, renameMe, leave, remove, report, send, read,
  };
  if (typeof module === 'object' && module.exports) module.exports = Groups;
  else root.Groups = Groups;
})(this);

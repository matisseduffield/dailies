// Dailies on the web: Cloudflare Workers named `dailies`, `slugle` and `ladder`
// (the old addresses, so old links still work) run this same script.
//
//   GET  /, /slugle/, ...      the pages, served from the public dailies-releases
//                              repo, where every release publishes web/
//   GET  /slugle, ...          on to /slugle/ (the short link a share carries)
//   GET  /app                  the latest Android app (a redirect to the APK)
//   GET  /now                  the time, and the time zone of the connection
//   GET  /g/CODE               a group's invite link: on to the home page, which offers to join
//   GET  /.well-known/...      so the apps open invite links themselves
//   *    /api/...              Groups (docs/groups-api.md), with a D1 database bound as DB
//   scheduled                  the daily Cron Trigger: Groups' housekeeping
//
// The games are static pages that run entirely in the browser, so this mostly
// passes files through with the right types. It also tells the time, so a phone's
// clock can't bring tomorrow's puzzle early (see web/clock.js): each page carries
// a reading. Only `dailies` has the database; on the others /api answers 503
// ("can't reach") and everything else is as it was. Deployed by hand (see
// docs/groups-server.md). One file, as it is deployed without bundling.

const WEB = 'https://raw.githubusercontent.com/matisseduffield/dailies-releases/main/web/';
const APK = 'https://raw.githubusercontent.com/matisseduffield/dailies-releases/main/Dailies.apk';
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', woff2: 'font/woff2', txt: 'text/plain; charset=utf-8', json: 'application/json', png: 'image/png' };
const HEADERS = { 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

// Minutes ahead of UTC in a time zone, or null if there's no telling.
function offsetIn(zone, now) {
  if (!zone) return null;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    }).formatToParts(now);
    const part = type => Number(parts.find(p => p.type === type).value);
    return (Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute')) - (now - now % 6e4)) / 6e4;
  } catch { return null; }
}

const reading = request => {
  const now = Date.now();
  return JSON.stringify({ now, offset: offsetIn(request.cf?.timezone, now) });
};

// The apps, so an invite link (/g/CODE) opens in them rather than in a browser.
// Apple reads this once per install.
const APPLE_LINKS = {
  applinks: { details: [{ appIDs: ['4CN49LRZ9H.com.matisseduffield.ladder'], components: [{ '/': '/g/*' }] }] },
};
// The SHA-256 fingerprints of the keys the Android app is signed with: our own release
// key (the GitHub builds), then Google Play's app signing key (the Play builds).
const ANDROID_FINGERPRINTS = [
  '99:51:23:22:7C:D8:A2:B0:3F:CB:94:4D:86:E4:66:98:78:43:E4:E4:75:69:3A:48:A1:77:D1:26:73:E3:A0:DD',
  '5D:41:B0:7F:2A:8E:22:B5:24:41:76:E2:71:E6:0F:87:0E:E7:25:9B:CA:52:5E:FE:2C:D9:75:4C:25:B8:3D:B5',
];
const ANDROID_LINKS = [{
  relation: ['delegate_permission/common.handle_all_urls'],
  target: { namespace: 'android_app', package_name: 'com.matisseduffield.ladder', sha256_cert_fingerprints: ANDROID_FINGERPRINTS },
}];
const SITE_HOST = 'dailies.teloone.au';
const SITE_HOSTS = new Set([SITE_HOST, 'localhost', '127.0.0.1']);
// A page a person opens: the home page, a game's folder or page, a short game link, an invite.
const isPage = p => p !== '/app' && p !== '/now' && (p === '/' || /^\/[a-z]+\/(index\.html)?$/.test(p) || /^\/[a-z]+$/.test(p) || p === '/index.html' || /^\/g\/[A-Za-z]{4}\/?$/.test(p));
const linksFile = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=3600', ...HEADERS } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return groupsApi(request, env, url);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: HEADERS });
    if (url.pathname === '/app') return new Response(null, { status: 302, headers: { Location: APK, 'Cache-Control': 'no-store', ...HEADERS } });
    if (url.pathname === '/now') return new Response(reading(request), { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...HEADERS } });
    // The old addresses (the slugle and ladder Workers, and workers.dev) send a page on to the
    // site, where Groups can reach its server. Only pages: /now, /app, /.well-known, /api and
    // every file a page loads answer as they always have, for the apps and older pages.
    if (!SITE_HOSTS.has(url.hostname) && isPage(url.pathname)) {
      return new Response(null, { status: 301, headers: { Location: `https://${SITE_HOST}${url.pathname}${url.search}`, ...HEADERS } });
    }
    // A group's invite link: the home page reads the code from ?join= and offers to join.
    const link = /^\/g\/([A-Za-z]{4})\/?$/.exec(url.pathname);
    if (link) return new Response(null, { status: 302, headers: { Location: `/?join=${link[1].toUpperCase()}`, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', ...HEADERS } });
    if (url.pathname === '/.well-known/apple-app-site-association') return linksFile(APPLE_LINKS);
    if (url.pathname === '/.well-known/assetlinks.json') return ANDROID_FINGERPRINTS.length ? linksFile(ANDROID_LINKS) : new Response('Not found', { status: 404, headers: HEADERS });
    // Shared results link a game without its slash (dailies.teloone.au/slugle).
    if (/^\/[a-z]+$/.test(url.pathname)) return new Response(null, { status: 301, headers: { Location: `${url.pathname}/${url.search}`, ...HEADERS } });
    const file = url.pathname.replace(/^\/+/, '').replace(/(^|\/)$/, '$1index.html');
    if (!/^[a-z0-9-]+(\/[a-zA-Z0-9.-]+)*\.(html|css|js|woff2|txt|json|png)$/.test(file)) return new Response('Not found', { status: 404, headers: HEADERS });
    // A ?v= file never changes, so it can sit in the browser for a week. The
    // version goes upstream too, or an old edge copy could be kept under it.
    const version = /^\?v=\d+$/.test(url.search) ? url.search : '';
    const res = await fetch(WEB + file + version, { cf: { cacheTtl: 300, cacheEverything: true } });
    if (res.status === 404) return new Response('Not found', { status: 404, headers: HEADERS });
    // Trouble upstream isn't a missing file: said so, and not kept, so the page's own copy is used.
    if (!res.ok) return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store', ...HEADERS } });
    if (file.endsWith('.html')) {
      const html = (await res.text()).replace('</head>', `<script>var serverClock=${reading(request)}</script></head>`);
      return new Response(html, { headers: { 'Content-Type': TYPES.html, 'Cache-Control': 'no-cache', ...HEADERS } });
    }
    const cache = version || file.endsWith('.woff2') ? 'public, max-age=604800' : 'public, max-age=60';
    return new Response(res.body, { headers: { 'Content-Type': TYPES[file.split('.').pop()], 'Cache-Control': cache, ...HEADERS } });
  },

  // Groups' housekeeping, once a day. Everything goes by age, so a missed run only
  // means things go a day later, never that they stay.
  async scheduled(event, env) {
    if (!env || !env.DB) return;
    await housekeeping(env.DB, Date.now());
  },
};

// ======================================================================
// Groups: friends join by a four-letter code and see how each other went.
// docs/groups-api.md is the contract; docs/groups-server.md says what is kept
// and for how long. There are no accounts: a member is a random id and a
// secret, and the server keeps only a salted hash of the secret.
//
// Copied from Muster's server (muster/worker/worker.js): the word filter (isBad,
// kept as hashes), codes from letters with no vowels, wrong-code guesses counted
// per network as a hashed stub, the code upsert that takes over only a code that
// has run out, and the D1 statements run in batches.
// ======================================================================

const GAMES = ['slugle', 'hunch', 'sorted', 'reach', 'cluey', 'mend', 'dated', 'overland', 'splice', 'shunt'];
const MAX_MEMBERS = 20;
const NAME_MAX = 24;
const GROUP_MAX = 40;
const MAX_BODY = 2048;
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
const CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;
const ID = /^[A-Za-z0-9_-]{16}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const AUTH = /^Bearer ([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{16,64})$/;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CODE_DAYS = 7;
// Housekeeping: results by their day, groups by their last use, reports by their age.
const KEEP_DAYS = 35;
const IDLE_DAYS = 90;
const REPORT_DAYS = 30;
// Limits. Wrong code guesses per network an hour (the contract's); the rest are
// generous, as a whole school or a phone company's customers can share one address.
const GUESSES = 10;
const CREATES = 10; // groups started per network a day
const JOINS = 20; // groups joined per network an hour
const WRITES = 30; // changes per member a minute (a phone sends a day at most every 15 seconds)
const RENAMES = 6; // renames of a group an hour, by everyone in it together

// Pages that may call the API from another origin: the site's own, the Android app's and
// the iPhone app's. Nothing else, a computer's own test server included (the stand-in,
// scripts/groups-mock.mjs, serves the pages itself). Nothing rides on cookies, so
// credentials are never allowed; an origin not here gets no CORS headers at all.
const ORIGINS = /^(?:https:\/\/dailies\.teloone\.au|https:\/\/appassets\.androidplatform\.net|app:\/\/dailies)$/;
function corsFor(origin) {
  if (!origin || !ORIGINS.test(origin)) return { Vary: 'Origin' };
  return {
    Vary: 'Origin',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match',
    'Access-Control-Expose-Headers': 'ETag',
    'Access-Control-Max-Age': '86400',
  };
}
const API_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', ...HEADERS };

// ---- each game's result (web/groups.js has the same rule; tests hold the two together) ----
const count = (s, c) => s.split(c).length - 1;
const PIC_MAX = 81;
const WON = [0, 1];
const SPEC = {
  slugle: { fields: { w: [1, 1], s: [1, 99], p: [1, 20], h: [0, 99] }, clean: r => !r.h && r.s <= r.p,
    pic: (v, r) => /^[sh]+$/.test(v) && v.length === r.s && count(v, 'h') <= r.h },
  hunch: { fields: { w: WON, n: [1, 6] }, clean: r => r.n <= 3,
    pic: (v, r) => /^[012]+$/.test(v) && v.length === r.n * 5 && v.match(/.{5}/g).every((row, i, all) => (row === '22222') === (r.w === 1 && i === all.length - 1)) },
  sorted: { fields: { w: WON, m: [0, 4], s: [0, 4], t: [4, 4] }, clean: r => !r.m,
    pic: (v, r) => /^[0-3x]+$/.test(v) && v.length === r.s + r.m && count(v, 'x') === r.m && new Set(v.replace(/x/g, '')).size === r.s },
  reach: { fields: { w: WON, n: [0, 5], p: [1, 5] }, clean: r => r.n <= r.p,
    pic: (v, r) => /^[-+x/]*$/.test(v) && v.length === r.n },
  cluey: { fields: { w: WON, h: [0, 99], t: [0, 359999] }, clean: r => !r.h,
    pic: (v, r) => /^[#.cr]+$/.test(v) && [3, 4, 5, 6, 7, 8, 9].includes(Math.sqrt(v.length)) && (r.h > 0 || !/[cr]/.test(v)) },
  mend: { fields: { w: WON, l: [0, 20], a: [1, 40], e: [0, 20], u: WON }, clean: r => r.l >= r.e,
    pic: (v, r) => /^[012]*$/.test(v) && v.length <= r.a && (!r.w || v.length === r.a - r.l) },
  dated: { fields: { w: WON, n: [0, 20], t: [1, 20], l: [0, 3] }, clean: r => r.l >= 3,
    pic: (v, r) => /^[01]+$/.test(v) && count(v, '1') === r.n && count(v, '0') === 3 - r.l },
  overland: { fields: { w: WON, n: [1, 40], b: [1, 20] }, clean: r => r.n <= r.b,
    pic: (v, r) => /^[012]+$/.test(v) && v.length === r.n },
  splice: { fields: { w: WON, c: [0, 20], u: WON }, clean: r => r.c <= 1,
    pic: (v, r) => { const rows = v.split('|'); return rows.length === r.c && rows.every(x => /^[01]{2,12}$/.test(x) && x.length === rows[0].length) && (!r.w || /^1+$/.test(rows[rows.length - 1])); } },
  shunt: { fields: { w: WON, n: [0, 999], p: [1, 99], u: WON }, clean: r => r.n <= r.p,
    pic: v => /^h?$/.test(v) },
};
const gradeFrom = (game, r) => (!r.w ? 0 : SPEC[game].clean(r) ? 2 : 1);
// { g } alone (a result saved before games kept a score), or { g, ...score, v? } with
// every field whole and in range, nothing else, the grade worked out again here and
// the picture agreeing. Anything else is null.
function checkResult(game, r) {
  const spec = Object.prototype.hasOwnProperty.call(SPEC, game) ? SPEC[game] : null;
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

// ---- names: Muster's word filter ----
// Slurs and a few crude words are starred out of anything typed. The list is kept as
// hashes, so the words themselves aren't written here.
const BAD = new Set([336914794, 373809855, 919192496, 1372089695, 1584456691, 1825958011, 1937589700, 2090526271, 2235558830, 2285825857, 2307522440, 2491417249, 2505785029, 2758825305, 3114006918, 3168946342, 3573646226, 3656079069, 3691556361, 4010308924, 4064161250, 4137990222, 4146676842, 4183830597, 4203129625, 4253324943]);
// The same words with doubled letters pulled to one, for words typed drawn out.
const BAD_FLAT = new Set([336914794, 373809855, 641486548, 919192496, 958105440, 1372089695, 1584456691, 1631846163, 1825958011, 1937589700, 2090526271, 2235558830, 2307522440, 2491417249, 3114006918, 3168946342, 3573646226, 3691556361, 3739672974, 3990946575, 4010308924, 4035825995, 4137990222, 4146676842, 4253324943]);
const LOOKALIKE = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
function isBad(word) {
  // Read as it sounds: lower case, digits and signs as the letters they stand for. A 1 can be an i or an l.
  const bare = word.toLowerCase().replace(/^[^a-z0-9\$]+|[^a-z0-9$]+$/g, '');
  const read = one => bare.replace(/[013457\$!]/g, c => (c === '1' ? one : LOOKALIKE[c])).replace(/[^a-z]/g, '');
  const hit = (set, x) => x.length > 2 && (set.has(fnv(x)) || (x.endsWith('s') && set.has(fnv(x.slice(0, -1)))));
  // Only a drawn-out word is read with its doubles pulled in, so ordinary words that differ by a double stay.
  return [read('i'), read('l')].some(w => hit(BAD, w) || (/(.)\1\1/.test(w) && (hit(BAD, w.replace(/(.)\1{2,}/g, '$1$1')) || hit(BAD_FLAT, w.replace(/(.)\1+/g, '$1')))));
}
// One line of ordinary text, at most `max` characters, no control characters or <>,
// crude words starred. Empty means refused.
function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  const one = [...s.replace(/[\x00-\x1F\x7F\u2028\u2029<>]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();
  return one.replace(/\S+/g, w => (isBad(w) ? '***' : w));
}

// ---- small helpers ----
// Every refusal says why in words and as a code the pages act on (docs/groups-api.md):
// a phone forgets a group only on 404 with code 'gone', never on a status alone.
class Refusal extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const refuse = (status, message, code) => { throw new Refusal(status, message, code); };
const GONE = () => refuse(404, 'No such group', 'gone');
const TOO_MANY = () => refuse(429, 'Too many tries', 'too-many');
const NOT_ALLOWED = () => refuse(405, 'Not allowed', 'not-allowed');
const dateKey = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (k, n) => dateKey(Date.parse(k + 'T00:00:00Z') + n * DAY);
const realDate = k => typeof k === 'string' && DATE.test(k) && !Number.isNaN(Date.parse(k + 'T00:00:00Z')) && dateKey(Date.parse(k + 'T00:00:00Z')) === k;
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
// Random ids from 64 letters: a byte's low six bits, so every letter is as likely.
const ID_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const randomId = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => ID_LETTERS[b & 63]).join('');
function randomCode() {
  let code = '';
  while (code.length < 4) {
    // Bytes past 239 are thrown back, so every letter is as likely as the next.
    for (const b of crypto.getRandomValues(new Uint8Array(8))) if (b < 240 && code.length < 4) code += LETTERS[b % 20];
  }
  return code;
}
// A secret is kept only as this: salted with the member's own id, so equal secrets
// never look equal, and compared without stopping at the first difference.
const secretHash = (memberId, secret) => sha256(`dailies groups ${memberId}.${secret}`);
function sameHash(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}
// An IPv6 address by its network: the first four of its eight groups, written out in
// full first, so '2001:db8::1' is 2001:db8:0:0 and keeps no part of the host.
function network64(ip) {
  const [head, tail] = ip.toLowerCase().split('%')[0].split('::');
  const a = head ? head.split(':') : [], b = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups = tail === undefined ? a : [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b];
  return groups.slice(0, 4).map(g => (parseInt(g, 16) || 0).toString(16)).join(':');
}
// Who is asking, without keeping their address: a stub of its hash. An IPv6 address
// counts by its network, since one phone can hold a great many. NETWORK_SALT, if the
// Worker has one (a secret, never in this repository), makes the stub unguessable.
async function network(request, env) {
  let ip = request.headers.get('CF-Connecting-IP') || 'local';
  if (ip.includes(':')) ip = network64(ip);
  return (await sha256(`dailies ${(env && env.NETWORK_SALT) || ''} ${ip}`)).slice(0, 16);
}
// Counts something against a limit in one statement: the count starts again once
// its window is up. Past the limit is a 429.
async function limit(db, kind, who, windowMs, max, now) {
  const row = await db.prepare(
    'INSERT INTO counts (kind, who, n, since) VALUES (?, ?, 1, ?) ON CONFLICT(kind, who) DO UPDATE SET ' +
    'n = CASE WHEN counts.since <= ? THEN 1 ELSE counts.n + 1 END, since = CASE WHEN counts.since <= ? THEN excluded.since ELSE counts.since END RETURNING n'
  ).bind(kind, who, now, now - windowMs, now - windowMs).first();
  if (row && row.n > max) TOO_MANY();
}

// The body, at most MAX_BODY bytes, as an object ({} when there is none).
async function readBody(request) {
  const said = Number(request.headers.get('Content-Length'));
  if (said > MAX_BODY) refuse(413, 'Too long', 'too-long');
  if (!request.body) return {};
  const reader = request.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) { try { await reader.cancel(); } catch {} refuse(413, 'Too long', 'too-long'); }
    parts.push(value);
  }
  if (!size) return {};
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  let body;
  try { body = JSON.parse(new TextDecoder().decode(all)); } catch { refuse(400, 'Not JSON', 'bad-request'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) refuse(400, 'Not an object', 'bad-request');
  return body;
}

async function groupsApi(request, env, url) {
  const cors = corsFor(request.headers.get('Origin'));
  const reply = (status, data, extra = {}) =>
    new Response(status === 304 ? null : JSON.stringify(data), { status, headers: { ...API_HEADERS, ...cors, ...extra } });
  if (request.method === 'OPTIONS') {
    return cors['Access-Control-Allow-Origin'] ? new Response(null, { status: 204, headers: { ...HEADERS, ...cors } }) : reply(403, { error: 'Not allowed', code: 'not-allowed' });
  }
  try {
    if (!env || !env.DB) refuse(503, 'Try again', 'try-again');
    const body = await readBody(request);
    const [status, data, extra] = await api(request, env, url, body, Date.now());
    return reply(status, data, extra);
  } catch (e) {
    if (e instanceof Refusal) return reply(e.status, { error: e.message, code: e.code });
    // Nothing about the request is logged: the pages read a 5xx as "can't reach" and try again later.
    return reply(503, { error: 'Try again', code: 'try-again' });
  }
}

// The group a code leads to, or a counted miss. Hits don't count.
async function findCode(db, raw, who, now) {
  const tries = await db.prepare('SELECT n FROM guesses WHERE who = ? AND since > ?').bind(who, now - HOUR).first();
  if (tries && tries.n >= GUESSES) TOO_MANY();
  const code = String(raw).toUpperCase();
  const hit = CODE.test(code)
    ? await db.prepare('SELECT g.id, g.name FROM codes c JOIN groups g ON g.id = c.group_id WHERE c.code = ? AND c.expires > ?').bind(code, now).first()
    : null;
  if (hit) return hit;
  // A miss counts; the count starts again an hour after its first.
  await db.prepare(
    'INSERT INTO guesses (who, n, since) VALUES (?, 1, ?) ON CONFLICT(who) DO UPDATE SET ' +
    'n = CASE WHEN guesses.since <= ? THEN 1 ELSE guesses.n + 1 END, since = CASE WHEN guesses.since <= ? THEN excluded.since ELSE guesses.since END'
  ).bind(who, now, now - HOUR, now - HOUR).run();
  refuse(404, 'No such code', 'no-code');
}

// A new code for a group, taking over only a code that has run out. Null if eight
// tries all met live codes (one in 20 to the 4th each, so only when codes run short).
const codeUpsert = (db, code, groupId, until, now) => db.prepare(
  'INSERT INTO codes (code, group_id, expires) VALUES (?, ?, ?) ' +
  'ON CONFLICT(code) DO UPDATE SET group_id = excluded.group_id, expires = excluded.expires WHERE codes.expires <= ?'
).bind(code, groupId, until, now);
async function newCode(db, groupId, now) {
  for (let k = 0; k < 8; k++) {
    const code = randomCode();
    const made = await codeUpsert(db, code, groupId, now + CODE_DAYS * DAY, now).run();
    if (made.meta && made.meta.changes) return code;
  }
  return null;
}
const memberCount = async (db, groupId) => (await db.prepare('SELECT COUNT(*) AS n FROM members WHERE group_id = ?').bind(groupId).first()).n;

// The member a request speaks for, in the group it names. A wrong secret, an
// unknown member, a member of another group and a group that is gone all answer alike.
const NOBODY = '0'.repeat(64);
async function whoIs(db, request, groupId) {
  const m = AUTH.exec(request.headers.get('Authorization') || '');
  const row = m ? await db.prepare(
    'SELECT m.id, m.name, m.secret_hash, m.since, g.id AS group_id, g.name AS group_name, g.version FROM members m JOIN groups g ON g.id = m.group_id WHERE m.id = ? AND m.group_id = ?'
  ).bind(m[1], groupId).first() : null;
  const hash = m ? await secretHash(m[1], m[2]) : '';
  if (!sameHash(row ? row.secret_hash : NOBODY, hash) || !row) GONE();
  return row;
}

// A day a member may send: today or yesterday somewhere on Earth (UTC-12 to UTC+14)
// by the server's clock, and not before the day before they joined.
function dayTaken(day, since, now) {
  if (!realDate(day)) return false;
  const first = addDays(dateKey(now - 12 * HOUR), -1), last = dateKey(now + 14 * HOUR);
  return day >= first && day <= last && day >= addDays(since, -1);
}

// A week of a group, as the member asking may see it. No spoilers: for a day and game the
// asker has no result of their own for, everyone else's result on it is only its grade
// (0 lost, 1 solved, 2 clean), with no numbers or picture. Their own always come whole.
async function readWeek(db, group, week) {
  const members = (await db.prepare('SELECT id, name, since FROM members WHERE group_id = ? ORDER BY joined_at, rowid').bind(group.group_id).all()).results;
  const rows = (await db.prepare(
    'SELECT r.member_id, r.day, r.game, r.g, r.score FROM results r JOIN members m ON m.id = r.member_id WHERE m.group_id = ? AND r.day >= ? AND r.day <= ?'
  ).bind(group.group_id, week, addDays(week, 6)).all()).results;
  rows.sort((a, b) => GAMES.indexOf(a.game) - GAMES.indexOf(b.game));
  const played = new Set(rows.filter(r => r.member_id === group.id).map(r => `${r.day} ${r.game}`));
  const days = {};
  for (const r of rows) {
    let score = null;
    if (r.member_id === group.id || played.has(`${r.day} ${r.game}`)) try { score = r.score ? JSON.parse(r.score) : null; } catch {}
    ((days[r.day] ||= {})[r.member_id] ||= {})[r.game] = { g: r.g, ...(score || {}) };
  }
  // Ids, names and the day each joined (the Week leaves the days before it blank): never a
  // secret, or anything about a phone. The keeper, who alone may remove someone, is whoever
  // has been in the group longest: first in join order.
  return { id: group.group_id, name: group.group_name, version: group.version, week, keeper: members[0] ? members[0].id : null, members: members.map(m => ({ id: m.id, name: m.name, since: m.since })), days };
}

// Erases a member: their results, then them. The group's version moves on.
const erase = (db, memberId, groupId, now) => [
  db.prepare('DELETE FROM results WHERE member_id = ?').bind(memberId),
  db.prepare('DELETE FROM members WHERE id = ?').bind(memberId),
  db.prepare('UPDATE groups SET version = version + 1, active = ? WHERE id = ?').bind(now, groupId),
];

// A report, of a group or of one person in it: who reported, what, and the names as they
// stood. One a day from each member about each thing is plenty. Kept in the reports table
// only. Telling the owner by email is wired in here when the Worker is deployed (see
// docs/groups-server.md); until then they are read from the table.
async function noteReport(env, report) {
  await env.DB.prepare(
    'INSERT INTO reports (group_id, by_member, at, group_name, names, member_id, member_name) SELECT ?, ?, ?, ?, ?, ?, ? ' +
    'WHERE NOT EXISTS (SELECT 1 FROM reports WHERE group_id = ? AND by_member = ? AND member_id IS ? AND at > ?)'
  ).bind(report.group, report.by, report.at, report.groupName, JSON.stringify(report.names), report.member, report.memberName,
    report.group, report.by, report.member, report.at - DAY).run();
}

async function api(request, env, url, body, now) {
  const db = env.DB, p = url.pathname.replace(/^\/api/, ''), method = request.method;
  let m;
  if (p === '/groups') {
    if (method !== 'POST') NOT_ALLOWED();
    const name = cleanText(body.name, GROUP_MAX), me = cleanText(body.me, NAME_MAX);
    if (!name || !me) refuse(400, 'A name for you and for the group', 'bad-name');
    await limit(db, 'create', await network(request, env), DAY, CREATES, now);
    const id = randomId(16), memberId = randomId(16), secret = randomId(32), until = now + CODE_DAYS * DAY;
    const first = randomCode();
    const out = await db.batch([
      db.prepare('INSERT INTO groups (id, name, version, created, active) VALUES (?, ?, 1, ?, ?)').bind(id, name, now, now),
      db.prepare('INSERT INTO members (id, group_id, name, secret_hash, since, joined_at) VALUES (?, ?, ?, ?, ?, ?)').bind(memberId, id, me, await secretHash(memberId, secret), dateKey(now), now),
      codeUpsert(db, first, id, until, now),
    ]);
    const code = out[2].meta && out[2].meta.changes ? first : await newCode(db, id, now);
    if (!code) {
      await db.batch([db.prepare('DELETE FROM members WHERE group_id = ?').bind(id), db.prepare('DELETE FROM groups WHERE id = ?').bind(id)]);
      refuse(503, 'Try again', 'try-again');
    }
    return [201, { id, name, me: { id: memberId, secret, name: me }, code, until }];
  }
  if ((m = /^\/codes\/([^/]+)$/.exec(p))) {
    if (method !== 'GET') NOT_ALLOWED();
    // Enough to say yes to: the group's name and how many are in it. Nothing else.
    const g = await findCode(db, m[1], await network(request, env), now);
    return [200, { name: g.name, members: await memberCount(db, g.id) }];
  }
  if ((m = /^\/codes\/([^/]+)\/join$/.exec(p))) {
    if (method !== 'POST') NOT_ALLOWED();
    const who = await network(request, env);
    const g = await findCode(db, m[1], who, now);
    const me = cleanText(body.me, NAME_MAX);
    if (!me) refuse(400, 'A name', 'bad-name');
    if (await memberCount(db, g.id) >= MAX_MEMBERS) refuse(409, 'The group is full', 'full');
    await limit(db, 'join', who, HOUR, JOINS, now);
    const memberId = randomId(16), secret = randomId(32);
    // Counted and added in one statement, so two joining at once can't make 21.
    const [added] = await db.batch([
      db.prepare(
        'INSERT INTO members (id, group_id, name, secret_hash, since, joined_at) SELECT ?, ?, ?, ?, ?, ? ' +
        'WHERE EXISTS (SELECT 1 FROM groups WHERE id = ?) AND (SELECT COUNT(*) FROM members WHERE group_id = ?) < ?'
      ).bind(memberId, g.id, me, await secretHash(memberId, secret), dateKey(now), now, g.id, g.id, MAX_MEMBERS),
      db.prepare('UPDATE groups SET version = version + 1, active = ? WHERE id = ? AND EXISTS (SELECT 1 FROM members WHERE id = ?)').bind(now, g.id, memberId),
    ]);
    if (!(added.meta && added.meta.changes)) {
      if (!await db.prepare('SELECT 1 AS here FROM groups WHERE id = ?').bind(g.id).first()) refuse(404, 'No such code', 'no-code');
      refuse(409, 'The group is full', 'full');
    }
    return [201, { id: g.id, name: g.name, me: { id: memberId, secret, name: me } }];
  }

  if (!(m = /^\/groups\/([A-Za-z0-9_-]{16})(\/me|\/code|\/report|\/members\/([A-Za-z0-9_-]{16})|\/days\/(\d{4}-\d{2}-\d{2}))?$/.exec(p))) refuse(404, 'Not found', 'not-found');
  const groupId = m[1], what = m[2] || '', other = m[3], day = m[4];
  const member = await whoIs(db, request, groupId);
  // In use: the group is kept another 90 days. Written at most once an hour.
  await db.prepare('UPDATE groups SET active = ? WHERE id = ? AND active < ?').bind(now, groupId, now - HOUR).run();
  if (!what && method === 'GET') {
    const week = url.searchParams.get('week');
    if (!realDate(week) || new Date(week + 'T00:00:00Z').getUTCDay() !== 1) refuse(400, 'week is a Monday, YYYY-MM-DD', 'bad-request');
    const tag = `"${member.version}"`;
    if ((request.headers.get('If-None-Match') || '').replace(/^W\//, '') === tag) return [304, null, { ETag: tag }];
    return [200, await readWeek(db, member, week), { ETag: tag }];
  }
  const known = (!what && method === 'PATCH') || (what === '/me' && (method === 'PATCH' || method === 'DELETE')) ||
    ((what === '/code' || what === '/report') && method === 'POST') || (other && method === 'DELETE') || (day && method === 'PUT');
  if (!known) NOT_ALLOWED();
  await limit(db, 'write', member.id, MINUTE, WRITES, now);
  if (!what) {
    // Anyone in the group may rename it, through the word filter, a few times an hour.
    const name = cleanText(body.name, GROUP_MAX);
    if (!name) refuse(400, 'A name', 'bad-name');
    await limit(db, 'rename', groupId, HOUR, RENAMES, now);
    await db.prepare('UPDATE groups SET name = ?, version = version + 1, active = ? WHERE id = ?').bind(name, now, groupId).run();
    return [200, { name }];
  }
  if (what === '/me' && method === 'PATCH') {
    const name = cleanText(body.name, NAME_MAX);
    if (!name) refuse(400, 'A name', 'bad-name');
    await db.batch([
      db.prepare('UPDATE members SET name = ? WHERE id = ?').bind(name, member.id),
      db.prepare('UPDATE groups SET version = version + 1, active = ? WHERE id = ?').bind(now, groupId),
    ]);
    return [200, { name }];
  }
  if (what === '/me') {
    // Leaving erases you: your results and your name. The last one out takes the group with them.
    const empty = 'NOT EXISTS (SELECT 1 FROM members WHERE group_id = ?)';
    await db.batch([
      ...erase(db, member.id, groupId, now),
      db.prepare(`DELETE FROM codes WHERE group_id = ? AND ${empty}`).bind(groupId, groupId),
      db.prepare(`DELETE FROM groups WHERE id = ? AND ${empty}`).bind(groupId, groupId),
    ]);
    return [200, { ok: true }];
  }
  if (other) {
    // Only the keeper may remove someone else: whoever started the group or, once they have
    // left, whoever has been in it longest (first by join time, as the week lists them). The
    // one removed is erased as if they had left, and their phone is told the group is gone.
    if (other === member.id) refuse(400, 'To leave, leave', 'bad-request');
    const keeper = await db.prepare('SELECT id FROM members WHERE group_id = ? ORDER BY joined_at, rowid LIMIT 1').bind(groupId).first();
    if (!keeper || keeper.id !== member.id) refuse(403, 'Only the keeper can remove someone', 'not-keeper');
    if (!await db.prepare('SELECT 1 AS here FROM members WHERE id = ? AND group_id = ?').bind(other, groupId).first()) refuse(404, 'No such person', 'no-member');
    await db.batch(erase(db, other, groupId, now));
    return [200, { ok: true }];
  }
  if (what === '/code') {
    // A code lasts a week from when it was made, and is never stretched. A fresh one
    // (New code) ends the old one at once; otherwise the live one, or a new one if it has ended.
    if (body.fresh === true) await db.prepare('DELETE FROM codes WHERE group_id = ?').bind(groupId).run();
    else {
      const live = await db.prepare('SELECT code, expires FROM codes WHERE group_id = ? AND expires > ? ORDER BY expires DESC').bind(groupId, now).first();
      if (live) return [200, { code: live.code, until: live.expires }];
    }
    const code = await newCode(db, groupId, now);
    if (!code) refuse(503, 'Try again', 'try-again');
    return [200, { code, until: now + CODE_DAYS * DAY }];
  }
  if (what === '/report') {
    // The group, or one person in it ({ member }). A copy of the names as they are, for whoever reads it.
    const names = (await db.prepare('SELECT id, name FROM members WHERE group_id = ? ORDER BY joined_at, rowid').bind(groupId).all()).results;
    let target = null;
    if (body.member !== undefined) {
      target = names.find(x => x.id === body.member && x.id !== member.id);
      if (!target) refuse(404, 'No such person', 'no-member');
    }
    await noteReport(env, {
      group: groupId, by: member.id, at: now, groupName: member.group_name, names: names.map(x => x.name),
      member: target ? target.id : null, memberName: target ? target.name : null,
    });
    return [202, { ok: true }];
  }
  // PUT /groups/:id/days/:day { results }: a day the group doesn't take is 400, and the
  // phone may count it as sent; a result that fails the check is 422, and the phone keeps
  // it. Otherwise merged game by game, the first result recorded standing.
  if (!dayTaken(day, member.since, now)) refuse(400, 'Not a day this group takes', 'bad-day');
  const sent = body.results;
  if (!sent || typeof sent !== 'object' || Array.isArray(sent) || !Object.keys(sent).length) refuse(422, 'results: { game: result }', 'bad-result');
  const checked = [];
  for (const [game, r] of Object.entries(sent)) {
    const ok = checkResult(game, r);
    if (!ok) refuse(422, `Not a result for ${String(game).slice(0, 20)}`, 'bad-result');
    checked.push([game, ok]);
  }
  const saved = await db.batch(checked.map(([game, { g, ...score }]) => db.prepare(
    'INSERT OR IGNORE INTO results (member_id, day, game, g, score) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM members WHERE id = ?)'
  ).bind(member.id, day, game, g, Object.keys(score).length ? JSON.stringify(score) : null, member.id)));
  const added = saved.reduce((n, s) => n + ((s.meta && s.meta.changes) || 0), 0);
  // The group's version goes up only when something was added.
  if (added) await db.prepare('UPDATE groups SET version = version + 1, active = ? WHERE id = ?').bind(now, groupId).run();
  const games = (await db.prepare('SELECT game FROM results WHERE member_id = ? AND day = ?').bind(member.id, day).all()).results.map(r => r.game);
  return [200, { day, games: GAMES.filter(x => games.includes(x)) }];
}

// Groups' housekeeping (the daily Cron Trigger), by the clock it is given.
async function housekeeping(db, now) {
  const oldDay = addDays(dateKey(now), -KEEP_DAYS), idle = now - IDLE_DAYS * DAY;
  const idleGroups = 'SELECT id FROM groups WHERE active < ?';
  await db.batch([
    // Results older than 35 days.
    db.prepare('DELETE FROM results WHERE day < ?').bind(oldDay),
    // Groups nobody has opened or sent to in 90 days, with everything in them.
    db.prepare(`DELETE FROM results WHERE member_id IN (SELECT id FROM members WHERE group_id IN (${idleGroups}))`).bind(idle),
    db.prepare(`DELETE FROM members WHERE group_id IN (${idleGroups})`).bind(idle),
    db.prepare(`DELETE FROM codes WHERE group_id IN (${idleGroups})`).bind(idle),
    db.prepare('DELETE FROM groups WHERE active < ?').bind(idle),
    // Anything left behind by a change that crossed another (an hour's grace for a group being made).
    db.prepare('DELETE FROM groups WHERE created < ? AND id NOT IN (SELECT group_id FROM members)').bind(now - HOUR),
    db.prepare('DELETE FROM members WHERE group_id NOT IN (SELECT id FROM groups)'),
    db.prepare('DELETE FROM results WHERE member_id NOT IN (SELECT id FROM members)'),
    // Codes that have run out, or whose group is gone.
    db.prepare('DELETE FROM codes WHERE expires <= ? OR group_id NOT IN (SELECT id FROM groups)').bind(now),
    // The hashed network stubs and counts, after about a day.
    db.prepare('DELETE FROM guesses WHERE since <= ?').bind(now - DAY),
    db.prepare('DELETE FROM counts WHERE since <= ?').bind(now - DAY),
    // Reports, once they have had a month to be read.
    db.prepare('DELETE FROM reports WHERE at < ?').bind(now - REPORT_DAYS * DAY),
  ]);
}

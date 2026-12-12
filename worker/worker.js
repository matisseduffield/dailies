// Dailies on the web: Cloudflare Workers named `dailies`, `slugle` and `ladder`
// (the old addresses, so old links still work) run this same script.
//
//   GET  /, /slugle/, ...      the pages, served from the public dailies-releases
//                              repo, where every release publishes web/
//   GET  /slugle, ...          on to /slugle/ (the short link a share carries)
//   GET  /app                  the app's store page (App Store on an iPhone or iPad, else Google Play)
//   GET  /now                  the time, and the time zone of the connection
//   GET  /g/CODE               a group's invite link: on to the home page, which offers to join
//   GET  /.well-known/...      so the apps open invite links themselves
//   *    /api/...              Groups (docs/groups-api.md), with a D1 database bound as DB
//   *    /api/account/...      optional accounts (docs/accounts.md), in the same database
//   POST /api/oops             an error report from the app (see "Error reports" at the end)
//   scheduled                  the daily Cron Trigger: Groups' housekeeping, and the day's error email
//
// The games are static pages that run entirely in the browser, so this mostly
// passes files through with the right types. It also tells the time, so a phone's
// clock can't bring tomorrow's puzzle early (see web/clock.js): each page carries
// a reading. Only `dailies` has the database; on the others /api answers 503
// ("can't reach") and everything else is as it was. Deployed by hand (see
// docs/groups-server.md). One file, as it is deployed without bundling.

const WEB = 'https://raw.githubusercontent.com/matisseduffield/dailies-releases/main/web/';
// The app comes only from the stores; old links to /app go to its store page.
const APP_STORE = 'https://apps.apple.com/app/id6833403020';
const PLAY = 'https://play.google.com/store/apps/details?id=com.matisseduffield.ladder';
const storePage = request => (/iPhone|iPad|iPod/.test(request.headers?.get?.('User-Agent') || '') ? APP_STORE : PLAY);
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
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/oops' && request.method === 'POST') return oopsReport(request, env);
    if (url.pathname.startsWith('/api/')) return groupsApi(request, env, url, ctx);
    if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: HEADERS });
    if (url.pathname === '/app') return new Response(null, { status: 302, headers: { Location: storePage(request), 'Cache-Control': 'no-store', ...HEADERS } });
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
      let html = (await res.text()).replace('</head>', `<script>var serverClock=${reading(request)}</script></head>`);
      // An invite (/g/CODE lands here as ?join=CODE): the card a chat app draws for it names the group.
      const join = file === 'index.html' && /^[A-Za-z]{4}$/.test(url.searchParams.get('join') || '') ? url.searchParams.get('join') : '';
      const title = join ? await previewTitle(env, join, request) : '';
      if (title) html = html.replace(OG_TITLE, (all, before, after) => before + title + after);
      return new Response(html, { headers: { 'Content-Type': TYPES.html, 'Cache-Control': 'no-cache', ...HEADERS } });
    }
    const cache = version || file.endsWith('.woff2') ? 'public, max-age=604800' : 'public, max-age=60';
    return new Response(res.body, { headers: { 'Content-Type': TYPES[file.split('.').pop()], 'Cache-Control': cache, ...HEADERS } });
  },

  // Groups' housekeeping, once a day. Everything goes by age, so a missed run only
  // means things go a day later, never that they stay.
  async scheduled(event, env) {
    if (!env || !env.DB) return;
    // Yesterday's error reports from every app go out first, so a fault below can't hold them up.
    await oopsMail(env, Date.now());
    await oopsTidy(env);
    try { await housekeeping(env.DB, Date.now()); } catch (e) { await oopsServer(env, null, e, 'nightly'); throw e; }
    // Accounts' tables come with their own migration; until it has run there is nothing to tidy.
    try { await accountHousekeeping(env.DB, Date.now()); } catch {}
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
// the iPhone app's (app://dailies), and Pencil's iPhone app (app://pencil) for accounts. Nothing else, a computer's own test server included (the stand-in,
// scripts/groups-mock.mjs, serves the pages itself). Nothing rides on cookies, so
// credentials are never allowed; an origin not here gets no CORS headers at all.
const ORIGINS = /^(?:https:\/\/dailies\.teloone\.au|https:\/\/appassets\.androidplatform\.net|app:\/\/(?:dailies|pencil))$/;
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
async function readBody(request, max = MAX_BODY) {
  const said = Number(request.headers.get('Content-Length'));
  if (said > max) refuse(413, 'Too long', 'too-long');
  if (!request.body) return {};
  const reader = request.body.getReader(), parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { try { await reader.cancel(); } catch {} refuse(413, 'Too long', 'too-long'); }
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

async function groupsApi(request, env, url, ctx) {
  const cors = corsFor(request.headers.get('Origin'));
  const reply = (status, data, extra = {}) =>
    new Response(status === 304 ? null : JSON.stringify(data), { status, headers: { ...API_HEADERS, ...cors, ...extra } });
  if (request.method === 'OPTIONS') {
    return cors['Access-Control-Allow-Origin'] ? new Response(null, { status: 204, headers: { ...HEADERS, ...cors } }) : reply(403, { error: 'Not allowed', code: 'not-allowed' });
  }
  try {
    if (!env || !env.DB) refuse(503, 'Try again', 'try-again');
    const account = url.pathname === '/api/account' || url.pathname.startsWith('/api/account/');
    const body = await readBody(request, account ? Math.max(SAVE_MAX, ...Object.values(SAVE_MAX_FOR)) + 1024 : MAX_BODY);
    const [status, data, extra] = await (account ? accountApi : api)(request, env, url, body, Date.now());
    return reply(status, data, extra);
  } catch (e) {
    if (e instanceof Refusal) return reply(e.status, { error: e.message, code: e.code });
    // Kept as an error report (the error itself, not the request: see "Error reports").
    if (env && env.DB) oopsServer(env, ctx, e, url.pathname);
    // Nothing about the request is logged: the pages read a 5xx as "can't reach" and try again later.
    return reply(503, { error: 'Try again', code: 'try-again' });
  }
}

// What a chat app shows beside an invite link: the home page's own picture and line, with the group's
// name in the title. The code is looked up as GET /api/code is, so a miss counts as a wrong guess
// and a network that has guessed too often learns nothing here either. '' leaves the page as it is.
const OG_TITLE = /(<meta property="og:title" content=")[^"]*(">)/;
const attr = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
async function previewTitle(env, code, request) {
  try {
    if (!env || !env.DB) return '';
    const g = await findCode(env.DB, code, await network(request, env), Date.now());
    return g && g.name ? attr(`Join ${g.name} on Dailies`) : '';
  } catch { return ''; }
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

// ======================================================================
// Accounts: optional. Signing in keeps a copy of an app's saved data (for
// Dailies, what the pages keep on the phone) so it comes back on another phone
// or after a reinstall. docs/accounts.md says what is kept and for how long.
//
// A Telo One account, not a Dailies one: one account per person, with a saved
// copy for each app under it, so other apps can sign in to the same account
// later. Three ways in, none with a password: a 6-digit code by email, Sign in
// with Apple and Sign in with Google (the apps sign in themselves and send the
// provider's ID token, which is checked here against the provider's own keys).
// ======================================================================

const SAVE_MAX = 256 * 1024; // one app's saved copy
// Pencil's copy is every round ever played, so it gets more room (D1 holds up to 2 MB a value).
// Dailies' is every day played in all ten games, about 2 KB for a day of all ten: 256 KB would
// be full in four months of playing every day, and every save after that refused.
const SAVE_MAX_FOR = { pencil: 1024 * 1024, dailies: 1024 * 1024 };
const saveMax = app => SAVE_MAX_FOR[app] || SAVE_MAX;
const APPS = /^(dailies|muster|tally|pencil)$/;
// The name a code email goes out under, by the app that asked for it.
const APP_NAMES = { dailies: 'Dailies', muster: 'Muster', tally: 'Tally', pencil: 'Pencil' };
const APP_COLOURS = { dailies: '#2C53C4', pencil: '#C9551C' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAIL_CODE_MINUTES = 10;
const MAIL_TRIES = 5; // wrong codes before a code is used up
const MAILS_PER_ADDRESS = 5; // codes sent to one address an hour
const MAILS_PER_NETWORK = 20; // codes sent from one network an hour
const SIGN_INS = 30; // sign-ins from one network an hour
const SESSION_DAYS = 365; // a session unused this long is ended
const ACCOUNT_DAYS = 730; // an account unused this long is deleted, with its copies
const TOKEN = /^Bearer ([A-Za-z0-9_-]{43})$/;
const MAIL_FROM = 'Dailies <no-reply@teloone.au>';

const cleanEmail = s => (typeof s === 'string' ? s.trim().toLowerCase() : '');
const codeHash = (email, code) => sha256(`telo one sign-in ${email}.${code}`);
const tokenHash = token => sha256(`telo one session ${token}`);
// Six digits, each as likely as the next.
function sixDigits() {
  let code = '';
  while (code.length < 6) for (const b of crypto.getRandomValues(new Uint8Array(8))) if (b < 250 && code.length < 6) code += String(b % 10);
  return code;
}

// ---- the providers' ID tokens ----
// Their keys are fetched when needed and kept for an hour in this Worker.
const KEYS = {
  apple: { url: 'https://appleid.apple.com/auth/keys', issuers: ['https://appleid.apple.com'] },
  google: { url: 'https://www.googleapis.com/oauth2/v3/certs', issuers: ['https://accounts.google.com', 'accounts.google.com'] },
};
const keyCache = {};
async function providerKeys(provider, fetcher = fetch) {
  const c = keyCache[provider];
  if (c && c.until > Date.now()) return c.keys;
  const res = await fetcher(KEYS[provider].url);
  if (!res.ok) refuse(503, 'Try again', 'try-again');
  const { keys } = await res.json();
  keyCache[provider] = { keys, until: Date.now() + HOUR };
  return keys;
}
const b64url = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
// The token's claims if it is signed by the provider, for us, current, and (Apple)
// carries our nonce. Otherwise a 401.
async function checkIdToken(provider, token, audiences, { nonce, now, keys }) {
  const bad = () => refuse(401, 'Sign-in not accepted', 'bad-token');
  if (typeof token !== 'string' || token.length > 4096) bad();
  const parts = token.split('.');
  if (parts.length !== 3) bad();
  let head, claims;
  try { head = JSON.parse(new TextDecoder().decode(b64url(parts[0]))); claims = JSON.parse(new TextDecoder().decode(b64url(parts[1]))); } catch { bad(); }
  if (head.alg !== 'RS256') bad();
  const jwk = (keys || await providerKeys(provider)).find(k => k.kid === head.kid);
  if (!jwk) bad();
  const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64url(parts[2]), new TextEncoder().encode(parts[0] + '.' + parts[1]));
  if (!ok) bad();
  const auds = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!KEYS[provider].issuers.includes(claims.iss) || !auds.some(a => audiences.includes(a))) bad();
  if (typeof claims.exp !== 'number' || claims.exp * 1000 < now - 5 * MINUTE) bad();
  if (typeof claims.sub !== 'string' || !claims.sub) bad();
  // Apple: the app sends the nonce it asked with, and Apple signs its hash.
  if (provider === 'apple' && (typeof nonce !== 'string' || claims.nonce !== await sha256(nonce))) bad();
  return claims;
}
const verified = c => c.email_verified === true || c.email_verified === 'true';

// ---- accounts and sessions ----
// The account a way in leads to: the one it has led to before; else, for an
// address the provider vouches for, the account that already has that address
// (so email and Google with the same address are one account); else a new one.
async function accountFor(db, provider, subject, email, now) {
  const seen = await db.prepare('SELECT account_id FROM logins WHERE provider = ? AND subject = ?').bind(provider, subject).first();
  let id = seen && seen.account_id;
  if (!id && email) {
    const same = await db.prepare('SELECT id FROM accounts WHERE email = ? ORDER BY created LIMIT 1').bind(email).first();
    id = same && same.id;
  }
  const fresh = !id;
  if (fresh) id = randomId(16);
  await db.batch([
    ...(fresh ? [db.prepare('INSERT INTO accounts (id, email, created, seen) VALUES (?, ?, ?, ?)').bind(id, email || '', now, now)] : []),
    db.prepare('INSERT OR IGNORE INTO logins (provider, subject, account_id) VALUES (?, ?, ?)').bind(provider, subject, id),
    db.prepare("UPDATE accounts SET seen = ?, email = CASE WHEN email = '' THEN ? ELSE email END WHERE id = ?").bind(now, email || '', id),
  ]);
  return id;
}
async function startSession(db, accountId, via, now) {
  const token = randomId(43);
  await db.prepare('INSERT INTO sessions (hash, account_id, via, created, seen) VALUES (?, ?, ?, ?, ?)').bind(await tokenHash(token), accountId, via, now, now).run();
  const acc = await db.prepare('SELECT email FROM accounts WHERE id = ?').bind(accountId).first();
  return { token, email: acc ? acc.email : '', via };
}
// The signed-in account, or a 401.
async function signedIn(db, request, now) {
  const m = TOKEN.exec(request.headers.get('Authorization') || '');
  if (!m) refuse(401, 'Sign in', 'signed-out');
  const hash = await tokenHash(m[1]);
  const s = await db.prepare('SELECT s.account_id, s.via, s.seen, a.email, a.created FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.hash = ?').bind(hash).first();
  if (!s || s.seen < now - SESSION_DAYS * DAY) refuse(401, 'Sign in', 'signed-out');
  // Marked as used at most once an hour, so reading doesn't always write.
  if (s.seen < now - HOUR) {
    await db.batch([
      db.prepare('UPDATE sessions SET seen = ? WHERE hash = ?').bind(now, hash),
      db.prepare('UPDATE accounts SET seen = ? WHERE id = ?').bind(now, s.account_id),
    ]);
  }
  return { id: s.account_id, via: s.via, email: s.email, created: s.created, hash };
}
const audiencesOf = (env, name) => String((env && env[name]) || '').split(',').map(x => x.trim()).filter(Boolean);

// The code goes out through Resend (RESEND_API_KEY, a Worker secret, never in this
// repository), from MAIL_FROM (a var: a sender on a domain verified in Resend). Its free
// plan sends 100 a day: past that, email sign-in says it is busy and Apple and Google,
// which cost nothing, still work.
async function sendCode(env, email, code, app = 'dailies') {
  if (!env.RESEND_API_KEY) refuse(503, 'Email sign-in is not available', 'no-mail');
  const name = APP_NAMES[app] || APP_NAMES.dailies, colour = APP_COLOURS[app] || APP_COLOURS.dailies;
  // The sender's address from MAIL_FROM, under the asking app's name.
  const address = (/<([^>]+)>/.exec(env.MAIL_FROM || MAIL_FROM) || [])[1] || String(env.MAIL_FROM || MAIL_FROM).trim();
  const text = `Your ${name} sign-in code is ${code}\n\nIt works for ${MAIL_CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.\n\n${name}, by Telo One`;
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:420px;margin:0 auto;padding:24px;color:#17181B">` +
    `<p style="font-size:16px;margin:0 0 16px">Your ${name} sign-in code is</p>` +
    `<p style="font-size:34px;font-weight:600;letter-spacing:6px;margin:0 0 16px;color:${colour}">${code}</p>` +
    `<p style="font-size:14px;color:#5F6168;margin:0">It works for ${MAIL_CODE_MINUTES} minutes. If you didn't ask for it, you can ignore this email.</p></div>`;
  let res;
  try {
    res = await (env.MAIL_FETCH || fetch)('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `${name} <${address}>`, to: [email], subject: `${code} is your ${name} code`, text, html }),
    });
  } catch { refuse(503, 'Try again', 'try-again'); }
  if (res.status === 429) refuse(503, 'Email sign-in is busy', 'no-mail');
  if (!res.ok) refuse(503, 'Try again', 'try-again');
}

async function accountApi(request, env, url, body, now) {
  const db = env.DB, p = url.pathname.replace(/^\/api\/account/, '') || '/', method = request.method;
  let m;
  if (p === '/email') {
    if (method !== 'POST') NOT_ALLOWED();
    const email = cleanEmail(body.email);
    if (email.length > 254 || !EMAIL.test(email)) refuse(400, 'Not an email address', 'email');
    await limit(db, 'mailnet', await network(request, env), HOUR, MAILS_PER_NETWORK, now);
    await limit(db, 'mail', await sha256('mail ' + email), HOUR, MAILS_PER_ADDRESS, now);
    const code = sixDigits();
    await db.prepare('INSERT INTO mail_codes (email, hash, expires, tries) VALUES (?, ?, ?, 0) ON CONFLICT(email) DO UPDATE SET hash = excluded.hash, expires = excluded.expires, tries = 0')
      .bind(email, await codeHash(email, code), now + MAIL_CODE_MINUTES * MINUTE).run();
    await sendCode(env, email, code, APPS.test(String(body.app || '')) ? body.app : 'dailies');
    return [200, { sent: true }];
  }
  if (p === '/email/verify') {
    if (method !== 'POST') NOT_ALLOWED();
    const email = cleanEmail(body.email), code = String(body.code || '');
    if (!EMAIL.test(email) || !/^\d{6}$/.test(code)) refuse(400, 'That code isn’t right', 'code');
    await limit(db, 'signin', await network(request, env), HOUR, SIGN_INS, now);
    const row = await db.prepare('SELECT hash, expires, tries FROM mail_codes WHERE email = ?').bind(email).first();
    if (!row || row.expires <= now || row.tries >= MAIL_TRIES) refuse(400, 'That code has run out', 'expired');
    if (!sameHash(row.hash, await codeHash(email, code))) {
      await db.prepare('UPDATE mail_codes SET tries = tries + 1 WHERE email = ?').bind(email).run();
      refuse(400, 'That code isn’t right', 'code');
    }
    await db.prepare('DELETE FROM mail_codes WHERE email = ?').bind(email).run();
    const id = await accountFor(db, 'email', email, email, now);
    return [200, await startSession(db, id, 'email', now)];
  }
  if ((m = /^\/(apple|google)$/.exec(p))) {
    if (method !== 'POST') NOT_ALLOWED();
    const provider = m[1];
    const auds = audiencesOf(env, provider === 'apple' ? 'APPLE_AUDIENCES' : 'GOOGLE_AUDIENCES');
    if (!auds.length) refuse(503, 'Not available', 'unavailable');
    await limit(db, 'signin', await network(request, env), HOUR, SIGN_INS, now);
    const claims = await checkIdToken(provider, body.idToken, auds, { nonce: body.nonce, now, keys: env.TEST_KEYS && env.TEST_KEYS[provider] });
    const email = claims.email && verified(claims) ? cleanEmail(claims.email) : '';
    // Apple's private relay addresses are only for that app's mail: never matched to another account.
    const match = provider === 'apple' && /@privaterelay\.appleid\.com$/.test(email) ? '' : email;
    const id = await accountFor(db, provider, claims.sub, match, now);
    if (!match && email) await db.prepare("UPDATE accounts SET email = ? WHERE id = ? AND email = ''").bind(email, id).run();
    return [200, await startSession(db, id, provider, now)];
  }
  if (p === '/') {
    const me = await signedIn(db, request, now);
    if (method === 'GET') {
      const apps = (await db.prepare('SELECT app, updated FROM saves WHERE account_id = ?').bind(me.id).all()).results;
      return [200, { email: me.email, via: me.via, created: me.created, apps }];
    }
    if (method === 'DELETE') {
      // Everything, at once: the account, every way in, every session and every saved copy.
      await db.batch([
        db.prepare('DELETE FROM saves WHERE account_id = ?').bind(me.id),
        db.prepare('DELETE FROM sessions WHERE account_id = ?').bind(me.id),
        db.prepare('DELETE FROM logins WHERE account_id = ?').bind(me.id),
        db.prepare('DELETE FROM accounts WHERE id = ?').bind(me.id),
      ]);
      return [200, { deleted: true }];
    }
    NOT_ALLOWED();
  }
  if (p === '/signout') {
    if (method !== 'POST') NOT_ALLOWED();
    const me = await signedIn(db, request, now);
    await db.prepare('DELETE FROM sessions WHERE hash = ?').bind(me.hash).run();
    return [200, { signedOut: true }];
  }
  if ((m = /^\/data\/([a-z]+)$/.exec(p))) {
    const app = m[1];
    if (!APPS.test(app)) refuse(404, 'No such app', 'no-app');
    const me = await signedIn(db, request, now);
    if (method === 'GET') {
      const row = await db.prepare('SELECT data, updated FROM saves WHERE account_id = ? AND app = ?').bind(me.id, app).first();
      let data = {};
      try { data = row ? JSON.parse(row.data) : {}; } catch {}
      return [200, { data, updated: row ? row.updated : 0 }];
    }
    if (method === 'PUT') {
      const data = body.data;
      if (!data || typeof data !== 'object' || Array.isArray(data)) refuse(400, 'Nothing to save', 'bad-request');
      for (const [k, v] of Object.entries(data)) if (typeof v !== 'string' || k.length > 100) refuse(400, 'Not saved', 'bad-request');
      const text = JSON.stringify(data);
      if (text.length > saveMax(app)) refuse(413, 'Too long', 'too-long');
      // One statement and no counter: a copy the same as the one kept writes nothing at all.
      // (A rate counter would write a row of its own on every save, even a refused one.)
      const r = await db.prepare('INSERT INTO saves (account_id, app, data, updated) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, app) DO UPDATE SET data = excluded.data, updated = excluded.updated WHERE saves.data IS NOT excluded.data')
        .bind(me.id, app, text, now).run();
      return [200, { updated: now, same: !(r && r.meta && r.meta.changes) }];
    }
    NOT_ALLOWED();
  }
  refuse(404, 'Not found', 'not-found');
}

// Accounts' housekeeping, with Groups' (the daily Cron Trigger).
async function accountHousekeeping(db, now) {
  const old = now - ACCOUNT_DAYS * DAY, idle = 'SELECT id FROM accounts WHERE seen < ?';
  await db.batch([
    db.prepare('DELETE FROM mail_codes WHERE expires <= ?').bind(now),
    db.prepare('DELETE FROM sessions WHERE seen < ?').bind(now - SESSION_DAYS * DAY),
    db.prepare(`DELETE FROM saves WHERE account_id IN (${idle})`).bind(old),
    db.prepare(`DELETE FROM sessions WHERE account_id IN (${idle})`).bind(old),
    db.prepare(`DELETE FROM logins WHERE account_id IN (${idle})`).bind(old),
    db.prepare('DELETE FROM accounts WHERE seen < ?').bind(old),
  ]);
}
export { checkIdToken, accountHousekeeping };

// ---- Error reports --------------------------------------------------------------------------------------------
// POST /api/oops: the app's error reports (web/oops.js sends them as text/plain with no-cors, so no CORS is needed;
// platform is i, a or w: iPhone, Android or website),
// and anything that breaks in this Worker itself. One row per distinct error (table `oops`): how many times, first
// and last seen. No IP address, names, links or ids are kept: they're blanked by the app and again here.
// D1 writes are shared by every app on the account, so this can't flood them: the table holds at most OOPS_ROWS
// errors, a known error is written again at most once per OOPS_EVERY per server copy (the times in between are
// added up in memory and written then), and one server copy writes at most OOPS_HOURLY times an hour.
// The daily email of what broke is sent by the dailies Worker. Rows not seen for OOPS_KEEP_DAYS are deleted.
const OOPS_ROWS = 1000;
const OOPS_EVERY = 10 * 60 * 1000;
const OOPS_HOURLY = 30;
const OOPS_KEEP_DAYS = 30;
const OOPS_NOISE = /Failed to fetch|Load failed|NetworkError|network connection|Internet connection|offline|AbortError|aborted|ResizeObserver loop|^Script error\.?$/i;
const oopsState = { hour: 0, writes: 0, keys: new Map() };

function oopsClean(s, n) {
  return String(s == null ? '' : s).slice(0, n * 4)
    .replace(/(?:https?|app|file):\/\/[^\/\s)]*/g, '')
    .replace(/[?#][^\s)'":]*/g, '')
    .replace(/\/([gj])\/[^\/\s):]+/g, '/$1/~')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '~@~')
    .replace(/[\w-]{12,}/g, function (w) { return /\d/.test(w) ? '~' : w; })
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, '')
    .slice(0, n);
}

// Quoted text in a message (or the message at the top of a stack) can be what someone typed: blanked.
const oopsQuotes = s => s.replace(/(["'`])([^"'`\n]{25,}|[^"'`\n]*\s[^"'`\n]*)\1/g, '$1~$1');

// Keep one error: side is 'app' or 'server'. Never throws.
async function oopsKeep(env, side, r) {
  try {
    if (!env.DB) return;
    const message = oopsQuotes(oopsClean(r.message, 300).replace(/\d{5,}/g, '#'));
    if (!message || OOPS_NOISE.test(message)) return;
    const row = {
      side, message,
      stack: oopsQuotes(oopsClean(r.stack, 800).replace(/(^|[^:\d])\d{5,}/g, '$1#')),
      place: oopsClean(r.place, 80),
      platform: { i: 'ios', a: 'android', w: 'web', server: 'server' }[r.platform] || 'web',
      version: String(r.version || '').replace(/[^\w.-]/g, '').slice(0, 20),
    };
    const top = (row.stack.split('\n').find(l => /:\d+/.test(l)) || '').trim();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode([side, row.platform, row.version, row.message, top].join('|')));
    const key = [...new Uint8Array(digest).slice(0, 10)].map(b => b.toString(16).padStart(2, '0')).join('');
    const now = Date.now(), hour = Math.floor(now / 3600000);
    const k = oopsState.keys.get(key) || { at: 0, n: 0 };
    k.n++;
    oopsState.keys.set(key, k);
    if (oopsState.keys.size > 500) { oopsState.keys.clear(); oopsState.keys.set(key, k); }
    if (now - k.at < OOPS_EVERY) return;
    if (oopsState.hour !== hour) { oopsState.hour = hour; oopsState.writes = 0; }
    if (oopsState.writes >= OOPS_HOURLY) return;
    oopsState.writes++;
    const n = k.n;
    k.at = now; k.n = 0;
    await env.DB.prepare(
      'INSERT INTO oops (key, side, platform, version, place, message, stack, count, first_at, last_at) ' +
      'SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9 WHERE EXISTS (SELECT 1 FROM oops WHERE key = ?1) OR (SELECT COUNT(*) FROM oops) < ?10 ' +
      'ON CONFLICT(key) DO UPDATE SET count = count + excluded.count, last_at = excluded.last_at')
      .bind(key, side, row.platform, row.version, row.place, row.message, row.stack, n, now, OOPS_ROWS).run();
  } catch (e) { /* reporting must never break the app */ }
}

// The app's report: always answers 204, whatever it sent.
async function oopsReport(request, env) {
  try {
    const text = await request.text();
    if (text.length <= 8192) {
      const r = JSON.parse(text);
      if (r && typeof r === 'object') await oopsKeep(env, 'app', r);
    }
  } catch (e) { /* not a report */ }
  return new Response(null, { status: 204, headers: { 'access-control-allow-origin': '*' } });
}

// This Worker's own error, from a catch that answers 500 or a nightly job that failed.
function oopsServer(env, ctx, e, place) {
  const p = oopsKeep(env, 'server', { message: (e && (e.name ? e.name + ': ' : '') + e.message) || String(e), stack: e && e.stack, place, platform: 'server' });
  if (ctx && ctx.waitUntil) ctx.waitUntil(p);
  return p;
}

// Nightly: forget errors not seen for a while.
async function oopsTidy(env) {
  try { await env.DB.prepare('DELETE FROM oops WHERE last_at < ?').bind(Date.now() - OOPS_KEEP_DAYS * 86400000).run(); } catch (e) { /* no table yet */ }
}

// The daily email of what broke, in every app: each app's server keeps its own `oops` table, and this Worker can
// read the others' (MUSTER_DB, TALLY_DB and PENCIL_DB in wrangler.toml, only ever read). Sent through Resend to
// OOPS_TO (a Worker secret, so the address is never in this repository), only on a day something broke: one email
// a day at most, well inside Resend's free 100 a day that the sign-in codes share.
const OOPS_APPS = [['Dailies', 'DB'], ['Muster', 'MUSTER_DB'], ['Tally', 'TALLY_DB'], ['Pencil', 'PENCIL_DB']];
const OOPS_SHOWN = 12;
const oopsEsc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

async function oopsRead(env, since) {
  const found = [];
  for (const [app, binding] of OOPS_APPS) {
    const db = env[binding];
    if (!db) continue;
    try {
      const { results } = await db.prepare(
        'SELECT side, platform, version, place, message, stack, count, first_at, last_at FROM oops WHERE last_at >= ? ORDER BY count DESC LIMIT ?'
      ).bind(since, OOPS_SHOWN).all();
      if (results.length) found.push({ app, rows: results });
    } catch (e) { /* that app's table isn't there yet */ }
  }
  return found;
}

function oopsLetter(found, since) {
  const total = found.reduce((n, a) => n + a.rows.length, 0);
  const subject = `${total} error${total === 1 ? '' : 's'} in ${found.map(a => a.app).join(', ')}`;
  const line = r => `${r.side === 'server' ? 'Server' : { ios: 'iPhone', android: 'Android', web: 'Website' }[r.platform] || r.platform}` +
    `${r.version ? ' ' + r.version : ''}${r.place ? ', ' + r.place : ''}: ${r.count} time${r.count === 1 ? '' : 's'}${r.first_at >= since ? ', new' : ''}`;
  const top = r => (r.stack.split('\n').find(l => /:\d+/.test(l)) || '').trim();
  const text = found.map(a => `${a.app}\n` + a.rows.map(r => `- ${r.message}\n  ${line(r)}${top(r) ? '\n  ' + top(r) : ''}`).join('\n')).join('\n\n') +
    '\n\nFrom the last 24 hours. Each app\'s server keeps its own list for 30 days (table oops).';
  const html = `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:20px;color:#17181B;font-size:14px">` +
    found.map(a => `<h3 style="font-size:16px;margin:16px 0 8px">${a.app}</h3>` + a.rows.map(r =>
      `<p style="margin:0 0 12px"><b>${oopsEsc(r.message)}</b><br><span style="color:#5F6168">${oopsEsc(line(r))}</span>` +
      (top(r) ? `<br><code style="font-size:12px;color:#5F6168">${oopsEsc(top(r))}</code>` : '') + '</p>').join('')).join('') +
    `<p style="color:#5F6168;font-size:12px;margin-top:20px">From the last 24 hours. Each app's server keeps its own list for 30 days (table oops).</p></div>`;
  return { subject, text, html };
}

async function oopsMail(env, now) {
  try {
    if (!env.RESEND_API_KEY || !env.OOPS_TO) return;
    const since = now - 24 * 3600000;
    const found = await oopsRead(env, since);
    if (!found.length) return;
    const { subject, text, html } = oopsLetter(found, since);
    const address = (/<([^>]+)>/.exec(env.MAIL_FROM || MAIL_FROM) || [])[1] || String(env.MAIL_FROM || MAIL_FROM).trim();
    await (env.MAIL_FETCH || fetch)('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: `Telo One <${address}>`, to: [env.OOPS_TO], subject, text, html }),
    });
  } catch (e) { /* tomorrow's email will carry it */ }
}

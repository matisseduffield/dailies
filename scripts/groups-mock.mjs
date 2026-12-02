#!/usr/bin/env node
// A stand-in for the Groups server (docs/groups-api.md), for trying the feature on this
// computer. It keeps everything in memory, serves web/ beside the API, and listens on
// 127.0.0.1 only. It is not the real server: that is worker/worker.js with a database.
// This one answers as that one does, refusals and their codes included, and a test
// (tests/worker-groups.test.js) holds the two to the same answers.
//
//   node scripts/groups-mock.mjs [--port 5207] [--today 2026-12-03] [--empty] [--cors]
//
// It starts with two invented groups (first names only) and a week of their results, so
// the screens look lived in. SEED_PHONE below is the phone that is in both, for a test
// that wants to open the app already in them (see the screenshots script). --empty starts
// with no groups at all.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// The pages' own rules for a game's result (ranges, and the grade agreeing with them).
const Groups = createRequire(import.meta.url)('../web/groups.js');
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const GAMES = 10;
const MAX_MEMBERS = 20;
const NAME_MAX = 24;
const GROUP_MAX = 40;
const MAX_BODY = 2048;
const LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
const CODE = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[A-Za-z0-9_-]{16}$/;
const DAY = 864e5;
const CODE_DAYS = 7;
const GUESSES = 10;
const RENAMES = 6;
const HOUR = 36e5;
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', woff2: 'font/woff2', json: 'application/json', png: 'image/png', txt: 'text/plain; charset=utf-8' };

// ---- the store, as the database's tables would hold it ----
// groups: id -> { id, name, version, created }
// members: id -> { id, group, name, hash (of the secret), since, at }
// days: `${member}|${day}` -> { game: result }
// codes: code -> { group, until }
// reports: [{ group, by, at, name, names, member, memberName }]
// guesses: who -> { n, since }; renames: group -> { n, since }
const db = { groups: new Map(), members: new Map(), days: new Map(), codes: new Map(), reports: [], guesses: new Map(), renames: new Map() };

const rand = n => crypto.randomBytes(n).toString('base64url').slice(0, n);
const hashOf = secret => crypto.createHash('sha256').update('dailies groups ' + secret).digest('hex');
const keyFor = ms => new Date(ms).toISOString().slice(0, 10);
const addDays = (key, n) => keyFor(Date.parse(key + 'T00:00:00Z') + n * DAY);

// The word filter, as Muster's server has it (muster/worker/worker.js): slurs and a few
// crude words are starred out of anything typed. Kept as hashes, so the words aren't here.
const BAD = new Set([336914794, 373809855, 919192496, 1372089695, 1584456691, 1825958011, 1937589700, 2090526271, 2235558830, 2285825857, 2307522440, 2491417249, 2505785029, 2758825305, 3114006918, 3168946342, 3573646226, 3656079069, 3691556361, 4010308924, 4064161250, 4137990222, 4146676842, 4183830597, 4203129625, 4253324943]);
const BAD_FLAT = new Set([336914794, 373809855, 641486548, 919192496, 958105440, 1372089695, 1584456691, 1631846163, 1825958011, 1937589700, 2090526271, 2235558830, 2307522440, 2491417249, 3114006918, 3168946342, 3573646226, 3691556361, 3739672974, 3990946575, 4010308924, 4035825995, 4137990222, 4146676842, 4253324943]);
const LOOKALIKE = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193); return h >>> 0; }
function isBad(word) {
  const bare = word.toLowerCase().replace(/^[^a-z0-9\$]+|[^a-z0-9$]+$/g, '');
  const read = one => bare.replace(/[013457\$!]/g, c => (c === '1' ? one : LOOKALIKE[c])).replace(/[^a-z]/g, '');
  const hit = (set, x) => x.length > 2 && (set.has(fnv(x)) || (x.endsWith('s') && set.has(fnv(x.slice(0, -1)))));
  return [read('i'), read('l')].some(w => hit(BAD, w) || (/(.)\1\1/.test(w) && (hit(BAD, w.replace(/(.)\1{2,}/g, '$1$1')) || hit(BAD_FLAT, w.replace(/(.)\1+/g, '$1')))));
}
// One line of ordinary text, at most `max` characters, crude words starred.
function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  const one = [...s.replace(/[\x00-\x1F\x7F\u2028\u2029<>]/g, ' ').replace(/\s+/g, ' ').trim()].slice(0, max).join('').trim();
  return one.replace(/\S+/g, w => (isBad(w) ? '***' : w));
}

function newCode(group, now) {
  for (let k = 0; k < 50; k++) {
    let code = '';
    for (const b of crypto.randomBytes(8)) if (b < 240 && code.length < 4) code += LETTERS[b % 20];
    const had = db.codes.get(code);
    if (code.length === 4 && (!had || had.until <= now)) { db.codes.set(code, { group, until: now + CODE_DAYS * DAY }); return code; }
  }
  return null;
}
const liveCode = (group, now) => [...db.codes].find(([, c]) => c.group === group && c.until > now);
const membersOf = group => [...db.members.values()].filter(m => m.group === group).sort((a, b) => a.at - b.at);
const touch = g => { g.version++; };
function addMember(group, name, since, fixed) {
  const id = fixed ? fixed.id : rand(16), secret = fixed ? fixed.secret : rand(32);
  db.members.set(id, { id, group, name, hash: hashOf(secret), since, at: Date.now() + db.members.size });
  return { id, secret };
}
function dropMember(m) {
  db.members.delete(m.id);
  for (const k of [...db.days.keys()]) if (k.startsWith(m.id + '|')) db.days.delete(k);
  if (!membersOf(m.group).length) {
    db.groups.delete(m.group);
    for (const [code, c] of [...db.codes]) if (c.group === m.group) db.codes.delete(code);
  }
}

// ---- seeding ----
// Fixed so a test can open the app already in these groups. Invented people.
export const SEED_PHONE = [
  { id: 'thursdaylot00001', name: 'Thursday lot', me: { id: 'samsamsamsamsam1', secret: 'seed-secret-sam-in-thursday-lot0' }, since: '2026-11-16', code: 'BXMT' },
  { id: 'familyfamily0001', name: 'Family', me: { id: 'samsamsamsamsam2', secret: 'seed-secret-sam-in-family-group0' }, since: '2026-11-16', code: 'QHRN' },
];
function seed(today) {
  const week = (() => { const d = new Date(today + 'T00:00:00Z'); return addDays(today, -((d.getUTCDay() + 6) % 7)); })();
  // A small seeded random, so the made-up week is the same every run.
  let a = 7;
  const rnd = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  // A made-up result on one game for a grade, as that game would score it.
  const fake = (game, g) => {
    const won = g > 0, clean = g === 2;
    const shuffle = list => { for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; } return list; };
    // The end of a list made to be what ends a game: swap in one that may.
    const endWith = (list, ok) => { if (!ok(list[list.length - 1])) { const i = list.findIndex(ok); if (i >= 0) [list[i], list[list.length - 1]] = [list[list.length - 1], list[i]]; } return list; };
    // A try that's closer the later it comes: more letters right in place, as real tries go.
    const row5 = (i, of) => { let s; do { s = Array.from({ length: 5 }, () => { const x = rnd(), near = (i + 1) / (of + 1); return x < near * 0.7 ? 2 : x < near * 0.7 + 0.3 ? 1 : 0; }).join(''); } while (s === '22222'); return s; };
    const r = {
      slugle: () => { const p = pick(4, 6), s = clean ? p : p + pick(1, 3), h = clean ? 0 : pick(0, 1), v = [...'s'.repeat(s)]; if (h) v[pick(0, s - 1)] = 'h'; return { w: 1, s, p, h, v: v.join('') }; },
      hunch: () => { const n = !won ? 6 : clean ? pick(2, 3) : pick(4, 6), rows = Array.from({ length: n }, (_, i) => row5(i, n)); if (won) rows[n - 1] = '22222'; return { w: +won, n, v: rows.join('') }; },
      sorted: () => {
        const m = !won ? 4 : clean ? 0 : pick(1, 3), s = won ? 4 : pick(0, 2);
        const v = endWith(shuffle([...shuffle(['0', '1', '2', '3']).slice(0, s), ...'x'.repeat(m)]), c => (won ? c !== 'x' : c === 'x'));
        return { w: +won, m, s, t: 4, v: v.join('') };
      },
      reach: () => { const p = clean || !won ? pick(3, 5) : pick(3, 4), n = !won ? pick(0, 3) : clean ? p : pick(p + 1, 5); return { w: +won, n, p, v: Array.from({ length: n }, () => '+-x/'[pick(0, 3)]).join('') }; },
      cluey: () => {
        const h = !won ? pick(1, 5) : clean ? 0 : pick(1, 4), v = [...'....#.....' + '..#..' + '.....' + '#....'];
        const cells = shuffle(v.map((c, i) => (c === '#' ? -1 : i)).filter(i => i >= 0));
        for (const i of cells.slice(0, Math.min(h, 4))) v[i] = rnd() < 0.6 ? 'c' : 'r';
        return { w: +won, h, t: pick(150, 900), v: v.join('') };
      },
      mend: () => { const u = !won && rnd() < 0.5 ? 1 : 0, l = !won ? 0 : clean ? 3 : pick(1, 2), used = won ? 24 - l : u ? pick(6, 18) : 24; return { w: +won, l, a: 24, e: 3, u, v: Array.from({ length: used }, () => { const x = rnd(); return x < 0.5 ? 2 : x < 0.92 ? 1 : 0; }).join('') }; },
      dated: () => { const l = !won ? 0 : clean ? 3 : pick(1, 2), n = won ? 7 : pick(3, 6); return { w: +won, n, t: 7, l, v: endWith(shuffle([...'1'.repeat(n), ...'0'.repeat(3 - l)]), c => (won || c === '0')).join('') }; },
      overland: () => { const b = pick(4, 6), n = !won ? b + 3 : clean ? b : b + pick(1, 3); return { w: +won, n, b, v: shuffle([...'2'.repeat(won ? b : pick(1, b - 1))].concat(Array.from({ length: n - (won ? b : 0) }, () => String(pick(0, 1)))).slice(0, n)).join('') }; },
      splice: () => {
        const c = !won ? 3 : clean ? 1 : pick(2, 3), // A check finds most links right, never none or all (all would have ended the game)
        part = () => { let s; do { s = Array.from({ length: 6 }, () => (rnd() < 0.62 ? 1 : 0)).join(''); } while (s === '111111' || (s.match(/1/g) || []).length < 2); return s; };
        const rows = Array.from({ length: c }, part); if (won) rows[c - 1] = '111111';
        return { w: +won, c, u: 0, v: rows.join('|') };
      },
      shunt: () => { const p = pick(10, 20); return { w: +won, n: !won ? pick(3, 9) : clean ? p : p + pick(1, 6), p, u: won ? 0 : 1, v: rnd() < 0.3 ? 'h' : '' }; },
    }[game]();
    const out = Groups.check(game, { g: game === 'slugle' ? Math.max(g, 1) : g, ...r });
    if (!out) throw new Error(`seed: ${game} ${g} ${JSON.stringify(r)}`);
    return out;
  };
  // A day from a line of grades in the home screen's order: - not played, 0 lost, 1 solved, 2 clean.
  const fromLine = line => Object.fromEntries([...line].map((c, i) => [Groups.GAMES[i], c]).filter(([, c]) => c !== '-').map(([game, c]) => [game, fake(game, Number(c))]));
  const dayOf = (plays, skill) => fromLine(Array.from({ length: GAMES }, () => (rnd() > plays ? '-' : rnd() < 0.12 ? '0' : rnd() < skill ? '2' : '1')).join(''));
  const make = (group, people, todays) => {
    db.groups.set(group.id, { id: group.id, name: group.name, version: 1, created: Date.now() });
    db.codes.set(group.code, { group: group.id, until: Date.now() + CODE_DAYS * DAY });
    for (const p of people) {
      const me = p.name === 'Sam';
      const m = addMember(group.id, p.name, '2026-11-16', me ? group.me : null);
      for (let k = 0; addDays(week, k) < today; k++) db.days.set(`${m.id}|${addDays(week, k)}`, dayOf(p.plays, p.skill));
      // Today: the others' as written; Sam's come from the phone.
      if (!me && todays[p.name]) db.days.set(`${m.id}|${today}`, fromLine(todays[p.name]));
    }
  };
  make(SEED_PHONE[0], [
    { name: 'Mia', plays: 0.95, skill: 0.6 }, { name: 'Ben', plays: 0.85, skill: 0.4 }, { name: 'Sam', plays: 0.75, skill: 0.45 },
    { name: 'Lola', plays: 0.6, skill: 0.35 }, { name: 'Theo', plays: 0.45, skill: 0.3 }, { name: 'Ruby', plays: 0.8, skill: 0.5 },
  ], { Mia: '2212202-12', Ben: '1121-20111', Lola: '21--------', Ruby: '1201112---' });
  make(SEED_PHONE[1], [
    { name: 'Ivy', plays: 0.5, skill: 0.3 }, { name: 'Sam', plays: 0.75, skill: 0.45 }, { name: 'Jack', plays: 0.3, skill: 0.2 },
  ], { Ivy: '1-1-------' });
}

// ---- the API ----
// Every refusal has words and a code, as the Worker's do (docs/groups-api.md).
class Refusal extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const refuse = (status, message, code) => { throw new Refusal(status, message, code); };
const GONE = () => refuse(404, 'No such group', 'gone');

function whoIs(req, groupId) {
  const m = /^Bearer ([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{16,64})$/.exec(req.headers.authorization || '');
  const member = m && db.members.get(m[1]);
  // The same answer for a wrong secret and for no such member, so neither can be told apart.
  if (!member || member.group !== groupId || member.hash !== hashOf(m[2])) GONE();
  return member;
}
const asker = req => crypto.createHash('sha256').update('dailies ' + (req.socket.remoteAddress || 'local')).digest('hex').slice(0, 16);
function counted(req, now) {
  const who = asker(req), g = db.guesses.get(who);
  if (g && g.since > now - HOUR && g.n >= GUESSES) refuse(429, 'Too many tries', 'too-many');
  return () => {
    const was = db.guesses.get(who);
    db.guesses.set(who, was && was.since > now - HOUR ? { n: was.n + 1, since: was.since } : { n: 1, since: now });
  };
}
// Renames of a group in the last hour, as the Worker counts them.
function renamed(group, now) {
  const r = db.renames.get(group);
  const next = r && r.since > now - HOUR ? { n: r.n + 1, since: r.since } : { n: 1, since: now };
  db.renames.set(group, next);
  if (next.n > RENAMES) refuse(429, 'Too many tries', 'too-many');
}
// A week as the member asking may see it: for a day and game they have no result of their
// own for, everyone else's result on it is only its grade. Their own come whole.
function weekOf(group, week, me) {
  const keys = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const members = membersOf(group.id);
  const days = {};
  for (const k of keys) {
    const mine = db.days.get(`${me.id}|${k}`) || {};
    for (const m of members) {
      const g = db.days.get(`${m.id}|${k}`);
      if (!g) continue;
      (days[k] ||= {})[m.id] = Object.fromEntries(Object.entries(g).map(([game, r]) => [game, m.id === me.id || mine[game] ? r : { g: r.g }]));
    }
  }
  // Ids, names and the day each joined: never a secret, or anything about a phone.
  return { id: group.id, name: group.name, version: group.version, week, keeper: members[0] ? members[0].id : null, members: members.map(m => ({ id: m.id, name: m.name, since: m.since })), days };
}
// The Worker's day window (today or yesterday somewhere on Earth), read at noon UTC on the
// stand-in's own day, so a pinned day in the screenshots is the day it takes.
function dayTaken(day, since, today) {
  const noon = Date.parse(today + 'T12:00:00Z');
  return DAY_KEY.test(day) && day >= addDays(keyFor(noon - 12 * HOUR), -1) && day <= keyFor(noon + 14 * HOUR) && day >= addDays(since, -1);
}

function api(req, url, body, now, today) {
  const p = url.pathname.replace(/^\/api/, ''), method = req.method;
  let m;
  if (p === '/groups' && method === 'POST') {
    const name = cleanText(body.name, GROUP_MAX), me = cleanText(body.me, NAME_MAX);
    if (!name || !me) refuse(400, 'A name for you and for the group', 'bad-name');
    const id = rand(16);
    db.groups.set(id, { id, name, version: 1, created: now });
    const member = addMember(id, me, today);
    const code = newCode(id, now);
    return [201, { id, name, me: { ...member, name: me }, code, until: db.codes.get(code).until }];
  }
  if ((m = /^\/codes\/([^/]+)$/.exec(p)) && method === 'GET') {
    const miss = counted(req, now), code = String(m[1]).toUpperCase(), c = CODE.test(code) && db.codes.get(code);
    if (!c || c.until <= now || !db.groups.has(c.group)) { miss(); refuse(404, 'No such code', 'no-code'); }
    // Enough to say yes to: the group's name and how many are in it. Nothing else.
    return [200, { name: db.groups.get(c.group).name, members: membersOf(c.group).length }];
  }
  if ((m = /^\/codes\/([^/]+)\/join$/.exec(p)) && method === 'POST') {
    const miss = counted(req, now), code = String(m[1]).toUpperCase(), c = CODE.test(code) && db.codes.get(code);
    if (!c || c.until <= now || !db.groups.has(c.group)) { miss(); refuse(404, 'No such code', 'no-code'); }
    const me = cleanText(body.me, NAME_MAX);
    if (!me) refuse(400, 'A name', 'bad-name');
    const g = db.groups.get(c.group);
    if (membersOf(g.id).length >= MAX_MEMBERS) refuse(409, 'The group is full', 'full');
    const member = addMember(g.id, me, today);
    touch(g);
    return [201, { id: g.id, name: g.name, me: { ...member, name: me } }];
  }
  if (!(m = /^\/groups\/([A-Za-z0-9_-]{16})(\/me|\/code|\/report|\/members\/([A-Za-z0-9_-]{16})|\/days\/(\d{4}-\d{2}-\d{2}))?$/.exec(p))) refuse(404, 'Not found', 'not-found');
  const group = db.groups.get(m[1]);
  if (!group) GONE();
  const member = whoIs(req, group.id), what = m[2] || '', other = m[3], day = m[4];
  if (!what && method === 'GET') {
    const week = url.searchParams.get('week');
    if (!DAY_KEY.test(week || '') || new Date(week + 'T00:00:00Z').getUTCDay() !== 1) refuse(400, 'week is a Monday, YYYY-MM-DD', 'bad-request');
    if (req.headers['if-none-match'] === `"${group.version}"`) return [304, null];
    return [200, weekOf(group, week, member)];
  }
  if (!what && method === 'PATCH') {
    const name = cleanText(body.name, GROUP_MAX);
    if (!name) refuse(400, 'A name', 'bad-name');
    renamed(group.id, now);
    group.name = name; touch(group);
    return [200, { name }];
  }
  if (what === '/me' && method === 'PATCH') {
    const name = cleanText(body.name, NAME_MAX);
    if (!name) refuse(400, 'A name', 'bad-name');
    member.name = name; touch(group);
    return [200, { name }];
  }
  if (what === '/me' && method === 'DELETE') {
    dropMember(member);
    if (db.groups.has(group.id)) touch(group);
    return [200, { ok: true }];
  }
  if (other && method === 'DELETE') {
    if (other === member.id) refuse(400, 'To leave, leave', 'bad-request');
    // Only the keeper: whoever has been in the group longest.
    if (membersOf(group.id)[0].id !== member.id) refuse(403, 'Only the keeper can remove someone', 'not-keeper');
    const them = db.members.get(other);
    if (!them || them.group !== group.id) refuse(404, 'No such person', 'no-member');
    dropMember(them); touch(group);
    return [200, { ok: true }];
  }
  if (what === '/code' && method === 'POST') {
    // A week from when it was made, never stretched; a fresh one ends the old one at once.
    if (body.fresh === true) for (const [code, c] of [...db.codes]) { if (c.group === group.id) db.codes.delete(code); }
    else { const live = liveCode(group.id, now); if (live) return [200, { code: live[0], until: live[1].until }]; }
    const code = newCode(group.id, now);
    if (!code) refuse(503, 'Try again', 'try-again');
    return [200, { code, until: db.codes.get(code).until }];
  }
  if (what === '/report' && method === 'POST') {
    let them = null;
    if (body.member !== undefined) {
      them = membersOf(group.id).find(x => x.id === body.member && x.id !== member.id);
      if (!them) refuse(404, 'No such person', 'no-member');
    }
    // One a day from each member about each thing is plenty.
    const about = them ? them.id : null;
    if (!db.reports.some(r => r.group === group.id && r.by === member.id && r.member === about && r.at > now - DAY)) {
      db.reports.push({ group: group.id, by: member.id, at: now, name: group.name, names: membersOf(group.id).map(x => x.name), member: about, memberName: them ? them.name : null });
      console.log(`report: ${group.name} (${group.id})${them ? `, ${them.name}` : ''}`);
    }
    return [202, { ok: true }];
  }
  if (day && method === 'PUT') {
    const sent = body.results;
    // A day it doesn't take is 400; a result that fails the pages' own check (Groups.check) is 422.
    if (!dayTaken(day, member.since, today)) refuse(400, 'Not a day this group takes', 'bad-day');
    if (!sent || typeof sent !== 'object' || Array.isArray(sent) || !Object.keys(sent).length) refuse(422, 'results: { game: result }', 'bad-result');
    for (const [game, r] of Object.entries(sent)) if (!Groups.check(game, r)) refuse(422, `Not a result for ${String(game).slice(0, 20)}`, 'bad-result');
    const k = `${member.id}|${day}`, was = db.days.get(k) || {};
    // What was sent first stands; a gap is filled. Sending the same again changes nothing.
    const merged = Groups.merge(was, sent);
    if (Object.keys(merged).length !== Object.keys(was).length) { db.days.set(k, merged); touch(group); }
    return [200, { day, games: Object.keys(merged) }];
  }
  refuse(405, 'Not allowed', 'not-allowed');
}

// ---- the web server ----
const HEADERS = { 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
// Only with --cors (a page served from elsewhere on this computer): the stand-in serves the
// pages itself, so they never need it, and the real server never answers a computer's own origins.
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match', 'Access-Control-Expose-Headers': 'ETag', 'Access-Control-Max-Age': '86400' };

export function serve({ port = 5207, today = keyFor(Date.now()), empty = false, quiet = false, cors = false } = {}) {
  const open = cors ? CORS : {};
  // Each server starts from nothing, so starting another in the same run doesn't add to the last.
  for (const table of Object.values(db)) if (Array.isArray(table)) table.length = 0; else table.clear();
  if (!empty) seed(today);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const send = (status, body, extra = {}) => {
      res.writeHead(status, { ...HEADERS, ...extra });
      res.end(body);
    };
    if (url.pathname.startsWith('/api/')) {
      if (req.method === 'OPTIONS') return cors ? send(204, '', CORS) : send(403, JSON.stringify({ error: 'Not allowed', code: 'not-allowed' }), { 'Content-Type': 'application/json' });
      let size = 0, chunks = [];
      req.on('data', c => { size += c.length; if (size <= MAX_BODY) chunks.push(c); });
      req.on('end', () => {
        const reply = (status, data) => {
          const etag = data && data.version ? { ETag: `"${data.version}"` } : {};
          send(status, status === 304 ? '' : JSON.stringify(data), { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', ...open, ...etag });
        };
        try {
          if (size > MAX_BODY) refuse(413, 'Too long', 'too-long');
          let body = {};
          if (chunks.length) { try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { refuse(400, 'Not JSON', 'bad-request'); } }
          if (!body || typeof body !== 'object' || Array.isArray(body)) refuse(400, 'Not an object', 'bad-request');
          const [status, data] = api(req, url, body, Date.now(), today);
          if (!quiet) console.log(req.method, url.pathname, status);
          reply(status, data);
        } catch (e) {
          if (!(e instanceof Refusal)) { console.error(e); return reply(503, { error: 'Try again', code: 'try-again' }); }
          if (!quiet) console.log(req.method, url.pathname, e.status);
          reply(e.status, { error: e.message, code: e.code });
        }
      });
      return;
    }
    // A group's link opens the home page, which asks to join.
    const link = /^\/g\/([A-Za-z]{4})\/?$/.exec(url.pathname);
    if (link) return send(302, '', { Location: `/?join=${link[1].toUpperCase()}`, 'Cache-Control': 'no-store' });
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Not allowed');
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '').replace(/(^|\/)$/, '$1index.html');
    const file = path.resolve(WEB, rel);
    if (!file.startsWith(WEB + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(404, 'Not found');
    send(200, fs.readFileSync(file), { 'Content-Type': TYPES[path.extname(file).slice(1)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  });
  return new Promise(ok => server.listen(port, '127.0.0.1', () => ok(server)));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null; };
  const port = Number(value('--port') || 5207), today = value('--today') || keyFor(Date.now());
  if (!DAY_KEY.test(today)) { console.error('--today YYYY-MM-DD'); process.exit(2); }
  await serve({ port, today, empty: args.includes('--empty'), cors: args.includes('--cors') });
  console.log(`Groups stand-in on http://localhost:${port}/ (today ${today}).`);
}

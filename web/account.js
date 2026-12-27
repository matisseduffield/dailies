// Accounts: optional, and never needed to play. Signing in keeps this phone's
// streaks, stats and groups on the server, so they come back on a new phone or
// after a reinstall. Three ways in, none with a password: a 6-digit code by
// email, Sign in with Apple, or Sign in with Google.
//
// The account is a Telo One account, not a Dailies one: the server keeps one
// account per person and, under it, a saved copy for each app ("dailies"), so
// Muster, Tally and Pencil can use the same sign-in later.
//
// This phone keeps only the account's session token and its email (to show).
// Signing out forgets both; deleting the account removes it and every saved copy
// from the server straight away.
(function (root) {
  const HOME = 'https://dailies.teloone.au';
  /* ios:cut */
  const loc = root.location || {};
  const own = /^https?:$/.test(loc.protocol || '') && loc.hostname !== 'appassets.androidplatform.net';
  /* ios:end */
  const API = /* ios:cut */ own ? '/api/account' : /* ios:end */ HOME + '/api/account';
  const APP = 'dailies';
  const KEY = 'account.v1';
  const CODE_LEN = 6;

  // ---- what this phone keeps ----
  const kept = {
    get() { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } },
    // Signed out (v is nothing): what the account's copy held is forgotten too (see base).
    set(v) { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else { localStorage.removeItem(KEY); localStorage.removeItem('account.base'); } } catch {} },
  };
  const me = () => kept.get();
  const signedIn = () => !!(me() && me().token);

  // What is saved: every key the games and the home screen keep, but never the
  // account's own token, nor what Groups keeps to this phone alone (the people it
  // hid, its agreement, a group it was dropped from), nor the home screen's note of a
  // game just opened from it (hub.went). The groups list is kept, with
  // each group's member secret, so the groups come back as the same person.
  const SKIP = /^(account\.|groups\.(hidden|agreed|lost|try)$|hub\.went$)/;
  function snapshot() {
    const data = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!SKIP.test(k)) data[k] = localStorage.getItem(k);
      }
    } catch {}
    return data;
  }
  // What the account's copy held, key by key, when this phone last read or saved it:
  // a short mark of each value, kept on the phone and never sent. It tells a key
  // played on here since from one another phone has moved on.
  const BASE = 'account.base';
  const mark = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) | 0; return `${s.length}.${(h >>> 0).toString(36)}`; };
  const base = {
    get() { try { const v = JSON.parse(localStorage.getItem(BASE)); return v && typeof v === 'object' ? v : {}; } catch { return {}; } },
    // data: the account's copy as just read or just saved, or nothing to forget it.
    set(data) {
      try {
        if (!data) return localStorage.removeItem(BASE);
        const marks = {};
        for (const [k, v] of Object.entries(data)) if (!SKIP.test(k) && typeof v === 'string') marks[k] = mark(v);
        localStorage.setItem(BASE, JSON.stringify(marks));
      } catch {}
    },
  };

  // A saved copy coming back. A key this phone doesn't have is taken as it is. One
  // changed only on this phone since the copy was last read or saved stays as it is
  // here: the copy is simply behind, and today's game mustn't go back to yesterday's.
  // One changed only in the copy (another phone played on) is taken. One changed in
  // both, or with nothing to go by yet (just signed in), is put together (join).
  function restore(data) {
    if (!data || typeof data !== 'object') return 0;
    const was = base.get();
    let n = 0;
    for (const [k, v] of Object.entries(data)) {
      if (SKIP.test(k) || typeof v !== 'string') continue;
      let here = null;
      try { here = localStorage.getItem(k); } catch {}
      if (here === v) continue;
      const take = here == null ? v
        : was[k] && was[k] === mark(v) ? here
        : was[k] && was[k] === mark(here) ? v
        : join(k, here, v);
      if (take !== here) { try { localStorage.setItem(k, take); n++; } catch {} }
    }
    return n;
  }

  // The same key from this phone and from the saved copy, made one. Nothing played
  // is lost either way round; where there is no telling, this phone's is kept.
  const parse = s => { try { return JSON.parse(s); } catch { return undefined; } };
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  function join(k, here, saved) {
    // Groups: the two lists together, one entry a group, this phone's first.
    if (k === 'groups.list') return joinGroups(here, saved);
    const a = parse(here), b = parse(saved);
    // The home screen's days: how many games were finished on each, the most either saw.
    if (k === 'hub.days' && isObj(a) && isObj(b)) {
      const out = { ...b, ...a };
      for (const d of Object.keys(b)) if (b[d] > (a[d] || 0)) out[d] = b[d];
      return JSON.stringify(out);
    }
    // A game's result for the home screen ({ date, text } or { date, started }): the
    // later day's, and on the same day one finished over one only begun.
    if (/^hub\./.test(k) && isObj(a) && isObj(b) && typeof a.date === 'string' && typeof b.date === 'string') {
      const ta = Date.parse(a.date), tb = Date.parse(b.date);
      if (tb > ta || (tb === ta && a.started && !b.started)) return saved;
      return here;
    }
    // A game's progress: every day from both. A day both have keeps the finished one,
    // or else the one further on. The rest (practice, settings) stays this phone's.
    if (/\.state$/.test(k) && isObj(a) && isObj(b) && isObj(b.days)) {
      const days = isObj(a.days) ? { ...a.days } : {};
      for (const [d, theirs] of Object.entries(b.days)) {
        const mine = days[d];
        if (mine == null) { days[d] = theirs; continue; }
        const done = r => !!(r && r.done);
        if (done(mine) !== done(theirs) ? done(theirs) : !done(mine) && JSON.stringify(theirs).length > JSON.stringify(mine).length) days[d] = theirs;
      }
      return JSON.stringify({ ...b, ...a, days });
    }
    return here;
  }

  function joinGroups(here, saved) {
    try {
      const a = JSON.parse(here), b = JSON.parse(saved);
      if (!Array.isArray(a) || !Array.isArray(b)) return saved;
      const ids = new Set(a.map(g => g && g.id));
      return JSON.stringify([...a, ...b.filter(g => g && !ids.has(g.id))].slice(0, 3));
    } catch { return saved; }
  }

  // ---- the server ----
  async function call(path, { method = 'GET', body, token } = {}) {
    const headers = { Accept: 'application/json' };
    if (body) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    let res;
    try { res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined }); }
    catch { return { ok: false, why: 'net' }; }
    let data = null;
    try { data = await res.json(); } catch {}
    if (res.ok) return { ok: true, data: data || {} };
    if (res.status === 401) return { ok: false, why: 'signed-out' };
    if (res.status === 429) return { ok: false, why: 'many' };
    return { ok: false, why: (data && data.code) || 'net' };
  }
  const startEmail = email => call('/email', { method: 'POST', body: { email } });
  const checkCode = (email, code) => call('/email/verify', { method: 'POST', body: { email, code } });
  const withToken = (provider, idToken, extra = {}) => call('/' + provider, { method: 'POST', body: { idToken, ...extra } });

  // The account's copy is read, and joined with what is here, before anything is sent:
  // after signing in, each time the home screen opens or comes back to the front, and
  // again before a save if the last read is more than a few minutes old (readAt is
  // when). A copy is only ever sent on top of one just read. So a read that failed (no
  // signal, a busy server) is never followed by a save that wipes out what another
  // phone, or this one before a reinstall, kept there.
  const FRESH = 5 * 60 * 1000, RETRY = [15000, 60000];
  let readAt = 0, pulling = null, retry = 0, tries = 0;
  const fresh = () => { const d = Date.now() - readAt; return readAt > 0 && d >= 0 && d < FRESH; };
  function forget() { readAt = 0; pulling = null; clearTimeout(retry); retry = 0; tries = 0; }
  // Signed out, here or by the server: nothing more is known of the account's copy.
  function leave() { kept.set(null); forget(); }

  // Signed in: keep the session, bring back what was saved, then save this phone's.
  // It may be another account than last time, so nothing is known of its copy yet.
  async function arrive(data) {
    forget();
    base.set(null);
    kept.set({ token: data.token, email: data.email || '', via: data.via || 'email', saved: 0 });
    await both();
    return true;
  }
  // Read the account's copy, then send what is here if the two differ.
  async function both() { return (await pull()) ? push() : false; }
  // The home screen is in front again: another phone may have saved since.
  function sync() { readAt = 0; tries = 0; return both(); }
  // An answer is used only while the phone is still signed in as it was when it asked.
  const still = token => { const m = me(); return !!(m && m.token === token); };
  function pull() {
    const m = me();
    if (!m) return Promise.resolve(false);
    if (pulling) return pulling;
    clearTimeout(retry); retry = 0;
    const mine = pulling = call('/data/' + APP, { token: m.token }).then(r => {
      if (pulling === mine) pulling = null;
      if (!still(m.token)) return false;
      if (!r.ok) {
        if (r.why === 'signed-out') leave();
        // Not reached: tried again shortly, twice, while the page is still up.
        else if (tries < RETRY.length && !(root.document && root.document.hidden)) { retry = setTimeout(both, RETRY[tries++]); if (retry && retry.unref) retry.unref(); }
        return false;
      }
      tries = 0;
      const data = r.data.data;
      const changed = restore(data);
      base.set(isObj(data) ? data : {});
      readAt = Date.now();
      if (changed) root.dispatchEvent(new Event('account-restored'));
      return true;
    });
    return mine;
  }
  // Whether the account's copy, as last read or saved, is already what is here.
  function upToDate(data) {
    const was = base.get(), keys = Object.keys(data);
    return keys.length === Object.keys(was).length && keys.every(k => was[k] === mark(data[k]));
  }
  let pushing = null;
  function push() {
    const m = me();
    if (!m) return Promise.resolve(false);
    if (pushing) return pushing;
    // Never on top of a copy that hasn't been read: read it first, and send only if that worked.
    if (!fresh()) return both();
    const data = snapshot();
    if (upToDate(data)) {
      if (!m.saved) kept.set({ ...m, saved: Date.now() });
      return Promise.resolve(true);
    }
    pushing = call('/data/' + APP, { method: 'PUT', token: m.token, body: { data } }).then(r => {
      pushing = null;
      if (!still(m.token)) return false;
      if (r.ok) { base.set(data); kept.set({ ...me(), saved: Date.now() }); }
      else if (r.why === 'signed-out') leave();
      return r.ok;
    });
    return pushing;
  }
  function signOut() {
    const m = me();
    leave();
    if (m) call('/signout', { method: 'POST', token: m.token });
  }
  async function remove() {
    const m = me();
    if (!m) return { ok: true };
    const r = await call('', { method: 'DELETE', token: m.token });
    if (r.ok || r.why === 'signed-out') { leave(); return { ok: true }; }
    return r;
  }

  // Emails: something@something.something, short enough, no spaces.
  const cleanEmail = s => String(s || '').trim().toLowerCase();
  const okEmail = s => s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);

  root.Account = { me, signedIn, snapshot, restore, join, startEmail, checkCode, withToken, arrive, pull, push, both, sync, signOut, remove, cleanEmail, okEmail, CODE_LEN, APP };
})(typeof window !== 'undefined' ? window : globalThis);

// ---- the pages ----
(function () {
  if (typeof document === 'undefined') return;
  const A = window.Account;
  const $ = id => document.getElementById(id);
  const sheet = $('accountSheet'), del = $('deleteSheet');
  if (!sheet) return;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const svg = s => { const t = document.createElement('template'); t.innerHTML = s.trim(); return t.content.firstChild; };

  const ICON = {
    apple: '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.37 12.6c-.02-2.3 1.88-3.4 1.96-3.46-1.07-1.56-2.73-1.77-3.32-1.8-1.41-.14-2.76.83-3.47.83-.72 0-1.82-.81-3-.79-1.54.02-2.96.9-3.75 2.27-1.6 2.78-.41 6.9 1.15 9.15.76 1.1 1.67 2.34 2.86 2.3 1.15-.05 1.58-.74 2.97-.74 1.38 0 1.78.74 2.99.72 1.24-.02 2.02-1.12 2.77-2.23.88-1.28 1.24-2.52 1.26-2.59-.03-.01-2.4-.92-2.42-3.66ZM14.1 5.86c.63-.77 1.06-1.83.94-2.9-.91.04-2.02.61-2.67 1.37-.58.67-1.1 1.76-.96 2.8 1.02.08 2.06-.52 2.69-1.27Z"/></svg>',
    google: '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"/><path fill="#FBBC05" d="M5.84 14.1A6.6 6.6 0 0 1 5.5 12c0-.73.13-1.44.34-2.1V7.06H2.18A11 11 0 0 0 1 12c0 1.77.43 3.45 1.18 4.94l3.66-2.84Z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1A11 11 0 0 0 2.18 7.06l3.66 2.84C6.71 7.3 9.14 5.38 12 5.38Z"/></svg>',
    email: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m4 7.5 8 5.5 8-5.5"/></svg>',
    cloud: '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 9.6 4.5 4.5 0 0 0 7 18.5Z"/><path d="m9.5 13.5 2 2 3.5-3.5"/></svg>',
    tick: '<svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 10.5 4 4 8-9"/></svg>',
    chevron: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  };
  const VIA = { apple: 'Apple', google: 'Google', email: 'email' };
  const BAD = {
    email: 'That doesn’t look like an email address.',
    code: 'That code isn’t right. Check it and try again.',
    expired: 'That code has run out. Send a new one.',
    many: 'Too many tries. Wait a few minutes and try again.',
    net: 'Can’t connect. Check your connection and try again.',
    cancel: '',
    unavailable: 'That way in isn’t available on this phone. Try another.',
    'no-mail': 'Email sign-in is busy right now. Try again later, or use another way in.',
    delete: 'Couldn’t delete just now. Check your connection and try again.',
  };

  // The ways in besides email: the ones this app can do itself (its info says).
  let ways = [];
  // Where we are: out (the ways in), email, code, in (signed in)
  const st = { view: 'out', email: '', code: '', bad: '', busy: false, sentAt: 0, intro: false };
  let hooks = { tellBack() {}, toApp() {} };

  function ago(t) {
    if (!t) return '';
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
    const d = Math.round(h / 24);
    return `${d} day${d === 1 ? '' : 's'} ago`;
  }

  function draw() {
    const body = $('accountBody'), v = st.view;
    $('accountTitle').textContent = v === 'in' ? 'Account' : 'Sign in';
    // Signing in: the page speaks for itself, so the bar keeps only Back.
    sheet.classList.toggle('ac-bare', v !== 'in');
    sheet.classList.toggle('ac-intro', !!st.intro && v === 'out');
    clearInterval(tick);
    const bad = el('p', 'bad', st.bad);
    bad.setAttribute('role', 'alert');
    if (v === 'out') {
      const head = el('div', 'ac-head');
      head.append(el('p', 'ac-h1', 'Save your streaks'), el('p', 'ac-sub', 'On every phone. Optional.'));
      // One main way in: the first this phone offers itself, else email.
      // The others sit under it as round icons.
      const all = [...ways, 'email'], main = all[0];
      const NAME = { apple: 'Continue with Apple', google: 'Continue with Google', email: 'Continue with email' };
      const pin = el('div', 'ac-pin');
      pin.append(bad);
      const big = el('button', 'ac-btn ac-' + main);
      big.type = 'button'; big.dataset.act = main; big.disabled = st.busy;
      big.append(svg(ICON[main]), el('span', '', NAME[main]));
      pin.append(big);
      if (all.length > 1) {
        // The others: smaller pills side by side (one wide pill if only email is left).
        const SHORT = { apple: 'Apple', google: 'Google', email: all.length > 2 ? 'Email' : 'Continue with email' };
        const row = el('div', 'ac-more');
        for (const w of all.slice(1)) {
          const b = el('button', 'ac-small ac-' + w);
          b.type = 'button'; b.dataset.act = w; b.disabled = st.busy;
          b.setAttribute('aria-label', NAME[w]);
          b.append(svg(ICON[w]), el('span', '', SHORT[w]));
          row.append(b);
        }
        pin.append(row);
      }
      const fine = el('p', 'ac-fine');
      fine.innerHTML = '<a href="https://teloone.au/apps/dailies/terms/" rel="noreferrer">Terms</a> · <a href="https://teloone.au/apps/dailies/privacy/" rel="noreferrer">Privacy</a>';
      pin.append(fine);
      body.replaceChildren(orbit(), head, pin);
    } else if (v === 'email') {
      const form = el('form', 'ac-step');
      form.noValidate = true;
      form.dataset.act = 'send';
      const top = el('div', 'ac-head');
      top.append(mini(), el('p', 'ac-h1', 'What’s your email?'));
      const box = el('label', 'ac-field'), input = el('input');
      Object.assign(input, { type: 'email', id: 'acEmail', placeholder: 'name@email.com', value: st.email, autocomplete: 'email', inputMode: 'email', enterKeyHint: 'send', spellcheck: false, maxLength: 254 });
      input.setAttribute('autocapitalize', 'off');
      input.setAttribute('autocorrect', 'off');
      input.setAttribute('aria-label', 'Your email');
      box.append(svg(ICON.email), input);
      const go = el('button', 'ac-btn ac-go', 'Continue');
      go.type = 'submit';
      go.disabled = st.busy;
      form.append(top, box, bad, go);
      body.replaceChildren(form);
    } else if (v === 'code') {
      const top = el('div', 'ac-head');
      const sent = el('p', 'ac-sub');
      const change = el('button', 'ac-link', 'Change');
      change.type = 'button';
      change.dataset.act = 'other';
      sent.append('Sent to ', el('b', '', st.email), ' ', change);
      top.append(mini(), el('p', 'ac-h1', 'Enter the code'), sent);
      const wrap = el('label', 'ac-code'), input = el('input'), tiles = el('span', 'ac-digits');
      Object.assign(input, { id: 'acCode', value: st.code, autocomplete: 'one-time-code', inputMode: 'numeric', enterKeyHint: 'go', maxLength: A.CODE_LEN });
      input.setAttribute('pattern', '[0-9]*');
      input.setAttribute('aria-label', 'The 6-digit code');
      for (let i = 0; i < A.CODE_LEN; i++) tiles.append(el('i', i === Math.min(st.code.length, A.CODE_LEN - 1) ? 'at' : '', st.code[i] || ''));
      tiles.setAttribute('aria-hidden', 'true');
      wrap.append(tiles, input);
      const again = el('p', 'ac-again');
      body.replaceChildren(top, wrap, bad, again);
      resend();
      tick = setInterval(resend, 1000);
    } else {
      const m = A.me() || {};
      const who = el('div', 'ac-who');
      const badge = el('span', 'ac-avatar');
      badge.append(svg(ICON.cloud));
      who.append(badge, el('p', 'ac-mailname', m.email || 'Signed in'));
      const via = el('p', 'ac-via', `Signed in with ${VIA[m.via] || 'email'}`);
      who.append(via);
      const keep = el('div', 'ac-kept');
      for (const line of ['Streaks and stats', 'Every game’s progress', 'Your groups']) {
        const row = el('div', 'ac-kept-row'), ok = el('span', 'ok');
        ok.append(svg(ICON.tick));
        row.append(ok, el('span', '', line));
        keep.append(row);
      }
      const saved = el('p', 'ac-saved');
      if (m.saved) saved.append('Saved ', el('b', '', ago(m.saved)), '. It saves by itself as you play.');
      else saved.textContent = 'Saving…';
      const rows = el('nav', 'about-links');
      rows.setAttribute('aria-label', 'Account');
      const row = (act, text, cls = '') => { const b = el('button', 'about-row ' + cls); b.type = 'button'; b.dataset.act = act; b.append(el('span', '', text)); return b; };
      rows.append(row('signout', 'Sign out'), row('delete', 'Delete account', 'ac-danger'));
      body.replaceChildren(who, keep, saved, rows, el('p', 'about-foot', 'A Telo One account, used only to save your progress'));
    }
  }

  // Send again: after a short wait, so a slow email isn't sent twice.
  const WAIT = 30;
  let tick = 0;
  function resend() {
    const p = $('accountBody').querySelector('.ac-again');
    if (!p || st.view !== 'code') return clearInterval(tick);
    const left = WAIT - Math.floor((Date.now() - st.sentAt) / 1000);
    if (left > 0) { p.replaceChildren(`Resend code in 0:${String(left).padStart(2, '0')}`); return; }
    clearInterval(tick);
    const b = el('button', 'ac-link', 'Resend code');
    b.type = 'button';
    b.dataset.act = 'again';
    b.disabled = st.busy;
    p.replaceChildren(b);
  }

  // The Orbit: the Dailies mark glowing in the middle, the day's games circling it.
  function plain(node) { const c = node.cloneNode(true); c.removeAttribute('width'); c.removeAttribute('height'); c.removeAttribute('id'); return c; }
  function orbit() {
    const wrap = el('div', 'ac-orbit'), spin = el('div', 'ac-spin'), core = el('div', 'ac-core');
    wrap.setAttribute('aria-hidden', 'true');
    const games = [...document.querySelectorAll('#games .game svg')].slice(0, 6);
    games.forEach((g, i) => {
      const a = i / games.length * 2 * Math.PI, s = el('span');
      s.style.transform = `translate(${Math.round(Math.cos(a) * 110)}px, ${Math.round(Math.sin(a) * 110)}px)`;
      s.append(plain(g));
      spin.append(s);
    });
    core.append(plain(document.querySelector('.brand svg')));
    wrap.append(el('div', 'ac-glow'), el('div', 'ac-ring ac-r1'), el('div', 'ac-ring ac-r2'), spin, core);
    const hero = el('div', 'ac-hero');
    hero.append(wrap);
    return hero;
  }
  function mini() {
    const m = el('div', 'ac-mini'), core = el('div', 'ac-core'), badge = el('span', 'ac-badge');
    m.setAttribute('aria-hidden', 'true');
    core.append(plain(document.querySelector('.brand svg')));
    badge.append(svg(ICON.email));
    m.append(el('div', 'ac-ring'), core, badge);
    return m;
  }
  // Signed in: straight on, with a short note at the top.
  function done() {
    busy(false);
    haptic('ok');
    if (st.intro) sheet.close(); else go('in');
    const t = el('div', 'ac-toast');
    t.setAttribute('role', 'status');
    t.append(svg(ICON.tick), el('span', '', 'Signed in'));
    (sheet.open ? sheet : document.body).append(t);
    requestAnimationFrame(() => t.classList.add('on'));
    setTimeout(() => { t.classList.remove('on'); setTimeout(() => t.remove(), 300); }, 2000);
  }

  function go(view) {
    st.view = view;
    st.bad = '';
    draw();
    const f = view === 'email' ? $('acEmail') : view === 'code' ? $('acCode') : null;
    if (f) setTimeout(() => f.focus(), 60);
  }
  function say(why) { st.bad = BAD[why] != null ? BAD[why] : BAD.net; if (st.bad) haptic('no'); const p = $('accountBody').querySelector('.bad'); if (p) p.textContent = st.bad; }
  // Under the thumb, in the apps: "ok" once signed in, "no" when something couldn't be done.
  function haptic(kind) { try { if (localStorage.getItem('hub.haptics') === 'false') return; } catch { return; } hooks.toApp({ type: 'haptic', kind }); }
  function busy(on) { st.busy = on; $('accountBody').querySelectorAll('button').forEach(b => { if (b.dataset.act !== 'other') b.disabled = on; }); }

  // First run: once, the sign-in page with Skip. Not over anything else open.
  const INTRO = 'account.intro';
  function intro() {
    if (A.signedIn() || sheet.open) return;
    try { if (localStorage.getItem(INTRO)) return; localStorage.setItem(INTRO, '1'); } catch { return; }
    if (document.querySelector('dialog[open]')) return;
    st.intro = true;
    open();
  }
  function open() {
    st.view = A.signedIn() ? 'in' : 'out';
    st.bad = '';
    // Opened afresh: a sign-in left hanging the last time doesn't keep the buttons off.
    st.busy = false;
    draw();
    if (!sheet.open) sheet.showModal();
    hooks.tellBack();
    if (A.signedIn()) A.push().then(() => { if (sheet.open && st.view === 'in') draw(); });
  }
  // Back: a step back, or out.
  function back() {
    const to = { email: 'out', code: 'email' }[st.view];
    if (!to) return false;
    go(to);
    return true;
  }
  $('accountBack').addEventListener('click', () => { if (!back()) sheet.close(); });
  sheet.addEventListener('close', () => { clearInterval(tick); st.intro = false; sheet.classList.remove('ac-intro'); label(); hooks.tellBack(); });
  $('accountSkip').addEventListener('click', () => sheet.close());

  async function sendCode() {
    const email = A.cleanEmail(($('acEmail') || {}).value || st.email);
    st.email = email;
    if (!A.okEmail(email)) return say('email');
    busy(true);
    const r = await A.startEmail(email);
    busy(false);
    if (!r.ok) return say(r.why);
    st.code = '';
    st.sentAt = Date.now();
    go('code');
  }
  async function tryCode() {
    busy(true);
    const r = await A.checkCode(st.email, st.code);
    if (!r.ok) {
      busy(false);
      st.code = '';
      draw();
      // (They may have stepped back to the email meanwhile: then there is no code box.)
      const box = $('acCode');
      if (box) box.focus();
      return say(r.why);
    }
    await A.arrive(r.data);
    done();
  }
  // Apple and Google: the app signs in itself and hands back the provider's
  // token (accountToken below), which the server checks.
  let pending = null;
  function withProvider(provider) {
    say('cancel');
    busy(true);
    pending = provider;
    hooks.toApp({ type: 'signIn', provider });
  }
  // The app's answer: { provider, idToken, name? } or { provider, error }
  window.accountToken = async msg => {
    if (!pending) return;
    pending = null;
    if (!msg || msg.error || !msg.idToken) { busy(false); return say(msg && msg.error === 'cancel' ? 'cancel' : 'unavailable'); }
    const r = await A.withToken(msg.provider, msg.idToken, msg.nonce ? { nonce: msg.nonce } : {});
    if (!r.ok) { busy(false); return say(r.why); }
    await A.arrive(r.data);
    done();
  };

  $('accountBody').addEventListener('submit', e => { e.preventDefault(); if (e.target.dataset.act === 'send' && !st.busy) sendCode(); });
  $('accountBody').addEventListener('input', e => {
    if (e.target.id !== 'acCode') return;
    st.code = e.target.value.replace(/\D/g, '').slice(0, A.CODE_LEN);
    e.target.value = st.code;
    const tiles = $('accountBody').querySelectorAll('.ac-digits i');
    tiles.forEach((t, i) => { t.textContent = st.code[i] || ''; t.className = i === Math.min(st.code.length, A.CODE_LEN - 1) ? 'at' : ''; });
    say('cancel');
    if (st.code.length === A.CODE_LEN && !st.busy) tryCode();
  });
  $('accountBody').addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'FORM') return;
    const act = b.dataset.act;
    if (act === 'email') go('email');
    else if (act === 'apple' || act === 'google') withProvider(act);
    else if (act === 'again') { st.email && sendCode(); }
    else if (act === 'other') go('email');
    else if (act === 'signout') { A.signOut(); go('out'); }
    else if (act === 'delete') { $('deleteBad').textContent = ''; del.showModal(); hooks.tellBack(); }
  });
  del.addEventListener('click', e => { if (e.target === del || e.target.closest('[data-close]')) del.close(); });
  del.addEventListener('close', () => hooks.tellBack());
  $('deleteGo').addEventListener('click', async () => {
    $('deleteGo').disabled = true;
    const r = await A.remove();
    $('deleteGo').disabled = false;
    if (!r.ok) { haptic('no'); $('deleteBad').textContent = BAD.delete; return; }
    del.close();
    go('out');
  });

  // The menu's row: Sign in, or Account once signed in.
  // Settings' account row: who is signed in, or the way to sign in.
  const CLOUD_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7.1 9.6 4.5 4.5 0 0 0 7 18.5Z"/><path d="M12 16v-5M9.8 13.2 12 11l2.2 2.2"/></svg>';
  function label() {
    const l = $('accountLabel'), sub = $('accountSub'), av = $('accountAvatar');
    if (!l) return;
    const m = A.me();
    if (m && m.token) {
      l.textContent = m.email || 'Account';
      if (sub) sub.textContent = `Signed in with ${VIA[m.via] || 'email'}`;
      if (av) av.replaceChildren(svg(ICON.cloud));
    } else {
      l.textContent = 'Sign in';
      if (sub) sub.textContent = 'Save your streaks on every phone';
      if (av) av.replaceChildren(svg(CLOUD_UP));
    }
  }
  label();

  // Saves by itself: when the home screen opens, comes back to the front, or is put away.
  // Each time the account's copy is read first, and this phone's sent only after that worked.
  document.addEventListener('visibilitychange', () => { if (A.signedIn()) (document.hidden ? A.push() : A.sync()); });
  if (A.signedIn()) A.both();

  window.AccountUI = {
    open, intro, back, label, draw, st,
    ways(list) { ways = Array.isArray(list) ? list.filter(w => w === 'apple' || w === 'google') : []; if (sheet.open && st.view === 'out') draw(); },
    hook(h) { hooks = { ...hooks, ...h }; },
    sheets: [del, sheet],
  };
})();

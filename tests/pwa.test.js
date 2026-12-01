// The website as a home screen app: the manifest, icons, service worker and hint.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const WEB = path.join(__dirname, '../web');
const read = file => fs.readFileSync(path.join(WEB, file));
const NAME = 'Dailies';
const PASS_THROUGH = ['https://dailies.teloone.au/now', 'https://dailies.teloone.au/app', 'https://dailies.teloone.au/manifest.json', 'https://dailies.teloone.au/icons/icon-192.png'];
const KEPT = ['shared.css', 'clock.js?v=1', 'pwa.js', 'slugle/lib.js?v=10', 'fonts/hanken-grotesk-latin.woff2'];

const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
const CHROME_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0.7204.156 Mobile/15E148 Safari/604.1';
const FIREFOX_IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/141.0 Mobile/15E148 Safari/605.1.15';
const IN_APP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/500.0]';
const CHROME_ANDROID = 'Mozilla/5.0 (Linux; Android 15; SM-S938B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36';
const WEBVIEW = 'Mozilla/5.0 (Linux; Android 15; SM-S938B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/138.0.0.0 Mobile Safari/537.36';

function pngInfo(file) {
  const b = read(file);
  assert.equal(b.toString('latin1', 1, 4), 'PNG', file);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25] };
}

// pwa.js as a page would run it, with what it touches faked.
function runPwa({ hostname = 'dailies.teloone.au', ua = SAFARI, standalone = false, seen = false }) {
  const calls = { register: [] };
  const hint = { hidden: true, querySelector: () => ({ addEventListener() {} }) };
  const values = seen ? { 'ladder.installHint': '1' } : {};
  const root = {
    URL,
    location: { hostname },
    navigator: { userAgent: ua, standalone, serviceWorker: { register: url => { calls.register.push(url); return Promise.resolve(); } } },
    document: { currentScript: { src: `https://${hostname}/pwa.js` }, getElementById: () => hint },
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: k => values[k] || null, setItem: (k, v) => { values[k] = v; } },
  };
  vm.runInNewContext(read('pwa.js').toString(), root);
  return { calls, hint };
}

// sw.js with its events caught, to see what it would answer.
function loadSw() {
  const on = {};
  const scope = { addEventListener: (type, fn) => { on[type] = fn; }, location: new URL('https://dailies.teloone.au/sw.js'), URL, Response, console, setTimeout, fetch: async () => new Response(''), caches: { open: async () => ({ put: async () => {} }), match: async () => undefined } };
  vm.runInNewContext(read('sw.js').toString(), scope);
  return request => {
    let answered = false;
    on.fetch({ request: { method: 'GET', mode: 'cors', ...request }, respondWith() { answered = true; }, waitUntil() {} });
    return answered;
  };
}

test('the manifest is complete and has no host in it', () => {
  const m = JSON.parse(read('manifest.json'));
  assert.equal(m.name, NAME);
  assert.equal(m.short_name, NAME);
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.equal(m.display, 'standalone');
  assert.match(m.theme_color, /^#[0-9A-F]{6}$/);
  assert.match(m.background_color, /^#[0-9A-F]{6}$/);
  assert.doesNotMatch(read('manifest.json').toString(), /https?:/);
  for (const size of [192, 512]) for (const purpose of ['any', 'maskable']) {
    const icon = m.icons.find(i => i.sizes === `${size}x${size}` && i.purpose === purpose);
    assert.ok(icon, `${size} ${purpose}`);
    const png = pngInfo(icon.src);
    assert.deepEqual([png.width, png.height], [size, size]);
  }
});

test('the iPhone icon is 180px with no transparency', () => {
  assert.deepEqual(pngInfo('icons/apple-touch-icon.png'), { width: 180, height: 180, colorType: 2 });
});

// The icon is drawn once, by scripts/build-icon.py: the sun behind a row of tiles, on navy.
test('every copy of the icon is the one drawing: tab icon, the mark on home, Android, iPhone', () => {
  const ROOT = path.join(WEB, '..');
  const pages = fs.readdirSync(WEB, { recursive: true }).filter(f => /(^|[\\/])index\.html$/.test(String(f)));
  assert.ok(pages.length >= 11);
  const tab = read('index.html').toString().match(/<link rel="icon" href="[^"]*">/)[0];
  assert.match(tab, /%2318296A/);
  assert.match(tab, /%23FFD034/);
  for (const page of pages) assert.ok(read(page).toString().includes(tab), page);
  // The mark on home and the picture on About: the same drawing at two sizes, each with its own clip ids.
  const home = read('index.html').toString();
  const brand = home.match(/<div class="brand">\s*(<svg width="26" height="26" aria-hidden="true" viewBox="0 0 1024 1024">[^\n]*?<\/svg>)/)[1];
  const about = home.match(/<div class="about-id">\s*(<svg width="84" height="84" aria-hidden="true" viewBox="0 0 1024 1024">[^\n]*?<\/svg>)/)[1];
  for (const mark of [brand, about]) { assert.match(mark, /fill="#18296A"/); assert.match(mark, /fill="#FFD034"/); }
  assert.equal(brand.replace(/brand-/g, '').replace(/width="26" height="26"/, ''), about.replace(/about-/g, '').replace(/width="84" height="84"/, ''));
  const ids = [...home.matchAll(/ id="([^"]+)"/g)].map(m => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'an id used twice on the home page');
  assert.doesNotMatch(home, /icons\/icon-192\.png/);
  const res = f => fs.readFileSync(path.join(ROOT, 'app/src/main/res', f), 'utf8');
  assert.match(res('values/colors.xml'), /<color name="icon_bg">#18296A<\/color>/);
  assert.match(res('drawable/ic_launcher_foreground.xml'), /#FFD034/);
  assert.match(res('drawable/ic_launcher_mono.xml'), /android:fillColor="#FFFFFF"/);
  const svg = fs.readFileSync(path.join(ROOT, 'scripts/icon.svg'), 'utf8');
  assert.match(svg, /fill="#18296A"/);
  assert.deepEqual(pngInfo('../ios/App/Assets.xcassets/AppIcon.appiconset/icon.png'), { width: 1024, height: 1024, colorType: 2 });
});

// Each game's picture is drawn twice: on the home page (its constant in GAMES) and in the
// game's own header. The two must be the same drawing, on a 64 square with its tile.
test('each game\'s icon on the home page and in its header is the same drawing', () => {
  const home = read('index.html').toString();
  const games = [...home.matchAll(/\{ id: '(\w+)', name: '[^']+', line: '[^']+', icon: (\w+)/g)];
  assert.equal(games.length, 10);
  for (const [, id, name] of games) {
    const drawing = home.match(new RegExp(`const ${name} = '([^']*)';`))[1];
    assert.match(drawing, /^<rect width="64" height="64" rx="14" fill="#[0-9A-F]{6}"\/>/, id);
    assert.doesNotMatch(drawing, /<text|id="|url\(#/, id);
    const page = read(`${id}/index.html`).toString();
    const heads = [...page.matchAll(/<svg width="(\d+)" height="\1" viewBox="0 0 64 64"[^>]*aria-hidden="true">([\s\S]*?)<\/svg>/g)];
    assert.equal(heads.length, 1, id);
    assert.equal(heads[0][1], id === 'slugle' ? '34' : '30', id);
    assert.equal(heads[0][2], drawing, id);
  }
});

test('only Safari on an iPhone counts as Safari on an iPhone', () => {
  const { iphoneSafari } = require('../web/pwa.js');
  assert.equal(iphoneSafari(SAFARI), true);
  for (const ua of [CHROME_IOS, FIREFOX_IOS, IN_APP, CHROME_ANDROID, WEBVIEW]) assert.equal(iphoneSafari(ua), false, ua);
});

test('the hint shows once, in Safari on an iPhone', () => {
  assert.equal(runPwa({}).hint.hidden, false);
  assert.equal(runPwa({ seen: true }).hint.hidden, true);
  assert.equal(runPwa({ standalone: true }).hint.hidden, true);
  assert.equal(runPwa({ ua: CHROME_ANDROID }).hint.hidden, true);
  assert.equal(runPwa({ ua: CHROME_IOS }).hint.hidden, true);
});

test('nothing runs in the Android app', () => {
  const { calls, hint } = runPwa({ hostname: 'appassets.androidplatform.net', ua: WEBVIEW });
  assert.equal(calls.register.length, 0);
  assert.equal(hint.hidden, true);
});

test('the website registers its service worker from the top', () => {
  assert.deepEqual(runPwa({ ua: CHROME_ANDROID }).calls.register, ['https://dailies.teloone.au/sw.js']);
});

test('the service worker leaves data alone', () => {
  const answers = loadSw();
  for (const url of PASS_THROUGH) assert.equal(answers({ url }), false, url);
  for (const url of PASS_THROUGH) assert.equal(answers({ url, mode: 'navigate' }), false, url);
  assert.equal(answers({ url: 'https://dailies.teloone.au/index.html', method: 'POST' }), false);
});

test('the service worker answers for the app itself', () => {
  const answers = loadSw();
  assert.equal(answers({ url: 'https://dailies.teloone.au/', mode: 'navigate' }), true);
  for (const url of KEPT) assert.equal(answers({ url: `https://dailies.teloone.au/${url}` }), true, url);
});

// sw.js answering a page, with the network and the kept copy given (its text, and
// the address it was fetched at; the network can be a function, for an answer
// apiece), and the waiting done on a mock clock. `ask`
// sends it another request, from a page (clientId) or opening one (resultingClientId).
async function swPage(t, { network, copy, copyUrl = '' }) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const on = {}, put = [];
  const caches = {
    open: async () => ({ put: async (key, res) => { put.push([key, await res.text()]); } }),
    match: async () => (copy == null ? undefined : Object.defineProperty(new Response(copy), 'url', { value: copyUrl })),
  };
  const scope = { addEventListener: (type, fn) => { on[type] = fn; }, location: new URL('https://dailies.teloone.au/sw.js'), URL, Response, console, Date, setTimeout: (fn, ms) => setTimeout(fn, ms), fetch: () => (typeof network === 'function' ? network() : network), caches };
  vm.runInNewContext(read('sw.js').toString(), scope);
  const waits = [];
  const ask = (url, mode, ids = {}) => {
    let answer;
    on.fetch({ request: { method: 'GET', mode, url }, clientId: '', resultingClientId: '', ...ids, respondWith(p) { answer = p; }, waitUntil(p) { waits.push(p); } });
    const got = { text: null };
    answer.then(res => res.text()).then(s => { got.text = s; });
    return got;
  };
  const answer = ask('https://dailies.teloone.au/hunch/', 'navigate', { resultingClientId: 'page' });
  const tick = async ms => { t.mock.timers.tick(ms); for (let i = 0; i < 4; i++) await settle(); };
  return { answer, ask, waits, put, tick };
}
const settle = () => new Promise(r => setImmediate(r));

test('a page on a connection that answers nothing opens from its copy after 3 seconds', async t => {
  let answer;
  const sw = await swPage(t, { network: new Promise(r => { answer = r; }), copy: 'kept' });
  await sw.tick(2900);
  assert.equal(sw.answer.text, null);
  await sw.tick(100);
  assert.equal(sw.answer.text, 'kept');
  // The answer that comes in late still refreshes the copy, without its clock reading.
  answer(new Response('<script>var serverClock={"now":1}</script>new'));
  await Promise.all(sw.waits); await settle(); await settle();
  assert.deepEqual(sw.put, [['https://dailies.teloone.au/hunch/index.html', 'new']]);
});

test('a page that opened from its copy has its files from theirs straight away, and nothing else does', async t => {
  const sw = await swPage(t, { network: new Promise(() => {}), copy: 'kept', copyUrl: 'https://dailies.teloone.au/shared.css' });
  await sw.tick(3000);
  assert.equal(sw.answer.text, 'kept');
  const own = sw.ask('https://dailies.teloone.au/shared.css', 'no-cors', { clientId: 'page' });
  const other = sw.ask('https://dailies.teloone.au/shared.css', 'no-cors', { clientId: 'another tab' });
  const next = sw.ask('https://dailies.teloone.au/index.html', 'navigate', { clientId: 'page', resultingClientId: 'next' });
  await sw.tick(0);
  assert.deepEqual([own.text, other.text, next.text], ['kept', null, null]);
  await sw.tick(3000);
  assert.deepEqual([other.text, next.text], ['kept', 'kept']);
});

test('a slow file is never answered with a kept copy of another version', async t => {
  const sw = await swPage(t, { network: new Promise(() => {}), copy: 'old', copyUrl: 'https://dailies.teloone.au/next.js?v=9' });
  await sw.tick(3000);
  const newer = sw.ask('https://dailies.teloone.au/next.js?v=10', 'no-cors', { clientId: 'page' });
  const same = sw.ask('https://dailies.teloone.au/next.js?v=9', 'no-cors', { clientId: 'another tab' });
  await sw.tick(10000);
  assert.deepEqual([newer.text, same.text], [null, 'old']);
});

test('with no network at all, the kept copy is used whatever its version', async t => {
  const sw = await swPage(t, { network: Promise.reject(new TypeError('offline')), copy: 'old', copyUrl: 'https://dailies.teloone.au/next.js?v=9' });
  const file = sw.ask('https://dailies.teloone.au/next.js?v=10', 'no-cors');
  await sw.tick(0);
  assert.equal(file.text, 'old');
});

test('a page answered with an error opens from its copy, which the error does not replace', async t => {
  const sw = await swPage(t, { network: Promise.resolve(new Response('Unavailable', { status: 503 })), copy: 'kept' });
  await sw.tick(0);
  assert.equal(sw.answer.text, 'kept');
  assert.deepEqual(sw.put, []);
});

test('a file answered with an error gives way to its kept copy, of the same version only', async t => {
  const sw = await swPage(t, { network: async () => new Response('Unavailable', { status: 503 }), copy: 'old', copyUrl: 'https://dailies.teloone.au/next.js?v=9' });
  const same = sw.ask('https://dailies.teloone.au/next.js?v=9', 'no-cors');
  const newer = sw.ask('https://dailies.teloone.au/next.js?v=10', 'no-cors');
  await sw.tick(0);
  assert.deepEqual([same.text, newer.text], ['old', 'Unavailable']);
});

test('an error with no copy to stand in for it is passed on', async t => {
  const sw = await swPage(t, { network: Promise.resolve(new Response('Not found', { status: 404 })), copy: null });
  await sw.tick(0);
  assert.equal(sw.answer.text, 'Not found');
});

test('a page that answers in time is the fresh one', async t => {
  const sw = await swPage(t, { network: Promise.resolve(new Response('fresh')), copy: 'kept' });
  await sw.tick(0);
  assert.equal(sw.answer.text, 'fresh');
});

test('with no copy, a slow page is waited for', async t => {
  let answer;
  const sw = await swPage(t, { network: new Promise(r => { answer = r; }), copy: null });
  await sw.tick(5000);
  assert.equal(sw.answer.text, null);
  answer(new Response('slow'));
  await sw.tick(0);
  assert.equal(sw.answer.text, 'slow');
});

test('every file the service worker keeps exists', () => {
  const listed = read('sw.js').toString().match(/^const (?:FILES|SHELL) = \[(.*)\]/m)[1].match(/'[^']+'/g).map(s => s.slice(1, -1));
  assert.ok(listed.includes('index.html'));
  for (const file of listed) assert.ok(fs.existsSync(path.join(WEB, file)), file);
  const page = read('index.html').toString();
  for (const [, font] of page.matchAll(/url\("(fonts\/[^"]+)"\)/g)) assert.ok(listed.includes(font), font);
});

test('the page has the home screen tags', () => {
  const page = read('index.html').toString();
  assert.match(page, /<link rel="manifest" href="manifest\.json">/);
  assert.match(page, /<link rel="apple-touch-icon" sizes="180x180" href="icons\/apple-touch-icon\.png">/);
  assert.match(page, /name="apple-mobile-web-app-capable" content="yes"/);
  assert.match(page, /name="apple-mobile-web-app-status-bar-style" content="default"/);
  assert.match(page, new RegExp(`name="apple-mobile-web-app-title" content="${NAME}"`));
  assert.match(page, /theme-color[^>]*prefers-color-scheme: light/);
  assert.match(page, /theme-color[^>]*prefers-color-scheme: dark/);
  assert.match(page, /viewport-fit=cover/);
  assert.match(page, /<script src="pwa\.js"><\/script>/);
});

const loadWorker = () => import('data:text/javascript;base64,' + fs.readFileSync(path.join(__dirname, '../worker/worker.js')).toString('base64')).then(m => m.default);

test('the Worker serves the manifest, icons, service worker and scripts', async t => {
  const worker = await loadWorker();
  t.mock.method(globalThis, 'fetch', async url => {
    const file = path.join(WEB, new URL(url).pathname.split('/web/')[1]);
    return fs.existsSync(file) ? new Response(fs.readFileSync(file)) : new Response('', { status: 404 });
  });
  const types = {
    'manifest.json': 'application/json', 'sw.js': 'text/javascript; charset=utf-8', 'pwa.js': 'text/javascript; charset=utf-8',
    'icons/icon-192.png': 'image/png', 'icons/icon-512.png': 'image/png', 'icons/maskable-192.png': 'image/png', 'icons/maskable-512.png': 'image/png',
    'icons/apple-touch-icon.png': 'image/png',
  };
  for (const [file, type] of Object.entries(types)) {
    const res = await worker.fetch(new Request(`https://dailies.teloone.au/${file}`), {});
    assert.equal(res.status, 200, file);
    assert.equal(res.headers.get('Content-Type'), type, file);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), read(file), file);
  }
});

const GAMES = ['slugle', 'hunch', 'sorted', 'reach', 'cluey', 'mend', 'dated', 'overland', 'splice', 'shunt'];

test('a game can be added to the home screen from its own page', () => {
  for (const game of GAMES) {
    const page = read(`${game}/index.html`).toString();
    assert.match(page, /<link rel="manifest" href="\.\.\/manifest\.json">/, game);
    assert.match(page, /<link rel="apple-touch-icon" sizes="180x180" href="\.\.\/icons\/apple-touch-icon\.png">/, game);
    assert.match(page, /name="apple-mobile-web-app-title" content="Dailies"/, game);
    assert.match(page, /<script src="\.\.\/pwa\.js"><\/script>/, game);
  }
});

test('shared results link to the site they came from, short, and the app and old addresses to the new one', () => {
  for (const file of ['index.html', ...GAMES.map(g => `${g}/index.html`)]) {
    const site = read(file).toString().match(/const SITE = .*/)[0];
    assert.match(site, /location\.host\b/, file);
    assert.match(site, /workers\\\.dev\$/, file);
    assert.match(site, /'dailies\.teloone\.au'/, file);
    assert.ok(!/https?:/.test(site), file);
  }
  for (const game of GAMES) {
    const site = read(`${game}/index.html`).toString().match(/const SITE = .*/)[0];
    assert.match(site, /appassets\\\.androidplatform\\\.net/, game);
    assert.ok(site.endsWith(`/${game}\`;`), game);
  }
});

test('a kept page loses its clock reading', async () => {
  const worker = await loadWorker();
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(read('index.html'));
  const served = await (await worker.fetch({ method: 'GET', url: 'https://dailies.teloone.au/', cf: { timezone: 'UTC' } })).text();
  globalThis.fetch = real;
  assert.match(served, /var serverClock=/);
  const rule = read('sw.js').toString().match(/html\.replace\((\/.*\/), ''\)/)[1];
  const stripped = served.replace(vm.runInNewContext(rule), '');
  assert.doesNotMatch(stripped, /serverClock/);
  assert.equal(stripped.length, read('index.html').toString().length);
});

test('the service worker keeps the home page’s files as the page asks for them', async () => {
  const on = {}, fetched = [], put = [];
  const scope = {
    addEventListener: (type, fn) => { on[type] = fn; }, location: new URL('https://dailies.teloone.au/sw.js'), URL, Response, console, setTimeout,
    fetch: async url => { fetched.push(url); return new Response(url.endsWith('index.html') ? read('index.html') : 'file'); },
    caches: { open: async () => ({ put: async key => { put.push(key); } }), match: async () => undefined },
    skipWaiting: () => {},
  };
  vm.runInNewContext(read('sw.js').toString(), scope);
  let done;
  on.install({ waitUntil(p) { done = p; } });
  await done;
  const page = read('index.html').toString();
  for (const file of ['shared.css', 'clock.js', 'today.js']) {
    const v = page.split(`"${file}`)[1].match(/^\?v=\d+/)[0];
    assert.ok(fetched.includes(`https://dailies.teloone.au/${file}${v}`), file);
    assert.ok(put.includes(`https://dailies.teloone.au/${file}`), file);
  }
  assert.ok(fetched.includes('https://dailies.teloone.au/pwa.js'));
});

test('no page links to an Android app file: no .apk, no /app, no releases repository', () => {
  // The Worker still answers /app for old links; no page links to the file.
  const pages = fs.readdirSync(WEB, { recursive: true }).filter(f => String(f).endsWith('.html'));
  assert.ok(pages.length >= 11);
  for (const file of pages) {
    const html = read(file).toString();
    assert.doesNotMatch(html, /\.apk\b/i, file);
    assert.doesNotMatch(html, /["'`](?:https?:\/\/[^"'`\s]*)?\/app\/?(?:[?#][^"'`]*)?["'`]/, file);
    assert.doesNotMatch(html, /[-/]releases\b|githubusercontent/i, file);
    assert.doesNotMatch(html, /Get the Android app|id="getApp"/, file);
  }
});

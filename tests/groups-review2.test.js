// The second review's points: a lost group is said, only the keeper removes, a played day is
// never blank, reports reach us by email, the share text has the code, the agree sheet's
// words, and the iPhone app's privacy manifest.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'web/groups.js');
const fresh = () => { delete require.cache[require.resolve(FILE)]; return require(FILE); };
const page = () => fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8');

function setup(t, answer) {
  const m = new Map();
  const ls = { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
  const was = { ls: Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), fetch: globalThis.fetch };
  Object.defineProperty(globalThis, 'localStorage', { value: ls, configurable: true, writable: true });
  globalThis.fetch = async () => answer();
  t.after(() => { if (was.ls) Object.defineProperty(globalThis, 'localStorage', was.ls); else delete globalThis.localStorage; globalThis.fetch = was.fetch; });
  return fresh();
}
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const GROUP = { id: 'familyfamily0001', name: 'Family', me: { id: 'samsamsamsamsam2', secret: 'x'.repeat(32) }, since: '2026-11-30', code: 'QHRN', until: 0, board: null, sent: {} };

// ---------------------------------------------------------------- a group is never dropped silently

test('a group the server says is gone is forgotten and named once; leaving yourself is not announced', async t => {
  const G = setup(t, () => json(404, { error: 'No such group', code: 'gone' }));
  G.put({ ...GROUP });
  assert.equal(await G.read(GROUP.id, '2026-12-03'), 'gone');
  assert.deepEqual(G.list(), []);
  assert.deepEqual(G.lost(), [{ id: GROUP.id, name: 'Family' }]);
  G.clearLost();
  assert.deepEqual(G.lost(), []);
  // Sending finds it gone too
  G.put({ ...GROUP });
  await G.send({ '2026-12-03': { hunch: { g: 1, w: 1, n: 4 } } }, '2026-12-03');
  assert.deepEqual(G.lost(), [{ id: GROUP.id, name: 'Family' }]);
  // Leave is your own doing: nothing to say
  G.clearLost();
  G.put({ ...GROUP });
  await G.leave(GROUP);
  assert.deepEqual(G.lost(), []);
});

test('the Groups page says it in one plain line, until dismissed or closed', () => {
  const p = page();
  assert.match(p, /const words = el\('p', '', `You’re no longer in \$\{x\.name\}\.`\);/);
  assert.match(p, /else if \(act === 'dismiss'\) \{ G\.clearLost\(\); drawGroups\(\); \}/);
  assert.match(p, /gsheet\.addEventListener\('close', \(\) => \{ G\.clearLost\(\); tellBack\(\); \}\);/);
});

// ---------------------------------------------------------------- the keeper

test('only the keeper is offered Remove from group', t => {
  const G = setup(t, () => json(200, {}));
  assert.equal(G.isKeeper({ ...GROUP, board: { keeper: GROUP.me.id } }), true);
  assert.equal(G.isKeeper({ ...GROUP, board: { keeper: 'someoneelse00001' } }), false);
  assert.equal(G.isKeeper({ ...GROUP, board: null }), false);
  assert.match(page(), /\$\('removeRow'\)\.hidden = !G\.isKeeper\(G\.find\(shown\)\);/);
});

test('a refusal for not being the keeper is read as such, not as the group gone', async t => {
  const G = setup(t, () => json(403, { error: 'Only the keeper can remove someone', code: 'not-keeper' }));
  G.put({ ...GROUP });
  const r = await G.remove(GROUP, 'miamiamiamiamia1');
  assert.deepEqual([r.ok, r.why], [false, 'keeper']);
  assert.equal(G.list().length, 1);
});

// ---------------------------------------------------------------- the week, round the world

test('a day with a result is never blank, wherever on Earth it was played', t => {
  const G = setup(t, () => json(200, {}));
  // Both joined on 2 December by the server's clock (UTC).
  const board = {
    members: [{ id: 'w', name: 'West', since: '2026-12-02' }, { id: 'e', name: 'East', since: '2026-12-02' }],
    days: {
      // UTC-12: joined in their evening of 1 December, and played it.
      '2026-12-01': { w: { hunch: { g: 2 } } },
      // UTC+14: it was already 3 December for them; they played that.
      '2026-12-03': { e: { sorted: { g: 1 } } },
    },
  };
  const week = Object.fromEntries(G.weekBoard(board, 'w', '2026-12-03').map(r => [r.name, r]));
  assert.deepEqual(week.West.week.slice(0, 4), [null, { points: 2, played: true, best: true }, { points: 0, played: false, best: false }, { points: 0, played: false, best: false }]);
  assert.equal(week.West.points, 2);
  assert.deepEqual(week.East.week.slice(0, 4), [null, null, { points: 0, played: false, best: false }, { points: 1, played: true, best: true }]);
  assert.equal(week.East.points, 1);
});

// ---------------------------------------------------------------- reports, sharing, agreeing

test('a report, after its second tap, is kept on the server and opens an email to us naming the group by its id', () => {
  const p = page();
  assert.match(p, /const SUPPORT = 'support@teloone\.au';/);
  assert.match(p, /location\.href = `mailto:\$\{SUPPORT\}\?subject=\$\{encodeURIComponent\(subject\)\}&body=\$\{encodeURIComponent\(body\)\}`/);
  assert.match(p, /if \(!arm\('report', 'reportPersonRow', 'reportPersonLabel', 'Tap again to report'\)\) return;\s*const g = G\.find\(shown\);\s*sendReport\('Report someone in a Dailies group', `Group: \$\{g\.name\} \(\$\{g\.id\}\)\\nPerson: \$\{them\.name\}/);
  assert.match(p, /sendReport\('Report a Dailies group', `Group: \$\{g\.name\} \(\$\{g\.id\}\)/);
  assert.equal((p.match(/G\.report\(g/g) || []).length, 2);
  // No mail app: the app says so, and the address is shown to copy
  assert.match(p, /if \(m\.type === 'noMail'\) openNoMail\(\);/);
  assert.match(p, /toApp\(\{ type: 'copy', text: SUPPORT \}\);/);
  const shell = fs.readFileSync(path.join(ROOT, 'ios/Shell/Shell.swift'), 'utf8'), main = fs.readFileSync(path.join(ROOT, 'app/src/main/java/com/matisseduffield/ladder/MainActivity.kt'), 'utf8');
  assert.match(shell, /guard !opened, url\.scheme == "mailto", let self else \{ return \}\s*self\.send\(\["type": "noMail"\]\)/);
  assert.match(shell, /case "copy":\s*if let text = msg\["text"\] as\? String, !text\.isEmpty, text\.count <= 200 \{ UIPasteboard\.general\.string = text \}/);
  assert.match(main, /if \(!opened && request\.url\.scheme == "mailto"\) send\(JSONObject\(\)\.put\("type", "noMail"\)\)/);
  assert.match(main, /"copy" -> msg\.optString\("text"\)/);
  // The server still keeps the row
  assert.match(fs.readFileSync(path.join(ROOT, 'worker/worker.js'), 'utf8').replace(/\r/g, ''), /async function noteReport\(env, report\) \{\n  await env\.DB\.prepare\(\n    'INSERT INTO reports/);
});

test('Invite shares the link and the code, so someone on the website can type it in the app', () => {
  assert.match(page(), /const text = `Join \$\{g\.name\} on Dailies: \$\{G\.inviteLink\(inviteCode\)\}, or enter the code \$\{inviteCode\} in Dailies\.`;/);
});

test('the agree sheet says who removes, and that agreeing accepts the terms, in its own text', () => {
  const p = page();
  const sheet = p.slice(p.indexOf('<dialog class="sheet" id="agreeSheet"'), p.indexOf('</dialog>', p.indexOf('id="agreeSheet"')));
  assert.match(sheet, /<p>Names must not be offensive or abusive\. People and groups can be reported, and we remove groups and people who break these rules\.<\/p>/);
  assert.match(sheet, /<p>By agreeing you accept the <a href="https:\/\/teloone\.au\/apps\/dailies\/terms\/" rel="noreferrer">Terms of use<\/a> and the <a href="https:\/\/teloone\.au\/apps\/dailies\/privacy\/" rel="noreferrer">Privacy policy<\/a>\.<\/p>\s*<button class="btn btn-primary" id="agreeBtn"/);
});

test('with three groups, an invite link says what to do', () => {
  assert.match(page(), /else if \(groups\.length >= G\.MAX_GROUPS\) parts\.push\(el\('p', 'gs-wait', `Leave a group to join \$\{f\.name\}\.`\)\);/);
});

test('a group card is pictures, not words: no key line, no lead line, and nothing left of the old styles', () => {
  const p = page();
  assert.doesNotMatch(p, /how many in the group have finished it today|gs-key|gc-lead|gc-stand|gcg/);
  assert.match(p, /b\.append\(top, gameIcons\(any\)\)/);
  assert.doesNotMatch(p, /\.pic \.note|agree-links/);
  assert.equal((p.match(/^\.gp-tabs \{/gm) || []).length, 1);
  assert.equal((p.match(/^\.brow \.nm \{/gm) || []).length, 1);
});

// ---------------------------------------------------------------- the iPhone app's privacy manifest

test('the privacy manifest declares what Groups and accounts collect, linked, not for tracking, for the app to work', () => {
  const xml = fs.readFileSync(path.join(ROOT, 'ios/App/PrivacyInfo.xcprivacy'), 'utf8');
  assert.match(xml, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  assert.match(xml, /NSPrivacyAccessedAPICategorySystemBootTime<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array><string>35F9\.1<\/string><\/array>/);
  const types = [...xml.matchAll(/<key>NSPrivacyCollectedDataType<\/key>\s*<string>(\w+)<\/string>\s*<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<true\/>\s*<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<false\/>\s*<key>NSPrivacyCollectedDataTypePurposes<\/key>\s*<array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality<\/string><\/array>/g)].map(m => m[1]);
  assert.deepEqual(types, ['NSPrivacyCollectedDataTypeEmailAddress', 'NSPrivacyCollectedDataTypeName', 'NSPrivacyCollectedDataTypeGameplayContent', 'NSPrivacyCollectedDataTypeOtherUserContent', 'NSPrivacyCollectedDataTypeUserID']);
  // UserDefaults only for the app group the home screen widget shares (ios/Shared/WidgetState.swift),
  // which is reason 1C8F.1, in the app's manifest and the widget's.
  for (const f of ['ios/App/App.swift', 'ios/App/Clock.swift', 'ios/Shell/Shell.swift']) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /UserDefaults/, f);
  assert.match(fs.readFileSync(path.join(ROOT, 'ios/Shared/WidgetState.swift'), 'utf8'), /UserDefaults\(suiteName: group\)/);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'ios/Shared/WidgetState.swift'), 'utf8'), /UserDefaults\.standard/);
  assert.match(fs.readFileSync(path.join(ROOT, 'ios/Widget/PrivacyInfo.xcprivacy'), 'utf8'), /NSPrivacyAccessedAPICategoryUserDefaults<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array><string>1C8F\.1<\/string><\/array>/);
  // The app also keeps the App Store update check's dates in UserDefaults.standard (CA92.1).
  assert.match(fs.readFileSync(path.join(ROOT, 'ios/App/StoreUpdate.swift'), 'utf8'), /UserDefaults\.standard/);
  assert.match(xml, /NSPrivacyAccessedAPICategoryUserDefaults<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array><string>1C8F\.1<\/string><string>CA92\.1<\/string><\/array>/);
});

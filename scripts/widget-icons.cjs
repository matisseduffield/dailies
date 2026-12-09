#!/usr/bin/env node
// The game icons for the home screen widgets, as pictures: a widget can't draw the
// home screen's SVGs. Reads them from web/index.html (GAMES) and writes one 168 px
// PNG for each game, for both phones:
//   app/src/main/res/drawable-nodpi/widget_<id>.png
//   ios/Shared/Games.xcassets/<id>.imageset/<id>.png
// Run again after an icon changes or a game is added: `node scripts/widget-icons.cjs`.
// Needs Playwright (npx playwright, or one installed globally).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const SIZE = 168;
const html = fs.readFileSync(path.join(ROOT, 'web/index.html'), 'utf8');
const svg = {};
for (const m of html.matchAll(/const ([A-Z]+) = '(<rect[^']*)';/g)) svg[m[1]] = m[2];
const games = [...html.matchAll(/\{ id: '([a-z]+)', name: '[^']+', line: '[^']+', icon: ([A-Z]+)/g)].map(m => [m[1], m[2]]);
if (games.length < 10 || games.some(([, icon]) => !svg[icon])) throw new Error('Could not read the games from web/index.html');

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
  const android = path.join(ROOT, 'app/src/main/res/drawable-nodpi');
  const ios = path.join(ROOT, 'ios/Shared/Games.xcassets');
  fs.mkdirSync(android, { recursive: true });
  fs.mkdirSync(ios, { recursive: true });
  fs.writeFileSync(path.join(ios, 'Contents.json'), JSON.stringify({ info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
  for (const [id, icon] of games) {
    await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block}</style><svg width="${SIZE}" height="${SIZE}" viewBox="0 0 64 64" fill="none">${svg[icon]}</svg>`);
    const png = await page.locator('svg').screenshot({ omitBackground: true });
    fs.writeFileSync(path.join(android, `widget_${id}.png`), png);
    const set = path.join(ios, `${id}.imageset`);
    fs.mkdirSync(set, { recursive: true });
    fs.writeFileSync(path.join(set, `${id}.png`), png);
    fs.writeFileSync(path.join(set, 'Contents.json'), JSON.stringify({
      images: [{ filename: `${id}.png`, idiom: 'universal' }],
      info: { author: 'xcode', version: 1 },
    }, null, 2) + '\n');
  }
  await browser.close();
  console.log(`${games.length} icons`);
})();

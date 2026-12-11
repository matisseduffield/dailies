// The picture a chat app shows beside a Dailies link (web/icons/share.png, 1200 x 630).
// This writes the page it is a picture of, with the app's own font, icon and the games' icons as the
// home page draws them, so a new game or a redrawn icon only needs the picture taken again:
//
//   node scripts/share-card.mjs > share-card.html
//
// then open share-card.html (kept beside this folder's web/, not committed) in a browser window
// 1200 x 630, take a picture of the page and save it as web/icons/share.png, under about 100 KB.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = file => fileURLToPath(new URL(file, import.meta.url));
const home = readFileSync(at('../web/index.html'), 'utf8');
const icons = [...home.matchAll(/^\s*\{ id: '\w+', name: '[^']+', line: '[^']*', icon: (\w+)/gm)].map(m => {
  const drawn = home.match(new RegExp(`const ${m[1]} = '([^']+)';`));
  if (!drawn) throw new Error(`no drawing for ${m[1]}`);
  return `<svg viewBox="0 0 64 64" fill="none">${drawn[1]}</svg>`;
});
if (icons.length < 10) throw new Error('the home page lists fewer games than expected');
const app = readFileSync(at('icon.svg'), 'utf8').replace(/ width="1024" height="1024"/, '');

process.stdout.write(`<!doctype html>
<meta charset="utf-8">
<style>
@font-face { font-family: "Hanken Grotesk"; src: url("web/fonts/hanken-grotesk-latin.woff2") format("woff2"); font-weight: 400 600; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; overflow: hidden; font-family: "Hanken Grotesk", sans-serif; color: #18296A; background: #F5F4EF;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 34px; }
.brand { display: flex; align-items: center; gap: 20px; font-size: 52px; font-weight: 600; letter-spacing: -.01em; }
.brand svg { width: 76px; height: 76px; border-radius: 18px; }
h1 { font-size: 88px; line-height: 1.18; font-weight: 600; letter-spacing: -.02em; text-align: center; -webkit-text-stroke: 1.5px #18296A; }
h1 b { font-weight: 600; display: inline-block; padding: 0 22px 6px; border-radius: 18px; background: #2F5BDA; color: #FFFFFF; -webkit-text-stroke: 1.5px #FFFFFF; }
.games { display: flex; gap: 14px; }
.games svg { width: 76px; height: 76px; }
</style>
<div class="brand">${app}Dailies</div>
<h1>Ten <b>puzzles</b>.<br>New every day.</h1>
<div class="games">${icons.join('')}</div>
`);

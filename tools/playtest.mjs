// Automated browser playtest: builds nothing, serves ./dist, drives the game with real key
// presses in headless Chrome, captures screenshots and fails on console errors.
// Usage: npm run build && node tools/playtest.mjs [outDir] [chromePath]
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const OUT = resolve(process.argv[2] ?? 'tools/out');
const CHROME = process.argv[3] ?? process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const DIST = resolve(process.env.DIST ?? 'dist');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.wasm': 'application/wasm', '.json': 'application/json' };

await mkdir(OUT, { recursive: true });
const server = createServer(async (req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const file = join(DIST, url === '/' ? 'index.html' : url);
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
}).listen(0);
const port = server.address().port;

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error' && !/fonts\.g|ERR_|net::/.test(m.text())) errors.push(`console: ${m.text()}`);
});

const results = {};
const shot = async (name) => page.screenshot({ path: join(OUT, `${name}.png`) });
const state = () => page.evaluate(() => window.unbound.debugApi().state());
const hold = async (keys, ms) => {
  for (const k of keys) await page.keyboard.down(k);
  await page.waitForTimeout(ms);
  for (const k of keys) await page.keyboard.up(k);
};

try {
  await page.goto(`http://localhost:${port}/`);
  await page.waitForFunction(() => document.querySelector('#loading')?.classList.contains('done') || document.querySelector('#loading')?.classList.contains('error'), null, { timeout: 120000 });
  const loadErr = await page.evaluate(() => document.querySelector('#loading').classList.contains('error') ? document.querySelector('#load-msg').textContent : null);
  if (loadErr) throw new Error(loadErr);
  await page.waitForTimeout(2500);
  await shot('01_menu');

  // Use the real menu, with real mouse clicks (this is how a player starts the game).
  await page.waitForTimeout(1200);
  // Hit test: the element under each menu button's centre must be the button itself (nothing invisible on top).
  results.hitTest = await page.evaluate(() =>
    [...document.querySelectorAll('#main nav button')].map((b) => {
      const r = b.getBoundingClientRect();
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { label: b.textContent.trim().split(' ')[0], ok: top === b || b.contains(top), top: top?.id || top?.className || top?.tagName };
    }),
  );
  for (const h of results.hitTest) if (!h.ok) errors.push(`menu: "${h.label}" is covered by ${h.top}`);
  await page.click('#main [data-screen="controls"]', { timeout: 30000 });
  await page.waitForTimeout(400);
  if (!(await page.isVisible('#controls'))) errors.push('menu: Controls button did not open the controls screen');
  await page.click('#controls .back', { timeout: 30000 });
  await page.waitForTimeout(400);
  await page.click('#main [data-action="solo"]', { timeout: 30000 });
  await page.waitForTimeout(2500);
  if ((await state()).mode !== 'solo') errors.push('menu: clicking Play did not start the game');
  await shot('02_start');
  results.start = await state();
  if (results.start.players.some((p) => p.feet.y < -0.2)) errors.push('spawn: a player fell through the floor');

  // Walk forward toward the stepping stones and stop at the edge.
  await hold(['KeyW'], 900);
  await page.waitForTimeout(600);
  await shot('03_walk');
  results.afterWalk = await state();

  // Run and jump the first gap.
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(450);
  await page.keyboard.press('Space');
  await page.waitForTimeout(700);
  await shot('04_jump');
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyW');
  await page.waitForTimeout(1200);
  await shot('05_after_jump');
  results.afterJump = await state();

  // Switch character and look back at the chain.
  await page.keyboard.press('Tab');
  await page.evaluate(() => {
    const c = window.unbound.debugApi().cam;
    c.yaw += 2.3;
    c.pitch = -0.35;
  });
  await page.waitForTimeout(1200);
  await shot('06_chain_view');

  // Perf overlay
  await page.keyboard.press('F3');
  await page.waitForTimeout(1500);
  await shot('07_perf');
  results.final = await state();
  results.perf = await page.evaluate(() => document.querySelector('#perf').textContent);

  // Emote wheel quick-pick, crouch and crawl keys.
  await page.keyboard.press('Digit2');
  await page.waitForTimeout(800);
  results.emote = (await state()).players.map((p) => p.emote);
  if (!results.emote.includes('Macarena_Dance')) errors.push('emote: key 2 did not start the Macarena');
  await shot('07b_emote');
  await page.keyboard.press('KeyW');
  await page.keyboard.press('KeyC');
  await page.waitForTimeout(700);
  results.crouch = (await state()).players.map((p) => p.stance);
  await page.keyboard.press('KeyZ');
  await page.waitForTimeout(900);
  results.crawl = (await state()).players.map((p) => p.stance);
  await shot('07c_crawl');
  await page.keyboard.press('KeyZ');
  await page.waitForTimeout(600);
  if (!results.crouch.includes('crouch')) errors.push('crouch: C did not crouch');
  if (!results.crawl.includes('crawl')) errors.push('crawl: Z did not go prone');
  // The Gallery: prompt shows at the slide gate.
  await page.evaluate(() => window.unbound.debugApi().warp(4));
  await page.waitForTimeout(1200);
  results.galleryPrompt = await page.evaluate(() => document.querySelector('#prompt').textContent);
  await shot('07d_gallery');

  // Local co-op: player 2 on the arrow keys moves independently of player 1.
  await page.keyboard.press('F3');
  await page.evaluate(() => window.unbound.debugApi().start('coop'));
  await page.waitForTimeout(1500);
  const before = await state();
  await hold(['ArrowUp'], 1200);
  await page.waitForTimeout(400);
  const after = await state();
  results.coop = {
    p1Moved: Math.hypot(after.players[0].feet.x - before.players[0].feet.x, after.players[0].feet.z - before.players[0].feet.z),
    p2Moved: Math.hypot(after.players[1].feet.x - before.players[1].feet.x, after.players[1].feet.z - before.players[1].feet.z),
  };
  // Software WebGL runs only a few physics ticks per second, so the distance is small; it must be clearly non-zero.
  if (!(results.coop.p2Moved > 0.1 && results.coop.p1Moved < 0.05)) errors.push('coop: player 2 did not move independently with the arrow keys');
  await shot('08_coop');

  // Lava death → respawn at checkpoint.
  await page.evaluate(() => {
    // Drop the whole team (chain intact) into the lava.
    window.unbound.debugApi().sim.respawn([{ x: 0, y: -5.9, z: 8 }, { x: 1, y: -5.9, z: 8 }]);
  });
  await page.waitForTimeout(1500);
  const r = await state();
  results.respawn = r.players.map((p) => p.feet);
  if (!r.players.every((p) => p.feet.y > -1)) errors.push('respawn: players not back on the start shelf after lava');
} catch (e) {
  errors.push(`test: ${e.message}`);
  await shot('error').catch(() => undefined);
} finally {
  await browser.close();
  server.close();
}

console.log(JSON.stringify(results, null, 2));
if (errors.length) {
  console.error('ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('playtest ok');

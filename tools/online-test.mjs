// Online co-op end-to-end test: a local PeerJS signalling server, the built game served from
// ./dist, and two headless Chrome pages — one hosts, one joins with the room code through the
// real menus. Checks the lobby, start, input from the client moving its character on the host,
// frames reaching the client, emotes, a client leaving and the host leaving.
// Usage: npm run build && node tools/online-test.mjs [outDir]
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright-core';

const OUT = resolve(process.argv[2] ?? 'tools/out');
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const DIST = resolve(process.env.DIST ?? 'dist');
const PEER_PORT = 9417;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.glb': 'model/gltf-binary', '.wasm': 'application/wasm', '.json': 'application/json' };

await mkdir(OUT, { recursive: true });
const peerServer = spawn(process.execPath, ['node_modules/peer/dist/bin/peerjs.js', '--host', '127.0.0.1', '--port', String(PEER_PORT), '--path', '/'], { stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((r) => setTimeout(r, 1500));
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
const base = `http://localhost:${port}/?peer=127.0.0.1:${PEER_PORT}`;

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-features=WebRtcHideLocalIpsWithMdns'],
});
const errors = [];
const results = {};
async function open(name) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 } });
  // Low quality keeps two software-rendered pages responsive.
  await ctx.addInitScript(() => localStorage.setItem('unbound.settings.v1', JSON.stringify({ quality: 'low', renderScale: 0.6 })));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name} pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/fonts\.g|net::|ERR_/.test(m.text())) errors.push(`${name} console: ${m.text()}`);
  });
  return page;
}
const loaded = (p) => p.waitForFunction(() => document.querySelector('#loading')?.classList.contains('done'), null, { timeout: 120000 });
const state = (p) => p.evaluate(() => window.unbound.debugApi().state());
const waitState = (p, fn, arg, ms = 90000) => p.waitForFunction(fn, arg, { timeout: ms, polling: 250 });

const host = await open('host');
const guest = await open('guest');
try {
  await host.goto(base);
  await loaded(host);
  // Host through the menus.
  await host.click('#main [data-action="online"]');
  await host.fill('#net-name', 'Hostess');
  await host.click('#net-host');
  await host.waitForFunction(() => document.querySelector('#lobby')?.classList.contains('on'), null, { timeout: 30000 });
  const code = (await host.textContent('#lobby-code')).trim();
  results.code = code;
  if (!/^[A-Z0-9]{5}$/.test(code)) errors.push(`host: bad room code "${code}"`);
  await host.selectOption('#lobby-level', 'foundry');

  // The guest opens the invite link: the code is filled in already.
  await guest.goto(`${base}&join=${code}`);
  await loaded(guest);
  if (!(await guest.isVisible('#online'))) errors.push('guest: invite link did not open the online screen');
  if ((await guest.inputValue('#net-code')) !== code) errors.push('guest: invite link did not fill the code');
  await guest.fill('#net-name', 'Guesty');
  await guest.click('#net-join');
  await guest.waitForFunction(() => document.querySelector('#lobby')?.classList.contains('on'), null, { timeout: 30000 });
  await host.waitForFunction(() => document.querySelectorAll('#lobby-list li:not(.empty)').length === 2, null, { timeout: 15000 });
  results.lobbyHost = await host.$$eval('#lobby-list li', (l) => l.map((e) => e.textContent));
  results.startDisabledBeforeReady = await host.$eval('#lobby-start', (b) => b.hasAttribute('disabled'));
  await guest.screenshot({ path: join(OUT, '20_guest_lobby.png') });
  await guest.click('#lobby-ready');
  await host.waitForFunction(() => !document.querySelector('#lobby-start').hasAttribute('disabled'), null, { timeout: 15000 });
  await host.screenshot({ path: join(OUT, '20_host_lobby.png') });
  await host.click('#lobby-start');

  await waitState(host, () => { const s = window.unbound.debugApi().state(); return s.mode === 'host' && !s.loading; });
  await waitState(guest, () => { const s = window.unbound.debugApi().state(); return s.mode === 'client' && !s.loading && s.buffer > 2; });
  const h0 = await state(host);
  const g0 = await state(guest);
  results.started = { host: { level: h0.level, names: h0.names }, guest: { level: g0.level, names: g0.names, me: g0.me, buffer: g0.buffer } };
  if (g0.level !== 'foundry' || h0.level !== 'foundry') errors.push('start: level picked in the lobby was not loaded on both');
  if (g0.me !== 1) errors.push(`guest: expected to control player 2, got ${g0.me}`);

  // The guest walks forward; the host's simulation must move player 2, and the guest must see it.
  await guest.bringToFront();
  await guest.keyboard.down('KeyW');
  await guest.waitForTimeout(3000);
  await guest.keyboard.up('KeyW');
  await guest.waitForTimeout(1500);
  const h1 = await state(host);
  const g1 = await state(guest);
  const moved = (a, b, i) => Math.hypot(b.players[i].feet.x - a.players[i].feet.x, b.players[i].feet.z - a.players[i].feet.z);
  results.move = { hostSeesP2: moved(h0, h1, 1), hostSeesP1: moved(h0, h1, 0), guestSeesP2: moved(g0, g1, 1) };
  if (!(results.move.hostSeesP2 > 0.3)) errors.push('input: the guest pressing W did not move player 2 on the host');
  if (!(results.move.guestSeesP2 > 0.3)) errors.push('frames: the guest did not see its own character move');
  // Positions agree (the guest draws ~0.1 s behind the host).
  results.sync = Math.hypot(h1.players[1].feet.x - g1.players[1].feet.x, h1.players[1].feet.z - g1.players[1].feet.z);
  if (results.sync > 0.5) errors.push(`sync: guest and host disagree on player 2 by ${results.sync.toFixed(2)} m`);
  await guest.screenshot({ path: join(OUT, '21_guest_play.png') });
  await host.screenshot({ path: join(OUT, '21_host_play.png') });

  // Emote from the guest → plays on both screens.
  await guest.keyboard.press('Digit2');
  await host.waitForFunction(() => window.unbound.debugApi().state().players[1]?.emote === 'Macarena_Dance', null, { timeout: 15000 }).catch(() => errors.push('emote: guest emote did not play on the host'));
  await guest.waitForFunction(() => window.unbound.debugApi().state().players[1]?.emote === 'Macarena_Dance', null, { timeout: 15000 }).catch(() => errors.push('emote: guest emote did not play on the guest'));
  // Host jumps: the guest sees player 1 leave the ground.
  await host.bringToFront();
  await host.keyboard.press('Space');
  await guest.waitForFunction(() => window.unbound.debugApi().state().players[0]?.grounded === false, null, { timeout: 15000 }).catch(() => errors.push('frames: the guest did not see the host jump'));
  await guest.screenshot({ path: join(OUT, '22_guest_emote.png') });

  // Respawn requested by the guest (R) → the host respawns the team.
  await guest.bringToFront();
  await guest.keyboard.press('KeyR');
  await guest.waitForTimeout(1500);
  const h2 = await state(host);
  results.respawn = h2.players.map((p) => p.feet);

  // The host leaves: the guest is told and returns to the online screen.
  await host.evaluate(() => document.querySelector('[data-action="quit"]').click());
  await guest.waitForFunction(() => document.querySelector('#online')?.classList.contains('on'), null, { timeout: 30000 }).catch(() => errors.push('host left: the guest was not sent back to the online screen'));
  results.hostLeftMessage = await guest.textContent('#net-status');
  await guest.screenshot({ path: join(OUT, '23_guest_host_left.png') });

  // Second room: the guest leaves mid-game; the host keeps going with player 2 idle.
  await host.click('#main [data-action="online"]');
  await host.click('#net-host');
  await host.waitForFunction(() => document.querySelector('#lobby')?.classList.contains('on'), null, { timeout: 30000 });
  const code2 = (await host.textContent('#lobby-code')).trim();
  await guest.fill('#net-code', code2);
  await guest.click('#net-join');
  await guest.waitForFunction(() => document.querySelector('#lobby')?.classList.contains('on'), null, { timeout: 30000 });
  await guest.click('#lobby-ready');
  await host.waitForFunction(() => !document.querySelector('#lobby-start').hasAttribute('disabled'), null, { timeout: 15000 });
  await host.click('#lobby-start');
  await waitState(guest, () => { const s = window.unbound.debugApi().state(); return s.mode === 'client' && s.buffer > 2; });
  await guest.evaluate(() => document.querySelector('[data-action="quit"]').click());
  await host.waitForFunction(() => window.unbound.debugApi().state().players[1]?.on === 0, null, { timeout: 20000 }).catch(() => errors.push('guest left: the host did not mark player 2 as gone'));
  results.afterGuestLeft = (await state(host)).mode;
  await host.screenshot({ path: join(OUT, '24_host_guest_left.png') });
} catch (e) {
  errors.push(`test: ${e.message}`);
  await host.screenshot({ path: join(OUT, 'online_error_host.png') }).catch(() => undefined);
  await guest.screenshot({ path: join(OUT, 'online_error_guest.png') }).catch(() => undefined);
} finally {
  await browser.close();
  server.close();
  peerServer.kill();
}

console.log(JSON.stringify(results, null, 2));
if (errors.length) {
  console.error('ERRORS:\n' + errors.join('\n'));
  process.exit(1);
}
console.log('online test ok');

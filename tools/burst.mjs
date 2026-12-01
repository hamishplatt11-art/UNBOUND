// Frame-burst capture for animation review: node tools/burst.mjs <name> <steps...>
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const DIST = '/home/claude/UNBOUND/dist';
const T = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
const server = createServer(async (q, r) => { const u = decodeURIComponent(q.url.split('?')[0]); const f = join(DIST, u === '/' ? 'index.html' : u); try { const d = await readFile(f); r.writeHead(200, { 'content-type': T[extname(f)] ?? 'application/octet-stream' }); r.end(d); } catch { r.writeHead(404); r.end(); } }).listen(0);
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 800, height: 600 } });
await p.addInitScript(() => { try { localStorage.setItem('unbound.settings.v1', JSON.stringify({ quality: 'low', renderScale: 0.7 })); } catch {} });
p.on('pageerror', (e) => console.log('ERR', e.message));
await p.goto(`http://localhost:${server.address().port}/`);
await p.waitForFunction(() => !document.querySelector('#loading'), null, { timeout: 120000 });
await p.evaluate(() => window.unbound.debugApi().start('solo'));
await p.waitForTimeout(1200);
let n = 0;
const name = process.argv[2];
for (const s of process.argv.slice(3)) {
  const i = s.indexOf(':'); const k = s.slice(0, i); const a = s.slice(i + 1);
  if (k === 'cam') { const [y, pi, z] = a.split(',').map(Number); await p.evaluate(([y, pi, z]) => { const c = window.unbound.debugApi().cam; c.yaw = y; c.pitch = pi; c.look(0, 0, z); }, [y, pi, z]); }
  if (k === 'down') await p.keyboard.down(a);
  if (k === 'up') await p.keyboard.up(a);
  if (k === 'press') await p.keyboard.press(a);
  if (k === 'wait') await p.waitForTimeout(Number(a));
  if (k === 'eval') console.log(await p.evaluate(a));
  if (k === 'burst') { const [count, gap] = a.split(',').map(Number); for (let j = 0; j < count; j++) { await p.screenshot({ path: `/tmp/burst/${name}_${String(n++).padStart(2, '0')}.png` }); await p.waitForTimeout(gap); } }
}
await b.close(); server.close();

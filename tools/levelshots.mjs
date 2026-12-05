import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const DIST='/home/claude/UNBOUND/dist';
const T={'.html':'text/html','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.glb':'model/gltf-binary','.wasm':'application/wasm','.json':'application/json'};
const server=createServer(async(q,r)=>{const u=decodeURIComponent(q.url.split('?')[0]);const f=join(DIST,u==='/'?'index.html':u);try{const d=await readFile(f);r.writeHead(200,{'content-type':T[extname(f)]??'application/octet-stream'});r.end(d)}catch{r.writeHead(404);r.end()}}).listen(0);
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:1280,height:720}});
p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto(`http://localhost:${server.address().port}/`);
await p.waitForFunction(()=>document.querySelector('#loading')?.classList.contains('done'),null,{timeout:120000});
for (const [lv, cps] of JSON.parse(process.argv[2])) {
  await p.evaluate((l)=>window.unbound.debugApi().start('solo', l, 2), lv);
  await p.waitForFunction((l)=>{const s=window.unbound.debugApi().state();return s.level===l&&!s.loading},lv,{timeout:90000});
  for (const [k,yaw,pitch] of cps){
    await p.evaluate(([i,y,pi])=>{const a=window.unbound.debugApi();a.warp(i);a.cam.yaw=y;a.cam.pitch=pi;},[k,yaw,pitch]);
    await p.waitForTimeout(2500);
    await p.screenshot({path:`/tmp/pt/${lv}_${k}_${yaw}.png`});
  }
}
await b.close();server.close();

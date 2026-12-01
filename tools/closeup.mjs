import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const DIST='/home/claude/UNBOUND/dist';
const T={'.html':'text/html','.js':'text/javascript','.css':'text/css','.jpg':'image/jpeg','.glb':'model/gltf-binary'};
const server=createServer(async(q,r)=>{const u=decodeURIComponent(q.url.split('?')[0]);const f=join(DIST,u==='/'?'index.html':u);try{const d=await readFile(f);r.writeHead(200,{'content-type':T[extname(f)]??'application/octet-stream'});r.end(d)}catch{r.writeHead(404);r.end()}}).listen(0);
const b=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
const p=await b.newPage({viewport:{width:Number(process.env.VW||1280),height:Number(process.env.VH||720)}});await p.addInitScript(()=>{try{localStorage.setItem('unbound.settings.v1',JSON.stringify({quality:'low',renderScale:0.6}))}catch{}});
p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto(`http://localhost:${server.address().port}/`);
await p.waitForFunction(()=>document.querySelector('#loading')?.classList.contains('done'),null,{timeout:120000});
await p.evaluate(()=>{const a=window.unbound.debugApi();a.start('solo');});
await p.waitForTimeout(1500);
const steps = process.argv.slice(2);
for (const s of steps){
  const i=s.indexOf(':');const kind=s.slice(0,i);const arg=s.slice(i+1);
  if(kind==='cam'){const [yaw,pitch,zoom]=arg.split(',').map(Number);await p.evaluate(([y,pi,z])=>{const c=window.unbound.debugApi().cam;c.yaw=y;c.pitch=pi;c.look(0,0,z)},[yaw,pitch,zoom]);}
  if(kind==='hold'){const [k,ms]=arg.split(',');await p.keyboard.down(k);await p.waitForTimeout(Number(ms));}
  if(kind==='up'){await p.keyboard.up(arg);}
  if(kind==='press'){await p.keyboard.press(arg);}
  if(kind==='wait'){await p.waitForTimeout(Number(arg));}
  if(kind==='shot'){await p.screenshot({path:`/tmp/pt/${arg}.png`});}
  if(kind==='eval'){console.log(await p.evaluate(arg));}
}
await b.close();server.close();

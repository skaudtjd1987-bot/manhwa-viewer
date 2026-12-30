// Real browser CacheStorage + service-worker revision upgrade fixture.
// The old worker is synthetic; replacement worker and repaired engine files
// are the actual candidate checkout. Existing integration suite covers full app.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,statSync,createReadStream} from 'node:fs';
import {resolve,sep,extname} from 'node:path';
import {createHash} from 'node:crypto';
import {chromium,webkit} from 'playwright';
const root=process.cwd(), src=readFileSync(resolve(root,'sw.js'),'utf8');
const release=src.match(/const CACHE_VERSION = "([^"]+)"/)?.[1]; assert.ok(release);
const iPad=release.startsWith('lmx-');
const previous=iPad?'lmx-pwa-v2527-muse-lotto-ebook-pinball':'lmp-pwa-v1831-muse-lotto-ebook-pinball';
const healthy='vendor/libarchive-worker.js';
const shortWasm='vendor/libarchive.wasm';
const falseHtml='vendor/ffmpeg-core.js';
const empty='vendor/libarchive-factory.js';
const testPaths=[healthy,shortWasm,falseHtml,empty];
const full=Object.fromEntries(testPaths.map(p=>[p,readFileSync(resolve(root,p))]));
const sha=b=>createHash('sha256').update(b).digest('hex');
const expected=Object.fromEntries(testPaths.map(p=>[p,{size:full[p].length,sha:sha(full[p])}]));
const hitCounts={}, browserName=process.env.LUNERA_BROWSER==='webkit'?'webkit':'chromium';
let upgrade=false;
const fixtureWorker='self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));self.addEventListener("message",e=>{if(e.data?.type==="lmp-release-info")e.ports[0]?.postMessage({cache:'+JSON.stringify(previous)+'})})';
const types={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.wasm':'application/wasm','.css':'text/css','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2'};
const enginePaths=new Set([...Object.keys(expected),'vendor/ffmpeg-core.wasm','vendor/ffmpeg-worker.js','vendor/model-storage.js']);
const server=createServer((req,res)=>{
 try{
  const p=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname).replace(/^\//,'');
  if(p==='sw.js'){res.writeHead(200,{'Content-Type':'application/javascript','Cache-Control':'no-cache'});res.end(upgrade?src:fixtureWorker);return}
  if(p===''||p==='index.html'){res.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'});res.end('<!doctype html><title>Offline engine upgrade fixture</title>');return}
  if(enginePaths.has(p)){
   const f=resolve(root,p);assert.ok(f.startsWith(root+sep));const st=statSync(f);
   hitCounts[p]=(hitCounts[p]||0)+1;res.writeHead(200,{'Content-Type':types[extname(p)]||'application/octet-stream','Content-Length':st.size,'Cache-Control':'no-store'});createReadStream(f).pipe(res);return;
  }
  // Shell fixture only: actual shell and UI are covered by muse-integration.mjs.
  res.writeHead(200,{'Content-Type':types[extname(p)]||'application/octet-stream','Cache-Control':'no-store'});res.end('fixture');
 }catch(e){res.writeHead(500);res.end(String(e));}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+'/';
const browser=await (browserName==='webkit'?webkit:chromium).launch({headless:true});
let context;
try{
 context=await browser.newContext({serviceWorkers:'allow'});const page=await context.newPage();
 await page.goto(url);
 await page.evaluate(async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;});
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:30000});
 const before=await page.evaluate(async({old,paths,bytes})=>{
   const c=await caches.open(old);
   // Old cache contains a valid engine, a valid-WASM-header truncated body,
   // full-length HTML masquerading under JS MIME, and an empty JS response.
   const bodies=[
     new Uint8Array(bytes.healthy),
     Uint8Array.from([0,97,115,109,1,0,0,0]),
     '<!doctype html>'.padEnd(bytes.falseHtmlSize,' '),
     ''
   ];
   for(let i=0;i<paths.length;i++)await c.put(new URL(paths[i],location.href).href,new Response(bodies[i],{headers:{'Content-Type':i===1?'application/wasm':'application/javascript'}}));
   const sizes=[];
   for(const p of paths){const r=await c.match(new URL(p,location.href).href);if(!r)throw Error('old fixture missing '+p);sizes.push((await r.arrayBuffer()).byteLength);}
   return sizes;
 },{old:previous,paths:testPaths,bytes:{healthy:[...full[healthy]],falseHtmlSize:full[falseHtml].length}});
 assert.deepEqual(before,[full[healthy].length,8,full[falseHtml].length,0],'real old CacheStorage fixtures present');
 console.log('Actual old CacheStorage fixture sizes',JSON.stringify(before));
 upgrade=true;await page.evaluate(async()=>{const r=await navigator.serviceWorker.getRegistration();await r.update()});
 await page.waitForFunction(async wanted=>{
   if(!navigator.serviceWorker.controller)return false;
   const ch=new MessageChannel();
   return await new Promise(resolve=>{const timeout=setTimeout(()=>{ch.port1.close();resolve(false)},1000);ch.port1.onmessage=e=>{clearTimeout(timeout);ch.port1.close();resolve(e.data?.cache===wanted)};navigator.serviceWorker.controller.postMessage({type:'lmp-release-info'},[ch.port2]);});
 },release,{timeout:180000});
 for(const p of [shortWasm,falseHtml,empty])assert.equal(hitCounts[p],1,'invalid cached engine was fetched exactly once: '+p);
 assert.equal(hitCounts[healthy]||0,0,'healthy pinned engine reused without download');
 console.log('Repair vs reuse actual HTTP GET counts',JSON.stringify(Object.fromEntries(testPaths.map(p=>[p,hitCounts[p]||0]))));
 // Stop source server so repaired assets must be served by the replacement
 // worker offline; no HTTP cache reuse because every engine response is no-store.
 server.closeAllConnections?.();await new Promise(r=>server.close(r));
 assert.equal(server.listening,false);
 const repaired=await page.evaluate(async paths=>{
   const values={};
   for(const p of paths){const r=await fetch(new URL(p,location.href),{cache:'no-store'});if(r.status!==200)throw Error(p+' HTTP '+r.status);
     const bytes=await r.arrayBuffer();
     const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
     values[p]={size:bytes.byteLength,sha:digest};
   }
   return values;
 },testPaths);
 assert.deepEqual(repaired,expected,'offline repaired and reused engine bytes must equal actual repository assets');
 console.log('Actual SW upgrade, pinned payload and offline repair PASS:',release,browserName,JSON.stringify(repaired));
}finally{await context?.close();await browser.close();if(server.listening){server.closeAllConnections?.();await new Promise(r=>server.close(r));}}

import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createReadStream,statSync} from 'node:fs';
import {resolve,extname,sep,join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {chromium,webkit} from 'playwright';
const root=process.cwd(), browserType=process.env.LUNERA_BROWSER==='webkit'?webkit:chromium;
const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.css':'text/css','.wasm':'application/wasm','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2'};
const server=createServer((req,res)=>{try{const path=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);const f=resolve(root,'.'+(path==='/'?'/index.html':path));if(!f.startsWith(root+sep))throw Error('outside');const st=statSync(f);if(!st.isFile())throw Error('not file');res.writeHead(200,{'Content-Type':mime[extname(f)]||'application/octet-stream','Content-Length':st.size,'Cache-Control':'no-cache'});createReadStream(f).pipe(res);}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+'/';
const profile=await mkdtemp(join(tmpdir(),'lunera-muse-'));let context,page,navigationResponse;const errors=[];
async function launch(offline=false){
 context=await browserType.launchPersistentContext(profile,{headless:true,viewport:{width:390,height:844},hasTouch:true,offline:offline&&process.env.LUNERA_BROWSER!=='webkit',proxy:offline?{server:'http://127.0.0.1:1',bypass:'127.0.0.1,localhost'}:undefined});
 page=context.pages()[0]||await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 navigationResponse=await page.goto(url,{waitUntil:'domcontentloaded',timeout:90000});assert.ok(navigationResponse?.ok(),'entry renders with valid response');
}

try{
 await launch();await page.waitForFunction(()=>window.LMP_RELEASE&&window.__pwa);
 const release=await page.evaluate(()=>({...window.LMP_RELEASE,pageCache:window.__pwa.pageCache}));assert.equal(release.cache,release.pageCache);
 assert.equal(await page.locator('[data-lmp-version]').first().innerText(),release.version+' · '+release.edition);
 assert.ok(await page.evaluate(()=>document.styleSheets&&[...document.styleSheets].some(x=>x.href?.endsWith('/css/design-system.css'))));
 await page.waitForFunction(()=>navigator.serviceWorker.controller!==null,null,{timeout:180000});
 // WebKit persistent storage can expose a missing direct CacheStorage entry even after control.
 // Record the cache and controlling release, then require the actual identical CSS during cold offline boot.
 const cssProbe=await page.evaluate(async()=>{
   const url=new URL('css/design-system.css',location.href).href,c=await caches.open(window.LMP_RELEASE.cache);
   const hit=await c.match(url,{ignoreSearch:true,ignoreVary:true});
   const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw Error('online CSS fetch '+response.status);
   const bytes=await response.arrayBuffer(),digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
   const channel=new MessageChannel(),reported=await new Promise(resolve=>{const timer=setTimeout(()=>{channel.port1.close();resolve(null);},5000);channel.port1.onmessage=e=>{clearTimeout(timer);channel.port1.close();resolve(e.data?.cache);};navigator.serviceWorker.controller.postMessage({type:'lmp-release-info'},[channel.port2]);});
   return {url,hit:!!hit,count:(await c.keys()).length,cssKeys:(await c.keys()).map(x=>x.url).filter(x=>/\.css(?:\?|$)/.test(x)),digest,reported,estimate:navigator.storage?.estimate?await navigator.storage.estimate():null};
 }); console.log('Direct precache diagnostic',JSON.stringify(cssProbe));assert.equal(cssProbe.reported,release.cache);assert.ok(cssProbe.digest);
 // Real double-touch menu toggle and full-screen geometry (390x844 touch viewport).
 async function doubleTap(){
  const b=await page.locator('#lbe-scroll').boundingBox();assert.ok(b);
  const x=b.x+b.width/2,y=b.y+b.height*0.56;
  await page.touchscreen.tap(x,y);await page.touchscreen.tap(x,y);
 }
 async function readerBox(){return page.locator('#lbe-scroll').evaluate(e=>({width:e.clientWidth,height:e.clientHeight,top:e.getBoundingClientRect().top,scrollTop:e.scrollTop,scrollLeft:e.scrollLeft}));}
 async function menuHidden(){await page.locator('#lbe-chrome').waitFor({state:'hidden'});await page.locator('#lbe-footer').waitFor({state:'hidden'});}
 async function menuVisible(){await page.locator('#lbe-chrome').waitFor({state:'visible'});await page.locator('#lbe-footer').waitFor({state:'visible'});}
 // Directly navigate via the existing launch control handler (the workspace tab is orthogonal).
 await page.locator('#lbe-launch').evaluate(e=>e.click());await page.locator('#lbe-dialog[open]').waitFor();
 await page.locator('#lbe-file').setInputFiles({name:'muse-test.txt',mimeType:'text/plain',buffer:Buffer.from(('LUNERA 독서 테스트. 반복되는 긴 문장입니다.\n').repeat(900))});
 await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible',timeout:30000});
 await menuHidden();const full=await readerBox();assert.ok(full.height>=800&&full.width>=380,'reader actually fills viewport '+JSON.stringify(full));
 await doubleTap();await menuVisible();const open=await readerBox(),chrome=await page.locator("#lbe-chrome").boundingBox(),footer=await page.locator("#lbe-footer").boundingBox();assert.ok(open.height<full.height&&open.height>0,"controls reserve their own space");assert.equal(open.width,full.width);assert.ok(open.top>=chrome.y+chrome.height-1&&open.top+open.height<=footer.y+1,"menu/footer do not overlap reader hit area");
 await doubleTap();await menuHidden();const restored=await readerBox();assert.equal(restored.scrollTop,full.scrollTop);assert.equal(restored.height,full.height);assert.equal(restored.top,full.top);
 await doubleTap();await menuVisible();
 await page.locator('#lbe-page-mode').click();
 await page.locator('#lbe-dialog[data-reading-mode=page]').waitFor();const pageBox=await readerBox();await doubleTap();await menuHidden();assert.equal((await readerBox()).height,full.height);assert.ok((await readerBox()).height>pageBox.height);assert.equal((await readerBox()).scrollLeft,pageBox.scrollLeft);
 await doubleTap();await menuVisible();await page.locator('#lbe-page-mode').click();
 await page.locator('#lbe-auto-toggle').waitFor({state:'visible',timeout:30000});
 await page.locator('#lbe-auto-speed').selectOption('80');await page.locator('#lbe-auto-toggle').click();await menuHidden();
 await page.waitForFunction(()=>document.querySelector('#lbe-scroll').scrollTop>=20,null,{timeout:10000});
 // Single real touch stops immediately. A second touch restarts the three-second timer.
 const tapAtBody=async()=>{const b=await page.locator('#lbe-scroll').boundingBox();await page.touchscreen.tap(b.x+b.width/2,b.y+b.height*.56);};
 await tapAtBody();const paused=(await readerBox()).scrollTop;await page.waitForTimeout(1600);assert.equal((await readerBox()).scrollTop,paused,'single touch pauses immediately');
 await tapAtBody();await page.waitForTimeout(2650);assert.equal((await readerBox()).scrollTop,paused,'second touch resets the three second countdown');
 await page.waitForFunction(pos=>document.querySelector('#lbe-scroll').scrollTop>pos,paused,{timeout:4000});
 // Actual double touch opens the overlay and holds indefinitely, even after 3 seconds.
 await doubleTap();await menuVisible();assert.equal(await page.locator('#lbe-auto-toggle').getAttribute('aria-pressed'),'true','temporary pause remains armed');
 const menuPos=(await readerBox()).scrollTop;await page.waitForTimeout(3300);assert.equal((await readerBox()).scrollTop,menuPos,'open menu never auto-resumes');
 await doubleTap();await menuHidden();await page.waitForTimeout(2650);assert.equal((await readerBox()).scrollTop,menuPos,'full screen waits three seconds');
 await page.waitForFunction(pos=>document.querySelector('#lbe-scroll').scrollTop>pos,menuPos,{timeout:4000});
 // Long press (actual pointer hold) cannot resume until released.
 const heldBox=await page.locator('#lbe-scroll').boundingBox();await page.mouse.move(heldBox.x+heldBox.width/2,heldBox.y+heldBox.height*.56);await page.mouse.down();
 const held=(await readerBox()).scrollTop;await page.waitForTimeout(3300);assert.equal((await readerBox()).scrollTop,held,'held pointer remains paused');await page.mouse.up();
 await page.waitForTimeout(2650);assert.equal((await readerBox()).scrollTop,held,'release waits three seconds');await page.waitForFunction(pos=>document.querySelector('#lbe-scroll').scrollTop>pos,held,{timeout:4000});
 await doubleTap();await menuVisible();
 await page.locator('#lbe-auto-toggle').click();const pos=await page.locator('#lbe-scroll').evaluate(e=>e.scrollTop);await page.waitForTimeout(400);assert.equal(await page.locator('#lbe-scroll').evaluate(e=>e.scrollTop),pos);
 await doubleTap();await menuHidden();await page.waitForTimeout(3300);assert.equal((await readerBox()).scrollTop,pos,'explicit pause cannot auto-resume');await doubleTap();await menuVisible();
 console.log('Reader auto-resume PASS: single touch, reset, held pointer, menu hold, 3s on hide, explicit pause cancellation');
 await doubleTap();await menuHidden();assert.equal((await readerBox()).scrollTop,pos,'menu toggle does not reset reading position');await doubleTap();await menuVisible();
 console.log('Reader focus PASS: real touch double tap, full viewport, nonoverlapping menu, page mode, automatic scrolling');
 await page.locator('#lbe-close').click();
 const evicted=await page.evaluate(async()=>{const c=await caches.open(window.LMP_RELEASE.cache);let n=0;for(const path of ['./','./index.html','./css/design-system.css'])if(await c.delete(new URL(path,location.href).href,{ignoreSearch:true,ignoreVary:true}))n++;
  for(const path of ['./','./index.html','./css/design-system.css'])if(await c.match(new URL(path,location.href).href,{ignoreSearch:true,ignoreVary:true}))throw Error('fixture cache entry still present '+path);return n;});
 console.log('Deliberate shell/cache eviction fixture',evicted);
 // Real cold restart in the preserved profile: stop the source server, then deny external network.
 // WebKit's setOffline(true) blocks even cached SW navigation; like iphone-offline.mjs, use a dead proxy instead.
 await context.close();context=null;await new Promise(r=>server.close(r));assert.equal(server.listening,false);
 await launch(true);await page.waitForFunction(()=>window.__pwa?.pageCache&&navigator.serviceWorker.controller,null,{timeout:120000});
 const entrySource=navigationResponse.headers()['x-lunera-shell']||'CacheStorage';console.log('Cold entry source',entrySource);if(evicted>0)assert.equal(entrySource,'indexeddb','deliberately evicted shell must recover from independent IndexedDB copy');
 console.log('Cold restart entry source: server stopped, external transport blocked');
 assert.equal(await page.evaluate(()=>window.__pwa.pageCache),release.cache);
 const offlineCss=await page.evaluate(async()=>{
   const url=new URL('css/design-system.css',location.href).href;
   const sheet=[...document.styleSheets].find(x=>x.href?.endsWith('/css/design-system.css'));
   const response=await fetch(url,{cache:'no-store'});if(!response.ok)throw Error('offline CSS fetch '+response.status);
   const bytes=await response.arrayBuffer(),digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
   return {digest,rules:sheet?.cssRules?.length??0,accent:getComputedStyle(document.documentElement).getPropertyValue('--accent-2').trim()};
 }); console.log('Offline CSS verification',JSON.stringify(offlineCss));assert.equal(offlineCss.digest,cssProbe.digest,'exact CSS must load without source server');assert.ok(offlineCss.rules>0,'external stylesheet applied');assert.equal(offlineCss.accent,'#8b5cf6');
 await page.locator('#lbe-launch').evaluate(e=>e.click());await page.locator('#lbe-dialog[open]').waitFor();
 await page.locator('.lbe-open-local').filter({hasText:'muse-test'}).first().click({timeout:30000});
 await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});await menuHidden();
 await page.waitForFunction(()=>document.querySelector('#lbe-scroll').scrollTop>0);
 await doubleTap();await menuVisible();await page.locator('#lbe-auto-toggle').waitFor({state:'visible'});assert.ok(await page.locator('#lbe-scroll').evaluate(e=>e.scrollTop)>0);
 assert.equal(await page.locator('#lbe-auto-speed').inputValue(),'80');console.log('Reader focus cold restart PASS');
 assert.equal(errors.length,0,errors.join('\n'));
 // The intentionally failed external probe can emit a WebKit pageerror; run only after app assertions.
 if(process.env.LUNERA_BROWSER==='webkit'){
  const blocked=await page.evaluate(async()=>{try{await fetch('https://cdn.jsdelivr.net/npm/onnxruntime-common@1.22.0-dev.20250409-89f8206ba4/+esm?lunera-muse-offline-probe',{cache:'no-store',signal:AbortSignal.timeout(5000)});return false;}catch(err){return err.name!=='TimeoutError';}});assert.equal(blocked,true,'external network really blocked');
 }else assert.equal(await page.evaluate(()=>navigator.onLine),false);
 await page.waitForTimeout(150);const unexpected=errors.filter(x=>x!=='TypeError: Load failed'&&!x.includes('lunera-muse-offline-probe'));assert.equal(unexpected.length,0,unexpected.join('\n'));
 console.log('MUSE integration true browser PASS:',release.version,process.env.LUNERA_BROWSER);
}finally{await context?.close();if(server.listening)await new Promise(r=>server.close(r));await rm(profile,{recursive:true,force:true});}

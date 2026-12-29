import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createReadStream,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {chromium,webkit} from 'playwright';
const root=process.cwd(), browserType=process.env.LUNERA_BROWSER==='webkit'?webkit:chromium;
const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.json':'application/json','.webmanifest':'application/manifest+json','.css':'text/css','.wasm':'application/wasm','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2'};
const server=createServer((req,res)=>{try{const path=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname);const f=resolve(root,'.'+(path==='/'?'/index.html':path));if(!f.startsWith(root+sep))throw Error('outside');const st=statSync(f);if(!st.isFile())throw Error('not file');res.writeHead(200,{'Content-Type':mime[extname(f)]||'application/octet-stream','Content-Length':st.size,'Cache-Control':'no-cache'});createReadStream(f).pipe(res);}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+'/';
const browser=await browserType.launch({headless:true});const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true});const page=await context.newPage();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(url,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.LMP_RELEASE&&window.__pwa);
 const release=await page.evaluate(()=>({...window.LMP_RELEASE,pageCache:window.__pwa.pageCache}));assert.equal(release.cache,release.pageCache);
 assert.equal(await page.locator('[data-lmp-version]').first().innerText(),release.version+' · '+release.edition);
 assert.ok(await page.evaluate(()=>document.styleSheets&&[...document.styleSheets].some(x=>x.href?.endsWith('/css/design-system.css'))));
 await page.waitForFunction(()=>navigator.serviceWorker.controller!==null,null,{timeout:180000});
 const cache=await page.evaluate(async()=>{const c=await caches.open(window.LMP_RELEASE.cache);return !!(await c.match(new URL('css/design-system.css',location.href).href));});assert.equal(cache,true);
 // Directly navigate via the existing launch control handler (the workspace tab is orthogonal).
 await page.locator('#lbe-launch').evaluate(e=>e.click());await page.locator('#lbe-dialog[open]').waitFor();
 await page.locator('#lbe-file').setInputFiles({name:'muse-test.txt',mimeType:'text/plain',buffer:Buffer.from(('LUNERA 독서 테스트. 반복되는 긴 문장입니다.\n').repeat(900))});
 await page.locator('#lbe-auto-toggle').waitFor({state:'visible',timeout:30000});
 await page.locator('#lbe-auto-speed').selectOption('80');await page.locator('#lbe-auto-toggle').click();
 await page.waitForFunction(()=>document.querySelector('#lbe-scroll').scrollTop>=20,null,{timeout:10000});
 await page.locator('#lbe-auto-toggle').click();const pos=await page.locator('#lbe-scroll').evaluate(e=>e.scrollTop);await page.waitForTimeout(300);assert.equal(await page.locator('#lbe-scroll').evaluate(e=>e.scrollTop),pos);
 await page.locator('#lbe-close').click();
 // Simulate cold navigation with requests disabled in this isolated context.
 await context.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.__pwa?.pageCache);
 assert.equal(await page.evaluate(()=>window.__pwa.pageCache),release.cache);
 assert.ok(await page.evaluate(()=>[...document.styleSheets].some(x=>x.href?.endsWith('/css/design-system.css'))));
 await page.locator('#lbe-launch').evaluate(e=>e.click());await page.locator('#lbe-dialog[open]').waitFor();
 await page.locator('.lbe-open-local').filter({hasText:'muse-test'}).first().click({timeout:30000});
 await page.locator('#lbe-auto-toggle').waitFor({state:'visible'});assert.ok(await page.locator('#lbe-scroll').evaluate(e=>e.scrollTop)>0);
 assert.equal(await page.locator('#lbe-auto-speed').inputValue(),'80');
 assert.equal(errors.length,0,errors.join('\n'));
 console.log('MUSE integration true browser PASS:',release.version,process.env.LUNERA_BROWSER);
}finally{await context.close();await browser.close();await new Promise(r=>server.close(r));}

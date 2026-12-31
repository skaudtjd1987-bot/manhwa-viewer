import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {chromium,webkit} from 'playwright';
const root=process.cwd(),tablet=readFileSync('index.html','utf8').includes('edition:"IPAD STUDIO"');
const server=createServer((req,res)=>{try{const u=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname),p=resolve(root,'.'+(u==='/'?'/index.html':u));if(!p.startsWith(root+sep)||!statSync(p).isFile())throw Error();res.setHeader('Content-Type',{'.html':'text/html; charset=utf-8','.mjs':'application/javascript','.js':'application/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm'}[extname(p)]||'application/octet-stream');res.end(readFileSync(p));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const engine=process.env.LUNERA_BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch();
try{
 const ctx=await browser.newContext({viewport:tablet?{width:1024,height:1366}:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:tablet?2:3,serviceWorkers:'block'});
 const page=await ctx.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/',{waitUntil:'domcontentloaded'});
 const sc=page.locator('#lbe-scroll'),menu=page.locator('#lbe-chrome'),mode=page.locator('#lbe-page-mode'),auto=page.locator('#lbe-auto-toggle');
 const tap=async(id)=>{const q=page.locator(id),b=await q.boundingBox();assert.ok(b, id+' visible');const x=b.x+b.width/2,y=b.y+b.height/2;const hit=await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('button,select')?.id,{x,y});assert.equal(hit,id.slice(1));await page.touchscreen.tap(x,y);};
 const dbl=async()=>{const b=await sc.boundingBox();await page.touchscreen.tap(b.x+b.width/2,b.y+b.height*.55);await page.touchscreen.tap(b.x+b.width/2,b.y+b.height*.55);};
 const check=async()=>{const [a,b]=await Promise.all([menu.boundingBox(),sc.boundingBox()]);assert.ok(b.y>=a.y+a.height-1,'menu must not overlap touch scroll region '+JSON.stringify({a,b})); const rect=await page.locator('#lbe-dialog').evaluate(e=>({top:e.getBoundingClientRect().top,height:e.getBoundingClientRect().height,vv:visualViewport.height,offset:visualViewport.offsetTop}));assert.ok(Math.abs(rect.height-rect.vv)<=2&&Math.abs(rect.top-rect.offset)<=2,JSON.stringify(rect));};
 await page.locator('#lbe-launch').evaluate(e=>e.click());const content=Array.from({length:1000},(_,i)=>'문장 '+i+' · 읽기 좌표와 자동 스크롤을 확인합니다.\n').join('');
 await page.locator('#lbe-file').setInputFiles({name:'Touch QA.txt',mimeType:'text/plain',buffer:Buffer.from(content)});await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
 await sc.evaluate(e=>e.scrollTop=500);await dbl();await menu.waitFor({state:'visible'});await check();
 await tap('#lbe-page-mode');await page.waitForFunction(()=>document.querySelector('#lbe-dialog').dataset.readingMode==='page');
 assert.equal(await auto.isVisible(),true,'auto must remain visible in page mode');
 await tap('#lbe-close');await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').open);
 await page.locator('#lbe-launch').evaluate(e=>e.click());await page.locator('.lbe-open-local').filter({hasText:'Touch QA'}).first().click();await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
 // The immediate reopen above must await in-flight storage. Now test a real page reload as well.
 await dbl();await menu.waitFor({state:'visible'});await tap('#lbe-close');await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').open&&!document.querySelector('#lbe-body .lbe-txt'));
 await page.reload({waitUntil:'domcontentloaded'});await page.locator('#lbe-launch').evaluate(e=>e.click());await page.locator('.lbe-open-local').filter({hasText:'Touch QA'}).first().click();await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
 await dbl();await menu.waitFor({state:'visible'});await check();assert.equal(await mode.getAttribute('aria-pressed'),'true');assert.equal(await auto.isVisible(),true);
 await tap('#lbe-auto-toggle');await menu.waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('#lbe-dialog').dataset.readingMode==='scroll');assert.equal(await auto.getAttribute('aria-pressed'),'true');
 const pos=await sc.evaluate(e=>e.scrollTop);await page.waitForFunction(p=>document.querySelector('#lbe-scroll').scrollTop>p+10,pos);
 // Viewport resize while reading and real touch at the visible controls.
 await page.setViewportSize(tablet?{width:1366,height:1024}:{width:844,height:390});await page.waitForTimeout(200);await dbl();await menu.waitFor({state:'visible'});await check();await tap('#lbe-hide-menu');await menu.waitFor({state:'hidden'});
 await page.setViewportSize(tablet?{width:1024,height:1366}:{width:390,height:844});await page.waitForTimeout(200);await dbl();await menu.waitFor({state:'visible'});await check();await tap('#lbe-close');await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').open);
 console.log('PASS',tablet?'iPad':'iPhone',process.env.LUNERA_BROWSER,'native touchscreen close, menu, restart from saved page mode, automatic scroll, viewport resize');
 await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r))}

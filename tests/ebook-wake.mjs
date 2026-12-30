import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import {readFileSync} from 'node:fs';
import {chromium,webkit} from 'playwright';
const html=readFileSync('index.html');
const server=createServer((req,res)=>{if(req.url==='/'||req.url==='/index.html'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(html)}else{res.writeHead(404);res.end()}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const engine=process.env.LUNERA_BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch(process.env.LOCAL_CHROMIUM?{executablePath:process.env.LOCAL_CHROMIUM,args:['--no-sandbox']}:{});
try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
 await ctx.addInitScript(()=>{
   const state=window.__wakeQA={requested:0,released:0,active:[],mode:'normal',pending:null};
   class Sentinel extends EventTarget{
     released=false;
     async release(){if(!this.released){this.released=true;state.released++;this.dispatchEvent(new Event('release'));}}
   }
   Object.defineProperty(navigator,'wakeLock',{configurable:true,value:{async request(type){if(type!=='screen')throw Error('wrong type');state.requested++;if(state.mode==='deny')throw Error('denied');if(state.mode==='delay')await new Promise(r=>state.pending=r);const lock=new Sentinel();state.active.push(lock);return lock;}}});
 });
 const page=await ctx.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/',{waitUntil:'domcontentloaded'});
 await page.locator('#lbe-launch').evaluate(e=>e.click());
 await page.locator('#lbe-file').setInputFiles({name:'QA.txt',mimeType:'text/plain',buffer:Buffer.from('테스트용 문서입니다. 읽기 위치를 확인합니다.\n'.repeat(1000))});
 await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
 const sc=page.locator('#lbe-scroll'),menu=page.locator('#lbe-chrome'),toggle=page.locator('#lbe-auto-toggle'),wake=page.locator('#lbe-wake-status'),speed=page.locator('#lbe-auto-speed');
 const tap=async()=>{const b=await sc.boundingBox();await page.touchscreen.tap(b.x+b.width/2,b.y+b.height*.55)};
 const double=async()=>{await tap();await tap()};
 const state=()=>page.evaluate(()=>({requested:__wakeQA.requested,released:__wakeQA.released,active:__wakeQA.active.filter(x=>!x.released).length}));
 await double();await menu.waitFor({state:'visible'});let base=(await state()).requested;
 assert.deepEqual(await speed.locator('option').evaluateAll(os=>os.map(o=>Number(o.value))),Array.from({length:35},(_,i)=>10+i*5));await speed.selectOption('40');await toggle.click();await menu.waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('#lbe-wake-status').dataset.state==='held');
 assert.equal((await state()).requested,base+1);
 // Lower-zone horizontal gestures from both directions adjust persisted speed without opening menu.
 const swipe=async(x1,x2,y)=>{const b=await sc.boundingBox();await page.mouse.move(b.x+x1,b.y+y);await page.mouse.down();await page.mouse.move(b.x+x2,b.y+y,{steps:6});await page.mouse.up()};
 const b=await sc.boundingBox();
 await swipe(90,160,b.height-65);assert.equal(await speed.inputValue(),'45');await page.locator('#lbe-speed-toast').waitFor({state:'visible'});
 await swipe(170,100,b.height-65);assert.equal(await speed.inputValue(),'40');
 await swipe(90,160,b.height*.4);assert.equal(await speed.inputValue(),'40');assert.equal(await menu.isVisible(),false);
 await tap();assert.equal((await state()).active,1);await page.waitForTimeout(450);
 await double();await menu.waitFor({state:'visible'});assert.equal((await state()).active,1);
 await double();await menu.waitFor({state:'hidden'});await page.waitForTimeout(3100);assert.equal((await state()).active,1);
 // Browser invalidation triggers a bounded retry, not a second simultaneous lock.
 await page.evaluate(()=>__wakeQA.active.at(-1).release());await page.waitForFunction(()=>document.querySelector('#lbe-wake-status').dataset.state==='held',{},{timeout:9000});assert.equal((await state()).active,1);
 await double();await menu.waitFor({state:'visible'});await toggle.click();await page.waitForFunction(()=>document.querySelector('#lbe-wake-status').dataset.state==='off');assert.equal((await state()).active,0);
 // Denied wake lock cannot break scroll. User can still pause normally.
 await page.evaluate(()=>__wakeQA.mode='deny');await toggle.click();await menu.waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('#lbe-wake-status').dataset.state==='denied');assert.equal(await toggle.getAttribute('aria-pressed'),'true');
 await double();await menu.waitFor({state:'visible'});await toggle.click();assert.equal((await state()).active,0);
 // Delayed acquisition must release a late sentinel after user cancels.
 await page.evaluate(()=>__wakeQA.mode='delay');await toggle.click();await menu.waitFor({state:'hidden'});await page.waitForFunction(()=>!!__wakeQA.pending);
 await double();await menu.waitFor({state:'visible'});await toggle.click();await page.evaluate(()=>__wakeQA.pending());await page.waitForFunction(()=>__wakeQA.active.at(-1).released);assert.equal((await state()).active,0);
 // Unsupported browser still scrolls without reporting a held screen wake lock.
 await page.evaluate(()=>{window.__savedWake=navigator.wakeLock;Object.defineProperty(navigator,'wakeLock',{configurable:true,value:undefined});});
 await toggle.click();await menu.waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('#lbe-wake-status').dataset.state==='unsupported');assert.equal(await toggle.getAttribute('aria-pressed'),'true');
 await double();await menu.waitFor({state:'visible'});await toggle.click();await page.evaluate(()=>Object.defineProperty(navigator,'wakeLock',{configurable:true,value:window.__savedWake}));
 // Page hide and explicit close release; all three-second semantics remain in integration QA.
 await page.evaluate(()=>__wakeQA.mode='normal');await toggle.click();await menu.waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('#lbe-wake-status').dataset.state==='held');
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide')));await page.waitForFunction(()=>__wakeQA.active.every(x=>x.released));assert.equal(await toggle.getAttribute('aria-pressed'),'false');
 await double();await menu.waitFor({state:'visible'});await toggle.click();await menu.waitFor({state:'hidden'});await page.waitForFunction(()=>document.querySelector('#lbe-wake-status').dataset.state==='held');
 await double();await menu.waitFor({state:'visible'});await page.locator('#lbe-close').click();await page.waitForFunction(()=>__wakeQA.active.every(x=>x.released));
 console.log('PASS ebook screen wake lifecycle + bottom swipe',await state(),process.env.LUNERA_BROWSER);
 await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r))}

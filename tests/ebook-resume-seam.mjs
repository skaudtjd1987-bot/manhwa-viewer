import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {chromium,webkit} from 'playwright';
const root=process.cwd(),tablet=readFileSync('index.html','utf8').includes('edition:"IPAD STUDIO"');
const server=createServer((req,res)=>{try{const u=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname),p=resolve(root,'.'+(u==='/'?'/index.html':u));if(!p.startsWith(root+sep)||!statSync(p).isFile())throw Error();res.setHeader('Content-Type',{'.html':'text/html; charset=utf-8','.mjs':'application/javascript','.js':'application/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm'}[extname(p)]||'application/octet-stream');res.end(readFileSync(p));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const engine=process.env.LUNERA_BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch(process.env.LUNERA_BROWSER_PATH?{executablePath:process.env.LUNERA_BROWSER_PATH,args:['--no-sandbox']}:{});
try{
 const ctx=await browser.newContext({viewport:tablet?{width:1024,height:1366}:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:tablet?2:3,serviceWorkers:'block'});
 const page=await ctx.newPage();page.on('pageerror',e=>console.error('PAGE',e.message));
 await page.goto('http://127.0.0.1:'+server.address().port+'/',{waitUntil:'domcontentloaded'});
 const sc=page.locator('#lbe-scroll'),menu=page.locator('#lbe-chrome'),auto=page.locator('#lbe-auto-toggle');
 const open=async()=>{await page.locator('#lbe-launch').evaluate(e=>e.click());};
 const double=async()=>{await sc.focus();await sc.press('m');await menu.waitFor({state:'visible'});};
 // A dialog.close() schedules a separate close event; wait for real cleanup
 // before reopening or replacing persisted data, as a cold app session would.
 const close=async()=>{await page.locator('#lbe-close').click();await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').open&&document.querySelector('#lbe-body').childElementCount===0);};
 const fixture=Array.from({length:800},(_,i)=>('LINE '+String(i).padStart(4,'0')+' — '+'The quick brown fox jumps over a slow reading line. '.repeat(4)+'\n')).join('');
 await open();await page.locator('#lbe-file').setInputFiles({name:'Resume QA.txt',mimeType:'text/plain',buffer:Buffer.from(fixture)});
 await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
 await double();await page.locator('#lbe-auto-next').check();await page.locator('#lbe-hide-menu').click();
 await sc.evaluate(e=>e.scrollTop=e.scrollHeight-e.clientHeight-20);
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="1"]'));
 await sc.evaluate(e=>{const n=document.querySelector('[data-lbe-section="1"]');e.scrollTop+=n.getBoundingClientRect().top-e.getBoundingClientRect().top-100;});
 await page.waitForTimeout(400);
 const read=(section=0)=>page.evaluate(section=>{
  const s=document.querySelector('#lbe-scroll'),v=s.getBoundingClientRect(),n=document.querySelector('[data-lbe-section="'+section+'"] .lbe-txt'),next=document.querySelector('[data-lbe-section="'+(section+1)+'"]');
  const t=n.firstChild,r=document.createRange();let lo=0,hi=t.length-1;
  while(lo<hi){const m=(lo+hi)>>1;r.setStart(t,m);r.setEnd(t,m+1);if(r.getBoundingClientRect().bottom<=v.top)lo=m+1;else hi=m;}
  return {line:t.data.slice(0,lo).split('\n').length,offset:lo,heading:next?next.getBoundingClientRect().top-v.top:null,relative:n.getBoundingClientRect().top-v.top,scroll:s.scrollTop};
 },section);
 const before=await read();console.log('before',before);assert.ok(before.heading>50&&before.heading<150);
 await double();await close();
 await open();await page.locator('.lbe-open-local').filter({hasText:'Resume QA'}).first().click();
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="0"] .lbe-txt'));await page.waitForTimeout(500);
 const after=await read();console.log('after',after);assert.ok(Math.abs(after.relative-before.relative)<=40&&Math.abs(after.line-before.line)<=1,'must reopen at same reading line');
 // A rotated reopen must preserve the same logical line, not an old pixel coordinate.
 await double();await close();
 await page.setViewportSize(tablet?{width:1366,height:1024}:{width:844,height:390});
 await open();await page.locator('.lbe-open-local').filter({hasText:'Resume QA'}).first().click();
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="0"] .lbe-txt'));await page.waitForTimeout(500);
 const rotated=await read();console.log('rotated',rotated);assert.ok(Math.abs(rotated.line-before.line)<=1,'rotated reopen must preserve logical line');
 assert.ok(Math.abs(rotated.offset-before.offset)<150,'rotated reopen must preserve character neighborhood');
 // A live rotation also preserves the logical reading neighborhood.
 await page.setViewportSize(tablet?{width:1024,height:1366}:{width:390,height:844});
 await page.waitForTimeout(900);
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="0"] .lbe-txt'));
 const liveRotated=await read();console.log('live rotated',liveRotated);
 assert.ok(Math.abs(liveRotated.line-before.line)<=1,'live rotation must preserve reading line');
 // Legacy saved positions have no flow field; reopening must still work.
 await double();await close();
 await page.evaluate(()=>{const k=Object.keys(localStorage).find(x=>x.startsWith('lunera-books-v1:')&&x.includes(':progress:'));if(!k)throw Error('no progress key');localStorage.setItem(k,JSON.stringify({chapter:0,ratio:.42}));});
 await open();await page.locator('.lbe-open-local').filter({hasText:'Resume QA'}).first().click();
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="0"] .lbe-txt'));await page.waitForTimeout(500);
 const legacy=await page.evaluate(()=>{const k=Object.keys(localStorage).find(x=>x.startsWith('lunera-books-v1:')&&x.includes(':progress:'));return JSON.parse(localStorage.getItem(k));});
 console.log('legacy',legacy);assert.equal(legacy.chapter,0);assert.ok(Math.abs(legacy.ratio-.42)<.02,'legacy ratio compatibility');
 // Later chapters have a previous chapter to restore as well.
 await double();await page.locator('#lbe-toc').selectOption('2');await page.waitForFunction(()=>document.querySelector('[data-lbe-section="2"]')&&document.querySelector('[data-lbe-section="1"]'));
 await page.locator('#lbe-hide-menu').click();
 await sc.evaluate(e=>e.scrollTop=e.scrollHeight-e.clientHeight-20);
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="3"]'));
 await sc.evaluate(e=>{const n=document.querySelector('[data-lbe-section="3"]');e.scrollTop+=n.getBoundingClientRect().top-e.getBoundingClientRect().top-100;});
 await page.waitForTimeout(400);const later=await read(2);assert.ok(later.heading>50&&later.heading<150);
 await double();await close();await open();await page.locator('.lbe-open-local').filter({hasText:'Resume QA'}).first().click();
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="2"]')&&document.querySelector('[data-lbe-section="1"]')&&document.querySelector('[data-lbe-section="3"]'));await page.waitForTimeout(500);
 const laterAfter=await read(2);console.log('later seam',later,laterAfter);assert.ok(Math.abs(later.relative-laterAfter.relative)<=40&&Math.abs(later.line-laterAfter.line)<=1,'later chapter seam must retain reading line');
 console.log('PASS seam resume, rotated reopen, legacy bookmark, later seam',tablet?'iPad':'iPhone',engine.name());
 await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r))}

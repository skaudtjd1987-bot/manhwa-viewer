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
 const importFile=async(letter)=>page.evaluate(letter=>{const f=new File(['BOOK_'+letter+'\n'+letter.toLowerCase().repeat(16000)],'same.txt',{type:'text/plain',lastModified:1700000000000});const dt=new DataTransfer();dt.items.add(f);const i=document.querySelector('#lbe-file');i.files=dt.files;i.dispatchEvent(new Event('change'));},letter);
 await open();
 // Seed an actual legacy-format shelf row and reading position, then import the same bytes.
 const legacy=await page.evaluate(async()=>{const f=new File(['BOOK_A\n'+'a'.repeat(16000)],'same.txt',{type:'text/plain',lastModified:1700000000000}),id=JSON.stringify([f.name,f.size,f.lastModified]),dbName='lunera-books-v1:/';const bytes=await f.arrayBuffer();const db=await new Promise((resolve,reject)=>{const r=indexedDB.open(dbName,1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});await new Promise((resolve,reject)=>{const tx=db.transaction(['books','meta'],'readwrite');tx.objectStore('books').put({id,name:f.name,bytes});tx.objectStore('meta').put({id,name:f.name,title:'same',size:f.size,updated:1});tx.oncomplete=resolve;tx.onerror=reject;});db.close();localStorage.setItem(dbName+':progress:'+id,JSON.stringify({chapter:0,ratio:0.2}));return id;});
 const ids=()=>page.evaluate(async()=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('lunera-books-v1:/',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});const keys=await new Promise((resolve,reject)=>{const r=db.transaction('meta','readonly').objectStore('meta').getAllKeys();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});db.close();return keys;});
 await importFile('A');await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('#lbe-status')?.textContent?.includes('보관했어요'),{},{timeout:8000});
 const first=await page.locator('#lbe-body').innerText();console.log('first',first.slice(0,20));assert.ok(first.startsWith('BOOK_A'));
 await double();await page.locator('#lbe-shelf-open').click();await page.locator('.lbe-open-local').waitFor({state:'visible'});
 console.log('shelf A',await page.locator('.lbe-open-local').count());assert.deepEqual(await ids(),[legacy]);
 await importFile('B');await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('#lbe-status')?.textContent?.includes('보관했어요'),{},{timeout:8000});
 const second=await page.locator('#lbe-body').innerText();
 console.log('second',second.slice(0,20));
 await double();await page.locator('#lbe-shelf-open').click();await page.locator('.lbe-open-local').first().waitFor({state:'visible'});
 const shelf=await page.locator('.lbe-open-local').count();console.log('after B',shelf);const keys=await ids();assert.ok(keys.includes(legacy));assert.ok(keys.some(x=>x.startsWith(legacy+':v2:')));
 assert.ok(second.startsWith('BOOK_B'),'B must be opened from the new bytes');assert.equal(shelf,2,'distinct content needs distinct preservation');

 // Reopen both saved values across actual reload and confirm same-byte B reimport stays a two-book shelf.
 await page.reload({waitUntil:'domcontentloaded'});await open();
 await page.waitForFunction(()=>document.querySelectorAll('.lbe-open-local').length===2);
 for(const [index,letter] of [[0,'B'],[1,'A']]){
  await page.locator('.lbe-open-local').nth(index).click();
  await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
  const body=await page.locator('#lbe-body').innerText(); console.log('reopen',letter,body.slice(0,12));assert.ok(body.startsWith('BOOK_'+letter));
  await double();await page.locator('#lbe-shelf-open').click();await page.waitForFunction(()=>document.querySelectorAll('.lbe-open-local').length===2);
 }
 await importFile('B');await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
 await page.waitForFunction(()=>document.querySelector('#lbe-status')?.textContent?.includes('보관했어요'),{},{timeout:8000});
 assert.ok((await page.locator('#lbe-body').innerText()).startsWith('BOOK_B'));
 await double();await page.locator('#lbe-shelf-open').click();await page.waitForFunction(()=>document.querySelectorAll('.lbe-open-local').length===2);
 console.log('same-byte reimport shelf',await page.locator('.lbe-open-local').count());
 // Delete only legacy A, then reimport existing B: do not create a duplicate under the old key.
 page.once('dialog',d=>d.accept());await page.locator('#lbe-list li').nth(1).locator('button').nth(1).click();
 await page.waitForFunction(()=>document.querySelectorAll('.lbe-open-local').length===1);
 await importFile('B');await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});await page.waitForFunction(()=>document.querySelector('#lbe-status')?.textContent?.includes('보관했어요'),{},{timeout:8000});await double();await page.locator('#lbe-shelf-open').click();await page.waitForFunction(()=>document.querySelectorAll('.lbe-open-local').length===1);
 assert.deepEqual(await ids(),keys.filter(x=>x!==legacy));console.log('after removing A and reimport B',await ids()); 
 await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r))}

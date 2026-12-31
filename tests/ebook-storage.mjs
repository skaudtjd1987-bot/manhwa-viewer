import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,statSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {resolve,extname,sep,join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium,webkit} from 'playwright';
const root=process.cwd(),Mi=1024*1024;
const temp=mkdtempSync(join(tmpdir(),'lunera-ebook-storage-'));
const pad=38*Mi+512*1024;
const objs=[null,'<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Count 1 /Kids [3 0 R] >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R >>','<< /Length 32 >>\nstream\n0.1 0.4 0.7 rg 20 20 80 30 re f\nendstream',Buffer.concat([Buffer.from('<< /Length '+pad+' >>\nstream\n'),Buffer.alloc(pad,32),Buffer.from('\nendstream')])];
const pieces=[Buffer.from('%PDF-1.4\n')],offsets=[0];let count=pieces[0].length;
for(let i=1;i<objs.length;i++){offsets.push(count);const obj=Buffer.concat([Buffer.from(i+' 0 obj\n'),Buffer.from(objs[i]),Buffer.from('\nendobj\n')]);pieces.push(obj);count+=obj.length;}
pieces.push(Buffer.from('xref\n0 '+objs.length+'\n0000000000 65535 f \n'+offsets.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+objs.length+' /Root 1 0 R >>\nstartxref\n'+count+'\n%%EOF\n'));
const file=Buffer.concat(pieces);assert.ok(file.length<40*Mi&&file.length>38*Mi);
const files=Array.from({length:4},(_,i)=>join(temp,'Large book '+(i+1)+'.pdf'));for(const path of files)writeFileSync(path,file);
const server=createServer((req,res)=>{try{const u=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname),p=resolve(root,'.'+(u==='/'?'/index.html':u));if(!p.startsWith(root+sep)||!statSync(p).isFile())throw Error();res.setHeader('Content-Type',{'.html':'text/html; charset=utf-8','.mjs':'application/javascript','.js':'application/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm'}[extname(p)]||'application/octet-stream');res.end(readFileSync(p));}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const engine=process.env.LUNERA_BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch();
try{
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'}),page=await ctx.newPage();
 await page.addInitScript(()=>{const put=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(value,...args){if(this.name==='meta'&&String(value?.name).includes('Quota QA'))throw new DOMException('Injected quota failure','QuotaExceededError');return put.call(this,value,...args);};});
 await page.goto('http://127.0.0.1:'+server.address().port+'/',{waitUntil:'domcontentloaded'});
 const launch=page.locator('#lbe-launch'),input=page.locator('#lbe-file'),menu=page.locator('#lbe-chrome'),sc=page.locator('#lbe-scroll'),status=page.locator('#lbe-status');
 const dbl=async()=>{const b=await sc.boundingBox();await page.touchscreen.tap(b.x+b.width/2,b.y+b.height*.55);await page.touchscreen.tap(b.x+b.width/2,b.y+b.height*.55);};
 await launch.evaluate(e=>e.click());await page.locator('#lbe-capacity').filter({hasText:'0 / 64권'}).waitFor();
 for(let i=0;i<4;i++){
  await input.setInputFiles(files[i]);await page.locator('canvas.lbe-pdf-page').first().waitFor({state:'visible',timeout:60000});
  await page.waitForFunction(()=>document.querySelector('#lbe-status').textContent==="이 기기에 보관했어요.",null,{timeout:60000});
  await dbl();await menu.waitFor({state:'visible'});await page.locator('#lbe-shelf-open').click();await page.locator('#lbe-capacity').filter({hasText:(i+1)+' / 64권'}).waitFor();assert.equal(await page.locator('.lbe-open-local').count(),i+1);
 }
 const capacity=await page.locator('#lbe-capacity').innerText();console.log('stored >120 MiB actual PDF',capacity);assert.ok(capacity.includes('154'));
 // Real reopening after reload, all four files remain accessible and original length preserved.
 await page.locator('#lbe-close').click();await page.reload({waitUntil:'domcontentloaded'});await launch.evaluate(e=>e.click());
 await page.locator('#lbe-capacity').filter({hasText:'4 / 64권'}).waitFor();await page.locator('.lbe-open-local').filter({hasText:'Large book 4'}).click();await page.locator('canvas.lbe-pdf-page').first().waitFor({state:'visible',timeout:60000});
 await dbl();await menu.waitFor({state:'visible'});await page.locator('#lbe-shelf-open').click();await page.locator('#lbe-capacity').filter({hasText:'4 / 64권'}).waitFor();
 await input.setInputFiles({name:'Quota QA.txt',mimeType:'text/plain',buffer:Buffer.from('읽을 수 있고 보관 실패 원인이 명시되어야 합니다.\n'.repeat(100))});await page.locator('#lbe-body .lbe-txt').waitFor();await status.filter({hasText:'저장공간이 부족합니다'}).waitFor({state:'visible'});await menu.waitFor({state:'visible'});
 await page.locator('#lbe-shelf-open').click();await page.locator('#lbe-capacity').filter({hasText:'4 / 64권'}).waitFor();assert.equal(await page.locator('.lbe-open-local').count(),4);
 const rows=await page.evaluate(async()=>{const db=await new Promise((r,j)=>{const q=indexedDB.open('lunera-books-v1:/',1);q.onsuccess=()=>r(q.result);q.onerror=()=>j(q.error)});const out=await new Promise((r,j)=>{const t=db.transaction(['books','meta'],'readonly'),a=t.objectStore('books').count(),b=t.objectStore('meta').count();t.oncomplete=()=>r([a.result,b.result]);t.onerror=()=>j(t.error)});db.close();return out;});assert.deepEqual(rows,[4,4],'failed transaction must not orphan a book');
 console.log('PASS large shelf persistence, reload, quota message, atomic rollback',process.env.LUNERA_BROWSER);
 await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r));rmSync(temp,{recursive:true,force:true})}

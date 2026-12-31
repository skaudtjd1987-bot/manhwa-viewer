import {createServer} from 'node:http';
import {readFileSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
function fixture(){
 const n=533,obj=['','<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 const kids=[];
 for(let i=0;i<n;i++){
   const id=obj.length,landscape=i===2||i===16,w=landscape?842:595,h=landscape?595:842;
   kids.push(id+' 0 R');obj.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+w+' '+h+'] /Resources << /Font << /F1 3 0 R >> >> /Contents '+(id+1)+' 0 R >>');
   const stream='BT /F1 28 Tf 30 '+(h-50)+' Td (LUNERA PDF PAGE '+(i+1)+') Tj ET\n0.1 0.4 0.7 rg 20 20 120 30 re f\n';
   obj.push('<< /Length '+Buffer.byteLength(stream)+' >>\nstream\n'+stream+'endstream');
 }
 obj[2]='<< /Type /Pages /Count '+n+' /Kids ['+kids.join(' ')+'] >>';
 let out='%PDF-1.4\n';const offset=[0];for(let i=1;i<obj.length;i++){offset.push(Buffer.byteLength(out));out+=i+' 0 obj\n'+obj[i]+'\nendobj\n';}
 const start=Buffer.byteLength(out);
 out+='xref\n0 '+obj.length+'\n0000000000 65535 f \n'+offset.slice(1).map(x=>String(x).padStart(10,'0')+' 00000 n \n').join('')+'trailer\n<< /Size '+obj.length+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n';return Buffer.from(out);
}
const root=process.cwd(),tablet=process.env.PDF_TABLET==='1'||readFileSync(resolve(root,'index.html'),'utf8').includes('edition:"IPAD STUDIO"'),mime={'.html':'text/html; charset=utf-8','.mjs':'application/javascript','.js':'application/javascript','.json':'application/json','.css':'text/css','.wasm':'application/wasm','.webmanifest':'application/manifest+json','.woff2':'font/woff2'};
const server=createServer((req,res)=>{try{const u=decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname),path=resolve(root,'.'+(u==='/'?'/index.html':u));if(!path.startsWith(root+sep)||!statSync(path).isFile())throw Error();const data=readFileSync(path);res.setHeader('Content-Type',mime[extname(path)]||'application/octet-stream');res.end(data);}catch{res.writeHead(404);res.end();}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const engine=process.env.LUNERA_BROWSER==='webkit'?webkit:chromium;
const browser=await engine.launch(process.env.LOCAL_CHROMIUM?{executablePath:process.env.LOCAL_CHROMIUM,args:['--no-sandbox']}:{});
try{
 const ctx=await browser.newContext({viewport:tablet?{width:1024,height:1366}:{width:390,height:844},hasTouch:true,serviceWorkers:'block'}),page=await ctx.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port+'/',{waitUntil:'domcontentloaded'});
 await page.locator('#lbe-launch').evaluate(e=>e.click());await page.locator('#lbe-file').setInputFiles({name:'Lunera QA.pdf',mimeType:'application/pdf',buffer:fixture()});
 const sc=page.locator('#lbe-scroll'),menu=page.locator('#lbe-chrome'),slots=page.locator('.lbe-pdf-slot'),mode=page.locator('#lbe-page-mode');
 const double=async()=>{const b=await sc.boundingBox();await page.touchscreen.tap(b.x+b.width/2,b.y+b.height*.5);await page.touchscreen.tap(b.x+b.width/2,b.y+b.height*.5)};
 await page.locator('.lbe-pdf-slot[data-pdf-index="1"] canvas').waitFor({state:'visible',timeout:30000});
 assert.equal(await slots.count(),533);
 const second=await slots.nth(1).boundingBox(),viewport=await sc.boundingBox();
 if(!tablet)assert.ok(second.y<viewport.y+viewport.height-50,'next PDF page fills unused viewport '+JSON.stringify({second,viewport}));else assert.ok(second.y>viewport.y&&await sc.evaluate(e=>e.scrollHeight>e.clientHeight));
 assert.ok(await page.locator('canvas.lbe-pdf-page').count()<=10);
 // Move in full-screen without opening a menu; scrolling advances current page.
 await sc.evaluate(e=>{const p=document.querySelector('[data-pdf-index="5"]');e.scrollTop+=p.getBoundingClientRect().top-e.getBoundingClientRect().top+5;});
 await page.locator('[data-pdf-index="5"] canvas').waitFor({state:'visible',timeout:30000});await menu.waitFor({state:'hidden'});
 await page.waitForFunction(()=>Number(document.querySelector('#lbe-toc').value)>=5,{},{timeout:10000});
 await double();await menu.waitFor({state:'visible'});await page.locator('#lbe-toc').selectOption('517');await page.locator('[data-pdf-index="517"] canvas').waitFor({state:'visible',timeout:30000});
 assert.ok(await page.locator('canvas.lbe-pdf-page').count()<=10);
 // Muse enhancements: real zoom, menu occupies space rather than covering text.
 const originalWidth=await page.locator('[data-pdf-index="517"] canvas').evaluate(e=>e.getBoundingClientRect().width);
 const menuBox=await menu.boundingBox(),readerBox=await sc.boundingBox();assert.ok(readerBox.y>=menuBox.y+menuBox.height-1,'menu overlaps PDF');
 await page.locator('#lbe-font-up').click();await page.waitForFunction(w=>document.querySelector('[data-pdf-index="517"] canvas')?.getBoundingClientRect().width>w*1.1,originalWidth,{timeout:30000});
 assert.equal(await page.locator('#lbe-toc').inputValue(),'517');assert.equal(await page.locator('#lbe-font-up').textContent(),'120%＋');
 assert.ok(await sc.evaluate(e=>e.scrollWidth>e.clientWidth+30));
 await double();await menu.waitFor({state:'hidden'});assert.ok((await sc.boundingBox()).height>readerBox.height+50);
 if(engine===chromium){const c=await ctx.newCDPSession(page),b=await sc.boundingBox(),y=Math.round(b.y+b.height*.44);await c.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:290,y}]});for(let i=1;i<=5;i++)await c.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:290-i*18,y}]});await c.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForFunction(()=>document.querySelector('#lbe-scroll').scrollLeft>20);}
 else{await sc.evaluate(e=>e.scrollLeft=70);assert.ok(await sc.evaluate(e=>e.scrollLeft>20));}
 await double();await menu.waitFor({state:'visible'});await page.locator('#lbe-font-down').click();await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').hasAttribute('data-pdf-zoomed')&&document.querySelector('[data-pdf-index="517"] canvas'),{},{timeout:30000});
 assert.equal(await page.locator('#lbe-toc').inputValue(),'517');assert.ok(await sc.evaluate(e=>e.scrollWidth<=e.clientWidth+2));
 await mode.click();await page.locator('#lbe-dialog[data-reading-mode=pdf-page] #lbe-body canvas').waitFor({state:'visible'});assert.equal(await slots.count(),0);
 await page.locator('#lbe-next').click();await page.waitForFunction(()=>document.querySelector('#lbe-body canvas')?.getAttribute('aria-label')==='PDF 519쪽');
 await double();await menu.waitFor({state:'hidden'});
 if(engine===chromium){
   const client=await ctx.newCDPSession(page),b=await sc.boundingBox(),y=Math.round(b.y+b.height/2);
   await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:290,y}]});
   for(let i=1;i<=6;i++)await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:290-25*i,y}]});
   await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 }else{
   await sc.evaluate(e=>{const mk=x=>({identifier:1,target:e,clientX:x,clientY:250});for(const [name,touches,changedTouches] of [["touchstart",[mk(290)],[]],["touchend",[],[mk(125)]]]){const ev=new Event(name,{bubbles:true,cancelable:true});Object.defineProperties(ev,{touches:{value:touches},changedTouches:{value:changedTouches}});e.dispatchEvent(ev);}});
 }
 await page.waitForFunction(()=>document.querySelector('#lbe-body canvas')?.getAttribute('aria-label')==='PDF 520쪽');
 await double();await menu.waitFor({state:'visible'});
 await mode.click();await page.locator('[data-pdf-index="519"] canvas').waitFor({state:'visible',timeout:30000});
 // Full-screen auto scrolling enabled for PDF; mode/position remain usable.
 await page.locator('#lbe-auto-speed').selectOption('45');await page.locator('#lbe-auto-toggle').click();await menu.waitFor({state:'hidden'});
 const pos=await sc.evaluate(e=>e.scrollTop);await page.waitForFunction(p=>document.querySelector('#lbe-scroll').scrollTop>p+15,pos,{timeout:10000});
 await double();await menu.waitFor({state:'visible'});await page.locator('#lbe-auto-toggle').click();
 await page.locator('#lbe-close').click();
 // HTMLDialogElement queues its close event; wait for the actual cleanup, not click completion.
 await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').open&&!document.querySelector('canvas.lbe-pdf-page')&&!document.querySelector('.lbe-pdf-slot'),{},{timeout:10000});
 assert.equal(await page.locator('canvas.lbe-pdf-page').count(),0);
 await page.locator('#lbe-launch').evaluate(e=>e.click());await page.locator('.lbe-open-local').filter({hasText:'Lunera QA'}).first().click({timeout:30000});
 await page.locator('[data-pdf-index="519"] canvas').waitFor({state:'visible',timeout:30000});
 assert.equal(await slots.count(),533);assert.ok(await page.locator('canvas.lbe-pdf-page').count()<=10);
 await double();await menu.waitFor({state:'visible'});await page.locator('#lbe-font-up').click();await page.waitForFunction(()=>document.querySelector('[data-pdf-index="519"] canvas')&&document.querySelector('#lbe-scroll').scrollWidth>document.querySelector('#lbe-scroll').clientWidth+30,{},{timeout:30000});
 await page.locator('#lbe-close').click();await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').open&&!document.querySelector('.lbe-pdf-slot'));
 await page.locator('#lbe-launch').evaluate(e=>e.click());await page.locator('.lbe-open-local').filter({hasText:'Lunera QA'}).first().click();await page.locator('[data-pdf-index="519"] canvas').waitFor({state:'visible',timeout:30000});assert.ok(await sc.evaluate(e=>e.scrollWidth>e.clientWidth+30));await double();await menu.waitFor({state:'visible'});assert.equal(await page.locator('#lbe-font-up').textContent(),'120%＋');
 console.log('PASS PDF continuous two pages visible, full-screen scroll, lazy render, TOC, single page mode, PDF auto scroll',process.env.LUNERA_BROWSER);
 await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r))}

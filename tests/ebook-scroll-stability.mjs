import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {chromium,webkit} from 'playwright';
// A minimal uncompressed EPUB, with genuine chapter boundaries and raster content.
function zip(entries){
 const locals=[],central=[];let offset=0;
 const crc=buf=>{let c=~0;for(const b of buf){c^=b;for(let k=0;k<8;k++)c=c>>>1^((c&1)?0xedb88320:0);}return (~c)>>>0;};
 for(const [name,data] of Object.entries(entries)){
  const n=Buffer.from(name),b=Buffer.from(data),sum=crc(b),l=Buffer.alloc(30),z=Buffer.alloc(46);
  l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt32LE(sum,14);l.writeUInt32LE(b.length,18);l.writeUInt32LE(b.length,22);l.writeUInt16LE(n.length,26);
  z.writeUInt32LE(0x02014b50,0);z.writeUInt16LE(20,4);z.writeUInt16LE(20,6);z.writeUInt32LE(sum,16);z.writeUInt32LE(b.length,20);z.writeUInt32LE(b.length,24);z.writeUInt16LE(n.length,28);z.writeUInt32LE(offset,42);
  locals.push(l,n,b);central.push(z,n);offset+=l.length+n.length+b.length;
 }
 const c=Buffer.concat(central),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(Object.keys(entries).length,8);e.writeUInt16LE(Object.keys(entries).length,10);e.writeUInt32LE(c.length,12);e.writeUInt32LE(offset,16);return Buffer.concat([...locals,c,e]);
}
const epub=()=>{
 const entries={'mimetype':'application/epub+zip','META-INF/container.xml':'<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>','book.opf':'<package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata><title>Flow EPUB</title></metadata><manifest>'+[0,1,2].map(i=>'<item id="c'+i+'" href="c'+i+'.xhtml" media-type="application/xhtml+xml"/>').join('')+'<item id="pic" href="pic.png" media-type="image/png"/></manifest><spine>'+[0,1,2].map(i=>'<itemref idref="c'+i+'"/>').join('')+'</spine></package>','pic.png':Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9ZsAAAAASUVORK5CYII=','base64')};
 for(let i=0;i<3;i++)entries['c'+i+'.xhtml']='<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Chapter '+i+'</title></head><body><h1 id="start">EPUB Chapter '+i+'</h1><img src="pic.png" alt="fixture"/>'+Array.from({length:100},(_,j)=>'<p>'+i+':'+j+' A continuous paragraph for visual tracking.</p>').join('')+'</body></html>';
 return zip(entries);
};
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
 const fixture=Array.from({length:1750},(_,i)=>('LINE '+String(i).padStart(4,'0')+' — '+'The quick brown fox jumps over a slow reading line. '.repeat(4)+'\n')).join('');
 await open();await page.locator('#lbe-file').setInputFiles({name:'Flow QA.txt',mimeType:'text/plain',buffer:Buffer.from(fixture)});
 await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});
 await double();await page.locator('#lbe-auto-next').check();await page.locator('#lbe-auto-speed').selectOption('180');
 await sc.evaluate(e=>e.scrollTop=e.scrollHeight-e.clientHeight-50);
 // Track the actual existing text node without assuming the new implementation.
 await page.evaluate(()=>{window.__oldTxt=document.querySelector('#lbe-body .lbe-txt');window.__samples=[];const sample=()=>{if(window.__measure){const e=window.__oldTxt;window.__samples.push({connected:e.isConnected,top:e.getBoundingClientRect().top,time:performance.now()});requestAnimationFrame(sample);}};window.__measure=true;requestAnimationFrame(sample);});
 await auto.click();await menu.waitFor({state:'hidden'});
 await page.waitForTimeout(1300);
 const boundary=await page.evaluate(()=>({retained:window.__oldTxt.isConnected,children:document.querySelectorAll('#lbe-body .lbe-txt').length,loading:document.querySelector('#lbe-body').textContent.includes('본문을 여는 중'),samples:window.__samples}));
 await page.evaluate(()=>window.__measure=false);
 console.log('boundary',JSON.stringify({retained:boundary.retained,children:boundary.children,loading:boundary.loading,samples:boundary.samples.length}));
 assert.ok(boundary.retained&&boundary.children>=2&&!boundary.loading,'automatic chapter turn must keep old content in the scroll surface while appending the next');
 const tail=boundary.samples.filter(x=>x.connected).slice(8);
 const jump=Math.max(...tail.slice(1).map((x,i)=>Math.abs(x.top-tail[i].top)));
 console.log('max consecutive marker movement',jump);assert.ok(jump<35,'visible old text must not jump by a viewport');
 // Stress native scroll coordinate retention. A composited iOS scroller can
 // ignore a large programmatic offset correction while native motion is active.
 // Inject that condition ONLY for application writes; fixture gestures use the
 // actual native setter. This is a fault simulation, not physical iOS evidence.
 await page.evaluate(()=>{
  const e=document.querySelector('#lbe-scroll'),descriptor=Object.getOwnPropertyDescriptor(Element.prototype,'scrollTop');
  window.__writes=[];window.__nativeScroll=value=>descriptor.set.call(e,value);
  Object.defineProperty(e,'scrollTop',{configurable:true,get(){return descriptor.get.call(e)},set(value){
   const before=descriptor.get.call(e),delta=value-before;
   if(Math.abs(delta)>e.clientHeight*2){window.__writes.push({before,value,delta});return;}
   descriptor.set.call(e,value);
  }});
 });
 for(let j=1;j<=6;j++){
  await page.waitForFunction(n=>document.querySelector('[data-lbe-section="'+n+'"]'),j,{timeout:10000});
  const before=await page.evaluate(n=>{
   const e=document.querySelector('[data-lbe-section="'+n+'"]'),s=document.querySelector('#lbe-scroll');
   window.__nativeScroll(s.scrollTop+e.getBoundingClientRect().top-s.getBoundingClientRect().top+5);
   return {marker:e.getBoundingClientRect().top,y:s.scrollTop,time:performance.now()};
  },j);
  await page.waitForTimeout(300);
  await page.waitForFunction(n=>document.querySelector('#lbe-toc').value===String(n),j,{timeout:5000});
  const after=await page.evaluate(n=>{
   const e=document.querySelector('[data-lbe-section="'+n+'"]'),s=document.querySelector('#lbe-scroll');
   return {marker:e?.getBoundingClientRect().top,y:s.scrollTop,chapter:document.querySelector('#lbe-toc').value,largeWrites:window.__writes.slice(),slots:document.querySelectorAll('[data-lbe-placeholder]').length,time:performance.now()};
  },j);
  console.log('stable seam',j,JSON.stringify({before,after}));
  assert.ok(after.marker!==undefined&&Math.abs(after.marker-before.marker)<Math.max(150,(after.time-before.time)*.18+40),'visible text jumped during automatic recycling');
  assert.equal(after.chapter,String(j),'reading chapter must not jump to end');
  assert.equal(after.largeWrites.length,0,'no giant scrollTop correction on automatic recycling');
  await page.evaluate(()=>{const s=document.querySelector('#lbe-scroll');window.__nativeScroll(s.scrollHeight-s.clientHeight-30)});
  await page.waitForTimeout(500);
 }
 await double();await auto.click();await page.locator('#lbe-hide-menu').click();await menu.waitFor({state:'hidden'});
 // Actual older sections retain measured geometry; rehydrate near the old
 // viewport without moving the neighbouring reading line.
 const previous=await page.evaluate(()=>{const p=document.querySelector('[data-lbe-placeholder="1"]');return p?{height:p.getBoundingClientRect().height}:null;});
 assert.ok(previous&&previous.height>0,'old section must be a stable-height placeholder');
 const y=await page.evaluate(()=>{const p=document.querySelector('[data-lbe-placeholder="1"]'),s=document.querySelector('#lbe-scroll');window.__nativeScroll(s.scrollTop+p.getBoundingClientRect().top-s.getBoundingClientRect().top+100);return s.scrollTop;});
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="1"]'),undefined,{timeout:10000});
 const restored=await sc.evaluate(e=>e.scrollTop);
 assert.ok(Math.abs(restored-y)<2,'rehydration must retain physical reading coordinate');
 assert.equal(await page.locator('#lbe-toc').inputValue(),'1');
 assert.equal(await page.evaluate(()=>window.__writes.length),0);
 console.log('PASS stable coordinates under simulated lost large scroll writes, previous chapter restoration');
 await page.evaluate(()=>delete document.querySelector('#lbe-scroll').scrollTop);
 await double();await page.locator('#lbe-close').click();await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').open);
 await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r))}

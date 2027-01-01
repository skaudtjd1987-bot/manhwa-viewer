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
 // Advance across multiple chunks; the current chapter changes by the top marker,
 // and trimming old content keeps movement small and bounded.
 for(let j=1;j<=4;j++){
  await page.waitForFunction(n=>document.querySelector('[data-lbe-section="'+n+'"]'),j);
  await page.evaluate(n=>{const e=document.querySelector('[data-lbe-section="'+n+'"]'),s=document.querySelector('#lbe-scroll');s.scrollTop=e.getBoundingClientRect().top-s.getBoundingClientRect().top+s.scrollTop+5;},j);
  // Mobile WebKit may deliver scroll events several frames after assigning scrollTop.
  // Wait for the exact semantic chapter, never accept the previous one.
  try{await page.waitForFunction(n=>document.querySelector('#lbe-toc').value===String(n),j,{timeout:5000});}
  catch(error){console.error('chapter synchronization',await page.evaluate(n=>({expected:n,actual:document.querySelector('#lbe-toc').value,scroll:document.querySelector('#lbe-scroll').scrollTop,marker:document.querySelector('[data-lbe-section="'+n+'"]')?.getBoundingClientRect().top,view:document.querySelector('#lbe-scroll').getBoundingClientRect().top,parts:[...document.querySelectorAll('[data-lbe-section]')].map(e=>e.dataset.lbeSection)}),j));throw error;}
  assert.equal(await page.locator('#lbe-toc').inputValue(),String(j));
  const marker=await page.evaluate(n=>document.querySelector('[data-lbe-section="'+n+'"]').getBoundingClientRect().top,j);
  assert.ok(marker>-120&&marker<150,'pruning past content must retain current marker: '+marker);
  await sc.evaluate(e=>e.scrollTop=e.scrollHeight-e.clientHeight-40);
  await page.waitForTimeout(700);
  assert.ok(await page.locator('[data-lbe-section]').count()<=4,'bounded chapter window');
 }
 await double();await auto.click(); // explicit Stop: backward loading cannot depend on autoRun
 await page.locator('#lbe-hide-menu').click();await menu.waitFor({state:'hidden'});
 const before=await page.evaluate(()=>{
   const s=document.querySelector('#lbe-scroll'),first=document.querySelector('[data-lbe-section]'),index=Number(first.dataset.lbeSection);
   const prev=document.querySelector('[data-lbe-placeholder="'+(index-1)+'"]');
   if(!prev)return {index,placeholder:false};
   // Scroll into the preceding retained slot, keeping the next line visible.
   s.scrollTop+=prev.getBoundingClientRect().bottom-s.getBoundingClientRect().top-s.clientHeight*.5;
   return {index,placeholder:true,marker:first.getBoundingClientRect().top,y:s.scrollTop};
 });
 assert.ok(before.index>0&&before.placeholder,'fixture must have genuinely released earlier content while retaining its height');
 await page.waitForFunction(n=>document.querySelector('[data-lbe-section="'+(n-1)+'"]'),before.index,{timeout:5000});
 const restored=await page.evaluate(n=>({marker:document.querySelector('[data-lbe-section="'+n+'"]').getBoundingClientRect().top,scroll:document.querySelector('#lbe-scroll').scrollTop}),before.index);
 console.log('restore anchor',JSON.stringify({before,restored}));
 assert.ok(Math.abs(restored.marker-before.marker)<4&&Math.abs(restored.scroll-before.y)<4,'restoring must preserve the exact old visible line');
 // Continue reversing through older chapters, even while explicitly stopped.
 for(let n=before.index-1;n>0;n--){
   await page.evaluate(i=>{const s=document.querySelector('#lbe-scroll'),p=document.querySelector('[data-lbe-placeholder="'+i+'"],[data-lbe-section="'+i+'"]');s.scrollTop+=p.getBoundingClientRect().top-s.getBoundingClientRect().top+5;},n-1);
   await page.waitForFunction(i=>document.querySelector('[data-lbe-section="'+i+'"]')&&document.querySelector('#lbe-toc').value===String(i),n-1,{timeout:5000});
   assert.ok(await page.locator('[data-lbe-section]').count()<=4,'bounded reverse loaded content');
 }
 // Rewind complete; then make a direct TOC jump to the middle.
 await double();await page.locator('#lbe-toc').selectOption('4');
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="4"]')&&document.querySelector('[data-lbe-section="3"]'));
 assert.equal(await page.locator('#lbe-toc').inputValue(),'4','prepend must not change current section');
 await page.locator('#lbe-close').click();await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').open);
 await open();await page.locator('.lbe-open-local').filter({hasText:'Flow QA'}).first().click();
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="4"]')&&document.querySelector('[data-lbe-section="3"]'));
 assert.equal(await page.locator('#lbe-toc').inputValue(),'4','reopen restores true current and previous section');
 // Use actual wheel input to scroll back, then verify previous chapter is active.
 // Mobile WebKit cannot synthesize mouse wheel input; native scrollBy still
 // exercises the same browser scroll event and position/previous-chapter logic.
 if(engine===webkit)await sc.evaluate(e=>e.scrollBy(0,-600));
 else{await sc.hover();await page.mouse.wheel(0,-600);}
 await page.waitForFunction(()=>Number(document.querySelector('#lbe-toc').value)<4);
 const backwardChapter=await page.locator('#lbe-toc').inputValue();assert.equal(backwardChapter,'3');
 await double();await page.locator('#lbe-page-mode').click();await page.waitForFunction(()=>document.querySelector('#lbe-dialog').dataset.readingMode==='page'&&!document.querySelector('[data-lbe-section]'));
 assert.equal(await page.locator('#lbe-toc').inputValue(),backwardChapter);
 console.log('PASS backward chapters, manual view, reopen, true chapter');
 // Switch back, then open the EPUB through the file picker and verify the same seam.
 await page.waitForFunction(()=>document.querySelector('#lbe-body .lbe-txt'));
 await page.locator('#lbe-page-mode').click();await page.waitForFunction(()=>document.querySelector('#lbe-dialog').dataset.readingMode==='scroll');
 await page.locator('#lbe-shelf-open').click();await page.locator('#lbe-choose').waitFor({state:'visible'});
 await page.locator('#lbe-file').setInputFiles({name:'Flow EPUB.epub',mimeType:'application/epub+zip',buffer:epub()});
 await page.locator('#lbe-body h1').waitFor({state:'visible'});await double();
 await sc.evaluate(e=>e.scrollTop=e.scrollHeight-e.clientHeight-40);
 await page.evaluate(()=>window.__oldHeading=document.querySelector('#lbe-body h1'));
 await auto.click();await page.waitForFunction(()=>document.querySelectorAll('#lbe-body h1').length>=2);
 assert.ok(await page.evaluate(()=>window.__oldHeading.isConnected),'EPUB previous chapter remains visible');
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="1"] img')?.complete);
 await double();await auto.click();
 const beforeMode=await page.locator('#lbe-toc').inputValue();
 await page.locator('#lbe-page-mode').click();
 await page.waitForFunction(()=>document.querySelector('#lbe-dialog').dataset.readingMode==='page'&&!document.querySelector('[data-lbe-section]')&&document.querySelector('#lbe-body h1'));
 assert.equal(await page.locator('#lbe-toc').inputValue(),beforeMode,'mode switch preserves actual chapter');
 await page.locator('#lbe-page-mode').click();await page.waitForFunction(()=>document.querySelector('#lbe-dialog').dataset.readingMode==='scroll');
 await page.locator('#lbe-toc').selectOption('2');
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="2"]')&&document.querySelector('[data-lbe-section="1"]'));
 assert.equal(await page.locator('#lbe-toc').inputValue(),'2');
 await page.locator('#lbe-hide-menu').click();await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').hasAttribute('data-lbe-menu'));
 await sc.evaluate(e=>e.scrollTop=0);
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="0"]'),undefined,{timeout:5000});
 assert.ok(await page.locator('[data-lbe-section="0"] img').count());
 await double();await page.locator('#lbe-close').click();
 console.log('PASS',tablet?'iPad':'iPhone','continuous boundary, bounded window, persisted chapter, single-page mode');
 await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r))}

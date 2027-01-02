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
 await open();await page.locator('#lbe-file').setInputFiles({name:'Manual boundary QA.txt',mimeType:'text/plain',buffer:Buffer.from(fixture)});
 await page.locator('#lbe-body .lbe-txt').waitFor({state:'visible'});await double();
 assert.equal(await page.locator('#lbe-auto-next').isChecked(),false);
 await page.locator('#lbe-toc').selectOption('2');await page.waitForFunction(()=>document.querySelector('#lbe-toc').value==='2'&&document.querySelector('#lbe-body .lbe-txt'));
 await page.waitForTimeout(900);await page.locator('#lbe-hide-menu').click();
 const at=await page.evaluate(()=>{const s=document.querySelector('#lbe-scroll');return{scroll:s.scrollTop,previous:!!document.querySelector('[data-lbe-section="1"]'),current:document.querySelector('#lbe-toc').value,sections:[...document.querySelectorAll('[data-lbe-section]')].map(n=>n.dataset.lbeSection)}});
 console.log('manual chapter 2, auto-next OFF',at);
 if(engine===webkit)await sc.evaluate(e=>e.scrollBy(0,-700));else{await sc.hover();await page.mouse.wheel(0,-700);}await page.waitForTimeout(700);
 const back=await page.evaluate(()=>({chapter:document.querySelector('#lbe-toc').value,scroll:document.querySelector('#lbe-scroll').scrollTop,previous:!!document.querySelector('[data-lbe-section="1"]')}));
 console.log('after reverse',back);assert.ok(at.previous&&back.previous&&Number(back.chapter)<2,'backward scroll must work after manual chapter change even with auto-next disabled');
 // Rewind with auto-next unchecked and make sure no unrequested appended chapter.
 await sc.evaluate(e=>e.scrollTop=0);await page.waitForFunction(()=>document.querySelector('[data-lbe-section="0"]'));
 await sc.evaluate(e=>e.scrollTop=e.scrollHeight-e.clientHeight-5);await page.waitForTimeout(600);assert.equal(await page.locator('[data-lbe-section="3"]').count(),0,'auto-next disabled must still stop at current forward boundary');
 // Direct EPUB TOC route and same backward behavior. Use full real EPUB fixture.
 await double();await page.locator('#lbe-shelf-open').click();await page.locator('#lbe-choose').waitFor({state:'visible'});
 await page.locator('#lbe-file').setInputFiles({name:'Manual boundary EPUB.epub',mimeType:'application/epub+zip',buffer:epub()});
 await page.locator('#lbe-body h1').waitFor({state:'visible'});await double();await page.locator('#lbe-toc').selectOption('2');
 await page.waitForFunction(()=>document.querySelector('[data-lbe-section="2"]')&&document.querySelector('[data-lbe-section="1"]'));await page.locator('#lbe-hide-menu').click();
 await sc.evaluate(e=>e.scrollBy(0,-700));await page.waitForFunction(()=>Number(document.querySelector('#lbe-toc').value)<2);
 console.log('PASS manual TXT and EPUB previous with auto-next OFF');
 await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r))}

import {createServer} from 'node:http';
import {readFileSync,statSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import assert from 'node:assert/strict';
import {chromium,webkit} from 'playwright';
function fixture(){
 const n=533,obj=['','<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
 const kids=[];
 for(let i=0;i<n;i++){
   const id=obj.length,landscape=i===2||i===16,w=842,h=80;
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

 const state=()=>sc.evaluate(e=>{const r=e.getBoundingClientRect(),slots=[...e.querySelectorAll('.lbe-pdf-slot')],vis=slots.filter(s=>{const a=s.getBoundingClientRect();return a.bottom>r.top+1&&a.top<r.bottom-1}); return {visible:vis.length,blank:vis.filter(s=>!s.querySelector('canvas')).map(s=>Number(s.dataset.pdfIndex)),live:slots.filter(s=>s.querySelector('canvas')).length,pixels:[...e.querySelectorAll('canvas')].reduce((s,c)=>s+c.width*c.height,0)}});
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 const stable=async()=>{let prev='',last;for(let i=0;i<150;i++){last=await state();const a=JSON.stringify(last);if(a===prev&&last.visible>=5&&last.blank.length===0){await pause(300);if(JSON.stringify(await state())===a)return last}prev=a;await pause(180);}return last;};
 const initial=await stable();console.log('initial',JSON.stringify(initial));assert.ok(initial.visible>=5);assert.equal(initial.blank.length,0);
 await sc.evaluate(e=>{const s=e.querySelector('[data-pdf-index="300"]'); e.scrollTop+=s.getBoundingClientRect().top-e.getBoundingClientRect().top+2});
 await page.locator('[data-pdf-index="300"] canvas').waitFor({state:'visible',timeout:30000});
 const moved=await stable();console.log('mid',JSON.stringify(moved));assert.equal(moved.blank.length,0);
 const prev=await page.locator('[data-pdf-index="300"] canvas').evaluate(e=>e.getBoundingClientRect().width);
 await double(); await menu.waitFor({state:'visible'}); await page.locator('#lbe-font-up').click();
 await page.waitForFunction(w=>document.querySelector('[data-pdf-index="300"] canvas')?.getBoundingClientRect().width>w*1.1,prev,{timeout:30000});
 await double();await menu.waitFor({state:'hidden'});
 const zoom=await stable();console.log('zoom',JSON.stringify(zoom));assert.equal(zoom.blank.length,0);
 await double();await menu.waitFor({state:'visible'});await page.locator('#lbe-close').click();
 await page.waitForFunction(()=>!document.querySelector('#lbe-dialog').open&&!document.querySelector('.lbe-pdf-slot')&&!document.querySelector('canvas.lbe-pdf-page'),{},{timeout:10000});
 console.log('PASS actual short landscape PDF fit/mid/zoom/cleanup',process.env.LUNERA_BROWSER);await ctx.close();
}finally{await browser.close();await new Promise(r=>server.close(r))}

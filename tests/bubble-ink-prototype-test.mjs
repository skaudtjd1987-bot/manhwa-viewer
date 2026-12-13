import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {chromium,webkit} from "playwright";
const name=process.env.LUNERA_BROWSER||"chromium";
const source=await readFile(new URL("./bubble-ink-prototype.mjs",import.meta.url),"utf8");
const browser=await ({chromium,webkit}[name]).launch();
try{
 const page=await browser.newPage({offline:true});
 // Inject only this repository-owned QA module. WebKit rejects a dynamic
 // blob-module import while forced offline; inline evaluation keeps the
 // network disabled and tests the identical application-independent code.
 await page.addScriptTag({content:"(()=>{\n"+source.replace(/^export function /gm,"function ")+"\nglobalThis.__inkQA={imageInkSampler,styleExistingOverlay};})()"});
 const result=await page.evaluate(()=>{
   const module=globalThis.__inkQA;
   const raster=document.createElement("canvas");raster.width=360;raster.height=180;
   const c=raster.getContext("2d");c.fillStyle="#1a1630";c.fillRect(0,0,360,180);
   c.fillStyle="#fafafa";c.fillRect(12,12,150,100);c.fillRect(188,12,150,100);
   const draw=(x,width)=>{
     c.lineWidth=width;c.strokeStyle="#202020";
     for(let i=0;i<3;i++){c.beginPath();c.rect(x+i*35,36,20,37);c.moveTo(x+i*35,53);c.lineTo(x+i*35+20,53);c.stroke();}
   };
   draw(34,3);draw(210,7);
   const first={x:20/360,y:25/180,w:121/360,h:62/180,confirmed:true};
   const second={...first,x:196/360};
   const faint={...first,x:20/360,y:126/180,h:38/180};
   let reads=0;
   const sample=module.imageInkSampler(()=>{reads++;return document.createElement("canvas");});
   const normal=sample(raster,first), bold=sample(raster,second), fallback=sample(raster,faint);
   for(let i=0;i<15;i++)sample(raster,first);
   const element=document.createElement("span"), unconfirmed=document.createElement("span");
   document.body.append(element,unconfirmed);
   const noOverlay=module.styleExistingOverlay(unconfirmed,"간판 글자",sample(raster,{...first,confirmed:false}));
   module.styleExistingOverlay(element,"여기서 기다려",normal);
   const normalCSS=getComputedStyle(element).fontWeight;
   module.styleExistingOverlay(element,"여기서 기다려",bold);
   const boldCSS=getComputedStyle(element).fontWeight;
   return {reads,normal,normalCSS,bold,boldCSS,fallback,noOverlay,unconfirmed:unconfirmed.textContent,
           text:element.textContent, font:getComputedStyle(element).fontFamily};
 });
 assert.equal(result.reads,1);
 assert.equal(result.normal.weight,400);
 assert.equal(result.bold.weight,700);
 assert.equal(result.normalCSS,"400");assert.equal(result.boldCSS,"700");
 assert.equal(result.fallback.confidence,0);
 assert.equal(result.noOverlay,false);assert.equal(result.unconfirmed,"");
 assert.equal(result.text,"여기서 기다려");
 assert.match(result.font,/Apple SD Gothic Neo|Noto Sans KR/);
 console.log("PASS",name,"offline synthetic stroke regular/bold, Korean system stack, one raster, uncertain fallback and no unconfirmed overlay");
}finally{await browser.close();}

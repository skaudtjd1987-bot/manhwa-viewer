import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile, stat, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve, extname } from "node:path";
const base=process.cwd(),types={".js":"text/javascript",".html":"text/html",".json":"application/json",".wasm":"application/wasm",".png":"image/png",".woff2":"font/woff2",".webmanifest":"application/manifest+json"};
const server=createServer(async(req,res)=>{
 try{
 const url=new URL(req.url,"http://localhost"),path=resolve(base,"."+decodeURIComponent(url.pathname==="/"?"/index.html":url.pathname));
 if(url.pathname==="/probe.html"){res.writeHead(200,{"Content-Type":"text/html"});res.end("<!doctype html><title>Offline probe</title>");return;}
 if(!path.startsWith(base+"/")){res.writeHead(403);res.end();return;}
 const info=await stat(path);if(!info.isFile())throw Error("not file");
 res.writeHead(200,{"Content-Type":types[extname(path)]||"application/octet-stream","Content-Length":info.size});res.end(await readFile(path));
 }catch(e){res.writeHead(404);res.end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const url="http://127.0.0.1:"+server.address().port;
const profile=await mkdtemp(resolve(tmpdir(),"lmp-offline-"));
let context;
try {
 context=await chromium.launchPersistentContext(profile,{headless:true});
 const page=context.pages()[0]||await context.newPage();
 page.on("console",m=>console.log("browser",m.type(),m.text().slice(0,500)));
 page.on("pageerror",e=>console.error("page",e.message));
 await page.goto(url+"/probe.html");
 await page.evaluate(async()=>{
  await navigator.serviceWorker.register("/sw.js",{scope:"/"});
  await navigator.serviceWorker.ready;
  if(!navigator.serviceWorker.controller)await new Promise((r,j)=>{const t=setTimeout(()=>j(Error("SW control timeout")),120000);navigator.serviceWorker.addEventListener("controllerchange",()=>{clearTimeout(t);r();},{once:true});});
 });
 console.log("Service worker active");
 await page.evaluate(async()=>{
 const c=await caches.open("transformers-cache"),root="https://huggingface.co/Xenova/m2m100_418M/resolve/main/";
 for(const file of ["config.json","generation_config.json","tokenizer.json","tokenizer_config.json","special_tokens_map.json","onnx/encoder_model_quantized.onnx","onnx/decoder_model_merged_quantized.onnx"]){
  const u=root+file,r=await fetch(u);if(!r.ok||r.status!==200||r.headers.has("content-range"))throw Error(file+" HTTP "+r.status);console.log("caching",file,r.headers.get("content-length"),JSON.stringify(await navigator.storage.estimate()));try{await c.put(u,r);}catch(e){throw Error("Cache write "+file+": "+e.message+" "+JSON.stringify(await navigator.storage.estimate()));}const saved=await c.match(u);if(!saved||saved.status!==200)throw Error("Cache readback "+file);console.log("cached",file);
 }
 for(const [repo,extra] of [["Xenova/opus-mt-jap-en",[]],["teamwon/opus-mt-en-ko-onnx",["tokenizer_target.json"]]]){
   for(const name of ["config.json","generation_config.json","tokenizer.json","tokenizer_config.json","onnx/encoder_model_quantized.onnx","onnx/decoder_model_merged_quantized.onnx",...extra]){
     const u="https://huggingface.co/"+repo+"/resolve/main/"+name;
     const r=await fetch(u);if(!r.ok||r.status!==200||r.headers.has("content-range"))throw Error("Pivot model "+repo+" "+name+" HTTP "+r.status);
     if(name.endsWith(".onnx")){
       const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle("lmp-model-files-v1",{create:true});
       const key=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(u))),v=>v.toString(16).padStart(2,"0")).join("")+".onnx";
       const h=await dir.getFileHandle(key,{create:true});await r.body.pipeTo(await h.createWritable());
       if((await h.getFile()).size<1000000)throw Error("Pivot ONNX file too small");
     }else await c.put(u,r);
   }
 }
 for(const name of ["vocab.json","target_vocab.json"]){const u="https://huggingface.co/Linguonnx/opus-mt-en-ko-onnx/resolve/main/"+name,r=await fetch(u);if(!r.ok)throw Error("Exact vocab "+name+" HTTP "+r.status);const v=await r.clone().json();console.log("Original vocab",name,Object.keys(v).length,v["</s>"],v["<pad>"],v["<unk>"]);await c.put(u,r);}
 const u="https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz",r=await fetch(u);if(!r.ok)throw Error("OCR pack HTTP "+r.status);await c.put(u,r);
 });
 const probe=async()=>{
 return page.evaluate(async()=>{
 const ask=(path,msg)=>new Promise((resolve,reject)=>{
  const w=new Worker(path,{type:"module"}),t=setTimeout(()=>finish(Error("worker timeout "+path)),240000);
  function finish(err,data){clearTimeout(t);w.terminate();err?reject(err):resolve(data);}
  w.onerror=e=>finish(Error(e.message||"worker load failure "+path));
  w.onmessage=e=>{const d=e.data;if(d.type==="error")finish(Error(d.message));else if(d.type==="texts"||d.type==="bubbles")finish(null,d);else if(d.type==="progress")console.log(d.phase,d.pct,d.detail);};
  w.postMessage(msg);
 });
 const mt=await ask("/vendor/cap-worker.js",{type:"mangaDirect",texts:["こんにちは。ありがとう。","今日はいい天気です。"],src:"ja"});
 if(!mt.texts||mt.texts.length!==2||mt.texts.some(t=>!t||!/[가-힣]/.test(t)))throw Error("Invalid Korean output "+JSON.stringify(mt));
 const c=document.createElement("canvas");c.width=1200;c.height=900;const x=c.getContext("2d");x.fillStyle="white";x.fillRect(0,0,c.width,c.height);x.fillStyle="black";x.font="bold 36px Arial";x.fillText("HELLO WORLD",80,120);x.fillText("GOOD MORNING",80,250);
 const blob=await new Promise(r=>c.toBlob(r,"image/png"));
 const ocr=await ask("/vendor/ocr-worker.js",{type:"ocr",image:blob,width:c.width,height:c.height,langs:"eng"});
 if(!ocr.bubbles?.some(b=>/HELLO|WORLD|GOOD|MORNING/i.test(b.text)))throw Error("No expected OCR text "+JSON.stringify(ocr));
 return {translations:mt.texts,ocr:ocr.bubbles.map(b=>b.text)};
 });
 };
 console.log("Warm run",await probe());
 await page.evaluate(async()=>{
   const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle("lmp-model-files-v1",{create:true}),cache=await caches.open("transformers-cache");
   for(const name of ["encoder_model_quantized.onnx","decoder_model_merged_quantized.onnx"]){
     const url="https://huggingface.co/Xenova/m2m100_418M/resolve/main/onnx/"+name;
     const r=await cache.match(url);if(!r||!r.body)throw Error("missing source "+name);
     const key=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(url))),v=>v.toString(16).padStart(2,"0")).join("")+".onnx";
     const h=await dir.getFileHandle(key,{create:true}),writer=await h.createWritable();
     await r.body.pipeTo(writer);
     const file=await h.getFile();if(file.size<100000000)throw Error("OPFS size "+name);
     await cache.delete(url);
     if(await cache.match(url))throw Error("cache not removed "+name);
     console.log("OPFS model verified",name,file.size);
   }
 });
 await context.setOffline(true);
 console.log("Fresh worker, network disabled",await probe());
 // Exercise the actual mobile route with fresh, sequential workers, no external network.
 const mobile=await page.evaluate(async()=>{
   const ask=(texts,pair)=>new Promise((resolve,reject)=>{
     const w=new Worker("/vendor/cap-worker.js",{type:"module"}),timer=setTimeout(()=>finish(Error(pair+" timed out")),240000);
     function finish(err,data){clearTimeout(timer);w.terminate();err?reject(err):resolve(data);}
     w.onerror=e=>finish(Error(pair+" "+(e.message||"worker failed")));
     w.onmessage=e=>{const d=e.data;if(d.type==="error")finish(Error(pair+" "+d.message));else if(d.type==="texts")finish(null,d.texts);else if(d.type==="progress")console.log("pivot",pair,d.phase,d.pct,d.detail);};
     w.postMessage({type:"translateTexts",texts,pair,offline:true});
   });
   const samples=["こんにちは。ありがとう。","今日はいい天気です。"];
   const english=await ask(samples,"ja-en");
   if(english.length!==2||english.some(x=>!/[A-Za-z]/.test(x)||/[\u3040-\u30ff]/.test(x)))throw Error("Japanese-English stage failed: "+JSON.stringify(english));
   await new Promise(r=>setTimeout(r,600));
   console.log("Japanese-English intermediate",JSON.stringify(english));
   const korean=await ask(english,"en-ko");
   console.log("Mapped Korean output",JSON.stringify(korean));
   if(korean.length!==2||korean.some(x=>!x||!/[가-힣]/.test(x)||/<unk>|�/.test(x)))throw Error("English-Korean stage failed: "+JSON.stringify(korean));
   if(!/(안녕|감사|고마)/.test(korean[0])||!/(날씨|날|오늘)/.test(korean[1]))throw Error("Unexpected semantic output: "+JSON.stringify(korean));
   return {samples,english,korean};
 });
 console.log("MOBILE PIVOT OFFLINE PASS",JSON.stringify(mobile));

}finally{try{if(context)await context.close();}finally{server.close();await rm(profile,{recursive:true,force:true});}}

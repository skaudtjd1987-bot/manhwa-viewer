import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {resolve,extname,sep} from "node:path";
import {deflateSync} from "node:zlib";
import {chromium,webkit,devices} from "playwright";

const crc32=b=>{let c=0xffffffff;for(const v of b){c^=v;for(let k=0;k<8;k++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;};
function zip(entries){
 let off=0, chunks=[],central=[];
 for(const [n,b] of entries){const name=Buffer.from(n),body=Buffer.from(b),h=Buffer.alloc(30),c=Buffer.alloc(46),crc=crc32(body);
 h.writeUInt32LE(0x04034b50);h.writeUInt16LE(20,4);h.writeUInt16LE(0x800,6);h.writeUInt32LE(crc,14);h.writeUInt32LE(body.length,18);h.writeUInt32LE(body.length,22);h.writeUInt16LE(name.length,26);
 c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x800,8);c.writeUInt32LE(crc,16);c.writeUInt32LE(body.length,20);c.writeUInt32LE(body.length,24);c.writeUInt16LE(name.length,28);c.writeUInt32LE(off,42);
 chunks.push(h,name,body);central.push(c,name);off+=h.length+name.length+body.length;}
 const list=Buffer.concat(central),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50);e.writeUInt16LE(entries.length,8);e.writeUInt16LE(entries.length,10);e.writeUInt32LE(list.length,12);e.writeUInt32LE(off,16);
 return Buffer.concat([...chunks,list,e]);
}
function pngChunk(type,body){const n=Buffer.alloc(4),tail=Buffer.alloc(4),data=Buffer.concat([Buffer.from(type),body]);n.writeUInt32BE(body.length);tail.writeUInt32BE(crc32(data));return Buffer.concat([n,data,tail]);}
const header=Buffer.alloc(13);header.writeUInt32BE(1,0);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),pngChunk("IHDR",header),pngChunk("IDAT",deflateSync(Buffer.from([0,200,20,90,255]))),pngChunk("IEND",Buffer.alloc(0))]);
const padded=process.env.LUNERA_PADDED_PAGE_FIXTURE==="1";
const ordered=padded?["01.png","1.png","2.png","10.png"]:["1.png","2.png","10.png"];
function fixture(depth){const names=padded?(depth===3?["10","2","1","01"]:["10","01","2","1"]):["10","2","1"];let sub=zip(names.map(n=>["pages/"+n+".png",png]));for(let i=depth-1;i>=1;i--)sub=zip([["volume/depth-"+(i+1)+(i%2?".cbz":".zip"),sub]]);return sub;}

const root=resolve(process.env.LUNERA_APP_ROOT||".");
const engine=process.env.LUNERA_BROWSER||"chromium";
const expected=process.env.LUNERA_EXPECT_VERSION||"1.8.19";
const scope="/studio/reader/";
const mime={".html":"text/html; charset=utf-8",".js":"application/javascript",".json":"application/json",".png":"image/png",".webmanifest":"application/manifest+json"};
const offlineSmoke=process.env.LUNERA_OFFLINE_SHELL==="1";
const forceArchiveFailure=process.env.LUNERA_FORCE_ARCHIVE_FETCH_FAILURE==="1";
const previousRoot=process.env.LUNERA_PREVIOUS_APP_ROOT?resolve(process.env.LUNERA_PREVIOUS_APP_ROOT):null;
const previous=process.env.LUNERA_PREVIOUS_VERSION;
const releaseCache=process.env.LUNERA_RELEASE_CACHE;
let servingRoot=root,serveOnline=true;
const server=createServer(async(req,res)=>{
 if(!serveOnline){req.socket.destroy();return;}
 try{
  const path=new URL(req.url,"http://localhost").pathname;
  if(!path.startsWith(scope))throw Error("outside");
  const file=resolve(servingRoot,decodeURIComponent(path.slice(scope.length))||"index.html");
  if(!file.startsWith(servingRoot+sep))throw Error("outside");
  const bytes=await readFile(file);res.writeHead(200,{"Content-Type":mime[extname(file)]||"application/octet-stream","Content-Length":bytes.length});
  res.end(req.method==="HEAD"?undefined:bytes);
 }catch(_){res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const base="http://127.0.0.1:"+server.address().port, url=base+scope;
const browser=await ({chromium,webkit}[engine]).launch({executablePath:process.env.LUNERA_BROWSER_PATH||undefined});
try{
 for(const depth of [3,4]){
  serveOnline=true;
  servingRoot=previousRoot||root;
  const {defaultBrowserType:_,...device}=devices[expected.startsWith("2.")?"iPad Pro 11":"iPhone 15 Pro Max"];
  const context=await browser.newContext({...device,serviceWorkers:offlineSmoke?"allow":"block"});
  await context.route("**/*",route=>route.request().url().startsWith(base)?route.continue():route.abort());
  const warnings=[];
  const listen=p=>{p.on("pageerror",e=>warnings.push(String(e)));p.on("console",m=>{if(["warn","warning","error"].includes(m.type()))warnings.push(m.text());});p.on("requestfailed",r=>{if(r.url().startsWith(base)&&!r.url().endsWith(".mp3"))warnings.push(r.url()+" "+r.failure()?.errorText);});};
  let page=await context.newPage(); listen(page);
  try{
    await page.goto(url,{waitUntil:"domcontentloaded",timeout:15000});
    if(previousRoot){
      assert.ok(offlineSmoke && previous && releaseCache,"upgrade requires old app version and expected cache");
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller,{},{timeout:75000});
      assert.ok((await page.locator("#appVer").textContent()).includes("v"+previous));
      // Sentinel in the exact existing ML cache family; an app shell update must not delete the models.
      await page.evaluate(async()=>{const c=await caches.open("lmp-ml-runtime-v1");await c.put("upgrade-model-sentinel",new Response("preserve"));});
      servingRoot=root;
      await page.evaluate(async()=>{const reg=await navigator.serviceWorker.getRegistration();await reg.update();});
      // Both shipped workers call skipWaiting after precache. Waiting state can disappear between polls.
      // Resolve the worker reply first, then test its value in Node. An async browser
      // predicate can resolve false after waitForFunction has already accepted its Promise.
      let activeCache=null;
      for(let start=Date.now();Date.now()-start<75000;){
        activeCache=await page.evaluate(()=>{
          const c=navigator.serviceWorker.controller;
          if(!c)return null;
          const mc=new MessageChannel();
          return new Promise(resolve=>{const finish=value=>{clearTimeout(t);mc.port1.close();resolve(value);};const t=setTimeout(()=>finish(null),800);mc.port1.onmessage=e=>finish(e.data?.cache??null);c.postMessage({type:"lmp-release-info"},[mc.port2]);});
        });
        if(activeCache===releaseCache)break;
        await new Promise(resolve=>setTimeout(resolve,200));
      }
      assert.equal(activeCache,releaseCache,"browser controller must report exact new cache identity");
      assert.equal(await page.evaluate(async()=>await (await (await caches.open("lmp-ml-runtime-v1")).match("upgrade-model-sentinel"))?.text()),"preserve","old ML cache preserved");
      const cachedBuild=await page.evaluate(async cache=>{
        const c=await caches.open(cache);
        const response=await c.match(new URL("index.html",location.href));
        return (await response?.text())?.match(/var APP_VER = "v([^"]+)"/)?.[1];
      },releaseCache);
      assert.equal(cachedBuild,expected,"new active cache must contain exact new index.html");
      await page.reload({waitUntil:"domcontentloaded",timeout:20000});
      assert.ok((await page.locator("#appVer").textContent()).includes("v"+expected),"reloaded navigation must serve new version");
      console.log("PASS",engine,"cached production",previous,"updated to",expected,"without clearing existing ML cache");
    }
    assert.match(await page.locator("#appVer").textContent(),new RegExp(expected.replace(/\./g,"\\.")));
    if(offlineSmoke){
      await page.waitForFunction(()=>!!navigator.serviceWorker.controller,{},{timeout:75000});
      const shell=await page.evaluate(async()=>!!await caches.match(new URL("index.html", location.href)));
      assert.equal(shell,true,"actual SW cached the app shell");
      serveOnline=false;
      await assert.rejects(fetch(url,{cache:"no-store"}),"origin no longer serves any bytes");
      if(engine!=="webkit")await context.setOffline(true);
      await page.close();
      const reopened=await context.newPage();
      await reopened.goto(url+"?offline-reopen="+depth,{waitUntil:"domcontentloaded",timeout:20000});
      page=reopened; listen(page);
      assert.match(await page.locator("#appVer").textContent(),new RegExp(expected.replace(/\./g,"\\.")));
      assert.equal(await page.evaluate(()=>!!navigator.serviceWorker.controller),true,"reopened shell controlled by service worker");
      console.log("PASS",engine,expected,"cached app reopened in fresh page with origin disconnected; browser offline emulation:",engine!=="webkit");
      if(forceArchiveFailure) {
        await page.evaluate(async()=>{
      const realFetch=window.fetch.bind(window);
      window.__forcedArchiveFetchRejects=0;
      window.__forcedArchiveCacheMisses=0;
      const match=Cache.prototype.match;
      Cache.prototype.match=function(input,...options){
        const path=new URL(typeof input==="string"?input:input.url||input.href,location.href).pathname;
        if(/\/vendor\/libarchive(?:-factory\.js|-worker\.js|\.wasm)$/.test(path)){
          window.__forcedArchiveCacheMisses++;
          return Promise.resolve(undefined);
        }
        return match.call(this,input,...options);
      };
      window.fetch=(input,init)=>{
        const path=new URL(typeof input==="string"?input:input.url||input.href,location.href).pathname;
        if(/\/vendor\/libarchive(?:-factory\.js|-worker\.js|\.wasm)$/.test(path)){
          window.__forcedArchiveFetchRejects++;
          return Promise.reject(new TypeError("fixture forced archive fetch failure"));
        }
        return realFetch(input,init);
      };

          // Standard ZIP can take a fast path, so explicitly exercise the actual
          // LibArchive initializer used for archives requiring the WASM engine.
          let timer;
          try{
            await Promise.race([
              ensureLibarchive(),
              new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error("LibArchive initializer timeout after forcing fetch and cache misses")),20000);})
            ]);
            if(!Engine.laReady)throw Error("LibArchive worker did not start");
          }finally{clearTimeout(timer);}
        });
      }
    }
    const outer="archive-depth-"+depth+".zip";
    await page.locator("#filePick").setInputFiles({name:outer,mimeType:"application/zip",buffer:fixture(depth)});
    const importChoice=page.getByRole("button",{name:"이번만 보기",exact:true});
    await importChoice.waitFor({timeout:12000});
    await importChoice.click();
    const tap=async name=>{
      const loc=page.locator(".card[data-name="+JSON.stringify(name)+"]").first();
      const t=Date.now();
      try{await loc.waitFor({timeout:30000});await loc.click({timeout:5000});}
      catch(e){console.error("archive traversal failed",name,"depth",depth,"visible cards",await page.locator(".card").evaluateAll(cards=>cards.slice(0,20).map(c=>c.dataset.name)),"messages",warnings.slice(-12));throw e;}
      if(Date.now()-t>2500)console.log("SLOW archive traversal",name,Date.now()-t,"ms");
    };
    await tap(outer);
    for(let i=2;i<=depth;i++){await tap("volume");await tap("depth-"+i+(i%2===0?".cbz":".zip"));}
    await tap("pages");
    await page.locator(".card.kind-image").first().waitFor({timeout:10000});
    if(padded){
      assert.deepEqual(await page.evaluate(()=>imagesIn(cwd).map(x=>x.name)),ordered,"default sort must already be deterministic");
      await page.locator("#btnSortMode").click();
      await page.getByText(/페이지 번호순 · 1, 2, 10/).click();
    }
    const order=await page.evaluate(()=>imagesIn(cwd).map(x=>x.name));
    assert.deepEqual(order,ordered);
    assert.deepEqual(await page.locator(".card.kind-image").evaluateAll(cards=>cards.map(card=>card.dataset.name)),ordered,"visible explorer and reader must agree");
    await tap("1.png");
    await page.waitForFunction(n=>reader?.pages?.length===n&&!!document.querySelector("#viewCur img")?.naturalWidth,ordered.length,{timeout:12000});
    assert.deepEqual(await page.evaluate(()=>reader.pages.map(x=>x.name)),order);
    if(forceArchiveFailure){
      const failures=await page.evaluate(()=>window.__forcedArchiveFetchRejects);
      assert.ok(failures>=3,"all archive engine assets must encounter the forced fetch failure: "+failures);
      const misses=await page.evaluate(()=>window.__forcedArchiveCacheMisses);
      assert.ok(misses>=3,"all three direct CacheStorage reads must be forced misses");
      const backed=await page.evaluate(async cache=>{
        const keys=["libarchive-factory.js","libarchive.wasm","libarchive-worker.js"];
        return await Promise.all(keys.map(async n=>(await idbGet("archive-cache:"+cache+":"+n))?.byteLength||0));
      },releaseCache);
      assert.ok(backed.every(size=>size>0),"all three independent byte backups must exist");
      console.log("PASS",engine,expected,"IndexedDB byte fallback after",failures,"forced fetch and",misses,"forced CacheStorage failures");
    }
    console.log("PASS",engine,expected,depth+" archive layers through real upload/browse/reader UI; numeric page order:",JSON.stringify(order));
  }finally{await context.close();}
 }
}finally{await browser.close();await new Promise(r=>server.close(r));}

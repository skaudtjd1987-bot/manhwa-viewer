import assert from "node:assert/strict";
import { createReadStream } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit, devices } from "playwright";

const root = resolve(fileURLToPath(new URL("../", import.meta.url)));
const scope = "/studio/lunera-multiplayer/";
const browserName = process.env.LUNERA_BROWSER || "chromium";
const browser = { chromium, webkit }[browserName];
assert.ok(browser, "Choose chromium or webkit");
// Playwright 1.56 has no iPhone 16 Pro Max preset.
const {defaultBrowserType: _unused, ...iphone} = devices["iPhone 15 Pro Max"];
const shellOnly = process.argv.includes("--shell-only");
const dropShellCache = process.argv.includes("--drop-shell-cache");
const quality = process.argv.includes("--manga-quality");
const posterPolicy = process.argv.includes("--poster-dialogue-policy");
const repeat = process.argv.includes("--manga-repeat");
const repeatSame = process.argv.includes("--manga-repeat-same");
const fixtureOCR = process.argv.includes("--manga-fixture-ocr");
const full = !shellOnly && !quality && !posterPolicy && !repeat && !repeatSame && !fixtureOCR && !process.argv.includes("--ocr-only");
const packs = shellOnly ? [] : posterPolicy ? ["ocr-eng","ocr-jpn"] : (quality || repeat || repeatSame) ? ["ocr-jpn", "mt-ja-en", "mt-en-ko"] : fixtureOCR ? ["ocr-jpn"] : full ? ["ocr-eng", "mt-ja-en", "mt-en-ko"] : ["ocr-eng"];
const profile = await mkdtemp(join(tmpdir(), "lunera-iphone-"));
const mime = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".webmanifest": "application/manifest+json", ".webp": "image/webp", ".png": "image/png", ".woff2": "font/woff2" };
const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (!path.startsWith(scope)) throw Error("outside scope");
    const file = resolve(root, path.slice(scope.length) || "index.html");
    if (!file.startsWith(root + sep)) throw Error("outside root");
    const info = await stat(file);
    if (!info.isFile()) throw Error("not a file");
    res.writeHead(200, { "Content-Type": mime[extname(file)] || "application/octet-stream", "Content-Length": info.size });
    if (req.method === "HEAD") res.end();
    else createReadStream(file).on("error", () => res.destroy()).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const url = "http://127.0.0.1:" + server.address().port + scope;
let context;
async function launch(offline) {
  const proxy = offline ? "http://127.0.0.1:1" : process.env.LUNERA_TEST_PROXY;
  context = await browser.launchPersistentContext(profile, {
    ...iphone, viewport: {width: 440, height: 956},
    screen: {width: 440, height: 956}, headless: true,
    offline: offline && browserName === "chromium",
    executablePath: process.env.LUNERA_BROWSER_PATH || undefined,
    proxy: proxy ? { server: proxy, bypass: "127.0.0.1,localhost" } : undefined,
  });
  const page = context.pages()[0] || await context.newPage();
  context.on("requestfailed", req => console.error("Fetch failed", new URL(req.url()).pathname, req.failure()?.errorText));
  const navigation = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
  assert.ok(navigation?.ok(), "entry page returns a usable HTTP response");
  if (offline) {
    const source = navigation.headers()["x-lunera-shell"];
    if (dropShellCache) assert.equal(source, "indexeddb", "entry page came from the independent backup");
    console.log("Cold entry source:", source || "CacheStorage");
  }
  await page.waitForFunction(() => window.__viewer?.dl && !!navigator.serviceWorker.controller, undefined, { timeout: 120000 });
  return page;
}
async function runOfflineStage(label, work, limitMs, getTrace=()=>null) {
  console.log("Offline test start:", label);
  const began = performance.now();
  let watchdog;
  try {
    const value = await Promise.race([
      Promise.resolve().then(work),
      new Promise((_, reject) => {
        watchdog = setTimeout(() => reject(Error(`${label} exceeded ${limitMs/1000}s (last trace: ${getTrace() || "none"})`)), limitMs);
      }),
    ]);
    console.log("Offline test done:", label, Math.round(performance.now()-began)+" ms");
    return value;
  } finally {
    clearTimeout(watchdog);
  }
}
async function installSafeOfflineTrace(page) {
  await page.evaluate(() => {
    const original = lmpTrace;
    lmpTrace = function(stage, detail="") {
      original(stage, detail);
      if (!["WORKER_START","WORKER_SWITCH","WORKER_CREATE_ERROR","WORKER_DONE","WORKER_ERROR","WORKER_PROGRESS"].includes(stage)) return;
      // Log only enumerated worker names, supported pairs, phase and counters.
      // Never print paths, URLs, worker errors, input images, OCR or translated text.
      const match = String(detail).match(/^(ocr (?:eng|jpn_vert)|translateTexts (?:ja-en|en-ko))(?: (ocr|mt|model) (\d{1,3})%(?: |$))?/);
      if (!match) return;
      const knownDetail = String(detail).match(/(?:원문 토크나이저 로딩|한국어 출력 사전 로딩|한국어 ONNX 세션 생성 시작|한국어 ONNX 세션 생성 완료|한국어 토큰 생성|한국어 출력 재추론|세션 진단 (?:encoder_model|decoder_model_merged|decoder_with_past_model|decoder_model)(?:_data)? (?:opfs-check|opfs-hit|idb-check|idb-hit|cache-check|cache-hit|cache-miss|read-start|first-chunk|read-done)|세션 진단 (?:ja-en|en-ko) (?:pipeline-hit|pipeline-miss|dispose-start|dispose-error|dispose-done|model-metadata-ready|pipeline-init|pipeline-ready|pipeline-retry|inference-start|inference-done))/)?.[0];
      console.info("[offline-worker] " + [stage, match[1], match[2], match[3], knownDetail].filter(Boolean).join(" "));
    };
  });
}
async function lmpAssertProxyBlocks(page) {
  const unreachable = await page.evaluate(async () => {
    try {
      await fetch("https://cdn.jsdelivr.net/npm/onnxruntime-common@1.22.0-dev.20250409-89f8206ba4/+esm?lunera-offline-probe", {
        cache: "no-store", signal: AbortSignal.timeout(5000)
      });
      return false;
    } catch (err) { return err.name !== "TimeoutError"; }
  });
  assert.equal(unreachable, true, "WebKit external network is blocked, not just slow");
}
async function openBubbleFixture(page) {
  return page.evaluate(async () => {
    const canvas=document.createElement("canvas");
    canvas.width=400;canvas.height=620;
    const ctx=canvas.getContext("2d");
    ctx.fillStyle="#f9f4e6";ctx.fillRect(0,0,400,620);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    const nodes=[0,1].map(i=>({id:"bubble-fixture-"+i,name:"page-"+i+".png",kind:"image",file:blob}));
    const folder={id:"bubble-fixture",name:"Bubble fixture",kind:"folder",children:nodes};
    if(!await mgGet("bubble-fixture::bubble-fixture-0"))await mgPut({
      key:"bubble-fixture::bubble-fixture-0",index:0,src:"ja",tgt:"ko",dialoguePolicy:"manual",
      bubbles:[
        {x:.15,y:.20,w:.32,h:.15,text:"元の文章",tr:"수정하기 전 대사"},
        {x:.52,y:.43,w:.30,h:.15,text:"待ってください",tr:"그대로 남을 대사"},
      ],
    });
    await openReader(nodes,0,folder,{fresh:true});
  });
}
async function openSequentialFixture(page, lastTrace, samePanel=false) {
  const png = await readFile(join(root, "tests/fixtures/vertical-bubbles.png"));
  await runOfflineStage("open independent vertical reader pages", () => page.evaluate(async ({bytes,samePanel}) => {
    const source = await createImageBitmap(new Blob([new Uint8Array(bytes)], {type:"image/png"}));
    const nodes = [];
    try {
      // Retain the exact fixture dimensions; each page contains a different panel.
      // This makes page/cache mix-ups observable rather than reusing identical art.
      for (const [i, top, bottom] of [[0, .035, .235], [1, samePanel ? .035 : .535, samePanel ? .235 : .755]]) {
        const c = document.createElement("canvas");
        c.width = source.width; c.height = source.height;
        const ctx = c.getContext("2d");
        ctx.fillStyle = "#15141d"; ctx.fillRect(0,0,c.width,c.height);
        const y=Math.floor(c.height*top), h=Math.floor(c.height*bottom)-y;
        ctx.drawImage(source,0,y,c.width,h,0,y,c.width,h);
        const file = await new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error("reader fixture did not encode")),"image/png"));
        nodes.push({id:"sequential-page-"+i,name:"sequential-"+(i+1)+".png",kind:"image",file});
      }
    } finally { source.close(); }
    const folder={id:"sequential-offline-fixture",name:"Offline sequence",kind:"folder",children:nodes};
    window.__sequentialFixture={nodes,folder};
    reader.spreadMode="single";reader.rtl=true;
    await openReader(nodes,0,folder,{fresh:true});
    await setReaderFit("screen");
  }, {bytes:[...png],samePanel}), 30_000,lastTrace);
}
function fixtureText(text) {
  return String(text||"").normalize("NFKC").replace(/[^\p{L}\p{N}]/gu,"").slice(0,32);
}
async function checkSequentialFixtureOCR(page,lastTrace){
  await openSequentialFixture(page,lastTrace);
  const seen=[];
  for(const index of [0,1]){
    const result=await runOfflineStage("fixture OCR without translation page "+(index+1),()=>page.evaluate(async index=>{
      if(index)readerGoTo(index);
      const image=await mgPageBlob(index);
      const decoded=await createImageBitmap(image);
      let raw;
      try{
        raw=(await mgAsk({type:"ocr",image,width:decoded.width,height:decoded.height,langs:"jpn_vert"})).bubbles||[];
      }finally{decoded.close();await mgReleaseOCR();}
      // This invokes the actual reader's dialogue policy; do not evaluate MT here.
      const guarded=await mgTranslatePage({index,src:"ja",tgt:"ko",force:true,reocr:true,skipMt:true});
      return {raw:raw.map(b=>[b.text,b.x,b.y]),guarded:guarded.bubbles.map(b=>b.text)};
    },index),90_000,lastTrace);
    const raw=result.raw.map(([text,x,y])=>[fixtureText(text),Math.round(x*100),Math.round(y*100)]);
    const guarded=result.guarded.map(fixtureText);
    console.log("Synthetic Japanese fixture page",index+1,"OCR rows (text,x%,y%)",JSON.stringify(raw),"dialogue kept",JSON.stringify(guarded));
    seen.push(guarded);
  }
  assert.ok(seen[0].includes("ここで待って"),"positive speech missing after real reader dialogue policy");
  assert.ok(seen[1].includes("まだ誰もいません"),"negation speech missing after real reader dialogue policy");
  console.log("PASS",browserName,"two fixture pages recognized and retained independently of MT");
}
async function checkSequentialReader(page, lastTrace, samePanel=false) {
  await openSequentialFixture(page,lastTrace,samePanel);
  const expected = [
    {page:0, original:"ここで待って", meaning:[/여기|이곳/,/기다/]},
    samePanel ? {page:1, original:"ここで待って", meaning:[/여기|이곳/,/기다/]} : {page:1, original:"まだ誰もいません", meaning:[/아직|여전히/,/아무도|아무|사람/,/없|않/]},
  ];
  const records=[];
  for (const spec of expected) {
    const state=await runOfflineStage("translate reader page "+(spec.page+1), async ()=>{
      if(spec.page) await page.evaluate(index=>readerGoTo(index),spec.page);
      await page.waitForFunction(index=>reader.index===index&&mgCurrentImage()?.complete&&mgCurrentImage()?.naturalWidth>0,spec.page,{timeout:20_000});
      // Invoke the same reader control and its actual UI handler; do not inject
      // OCR rows or substitute model responses.
      await page.evaluate(()=>{mgOpenSheet();});
      await page.locator("#btnMgGo").click();
      await page.waitForFunction(()=>{
        const status=document.querySelector("#mgStatus")?.textContent||"";
        return !manga.busy && /^(?:3\/3|번역 실패:)|확인된 말풍선이 없어/.test(status);
      },undefined,{timeout:350_000});
      return page.evaluate(async ()=>{
        const rec=await mgGet(mgKey());
        const state={index:reader.index,fit:reader.fit,spread:reader.spreadMode,rtl:reader.rtl,pos:restoreReaderPos(),key:rec?.key,recordIndex:rec?.index,partial:rec?.partial||false,bubbles:rec?.bubbles||[]};
        closeSheet();
        state.overlays=[...document.querySelectorAll("#mangaOv .mg-b")].map(node=>node.textContent);
        return state;
      });
    },360_000,lastTrace);
    assert.deepEqual([state.index,state.fit,state.spread,state.rtl,state.pos,state.recordIndex],[spec.page,"screen","single",true,spec.page,spec.page]);
    assert.equal(state.partial,false,"translations must finish before advancing");
    console.log("Synthetic Japanese translated page",spec.page+1,"saved source order",JSON.stringify(state.bubbles.map(b=>fixtureText(b.text))));
    const bubble=state.bubbles.find(b=>fixtureText(b.text)===spec.original);
    assert.ok(bubble,"fixture speech not retained on reader page "+(spec.page+1));
    for(const match of spec.meaning) assert.match(bubble.tr,match);
    if(spec.original==="まだ誰もいません") assert.doesNotMatch(bubble.tr,/없(?:지|는\s*건)\s*않/,"must not invert the negative meaning");
    assert.ok(state.overlays.includes(bubble.tr),"translated bubble is visible in reader");
    records.push({key:state.key,text:bubble.tr});
  }
  assert.notEqual(records[0].key,records[1].key,"pages must never share a translation key");
  await runOfflineStage("reopen reader and revisit saved translations",async ()=>{
    await page.evaluate(async ()=>{
      const {nodes,folder}=window.__sequentialFixture;
      closeReader();
      await openReader(nodes,undefined,folder,{resume:true});
    });
    assert.equal(await page.evaluate(()=>reader.index),1,"reopening resumes at the last page");
    await page.waitForFunction(txt=>[...document.querySelectorAll("#mangaOv .mg-b")].some(n=>n.textContent===txt),records[1].text,{timeout:15_000});
    await page.evaluate(()=>readerGoTo(0));
    await page.waitForFunction(txt=>reader.index===0&&[...document.querySelectorAll("#mangaOv .mg-b")].some(n=>n.textContent===txt),records[0].text,{timeout:15_000});
    assert.deepEqual(await page.evaluate(keys=>Promise.all(keys.map(async key=>(await mgGet(key))?.index)),records.map(r=>r.key)),[0,1]);
  },45_000,lastTrace);
  console.log("PASS",browserName,samePanel ? "two repeats of known positive speech in one offline browser, distinct keys and resume" : "two consecutive offline reader pages, Japanese negation, distinct saved overlays and resume position");
}
async function checkPosterGuard(page){
  const outcome=await page.evaluate(async()=>{
    const c=document.createElement("canvas");c.width=400;c.height=640;
    const ctx=c.getContext("2d");
    ctx.fillStyle="#101423";ctx.fillRect(0,0,400,640);
    ctx.fillStyle="#ef237f";ctx.font="bold 50px sans-serif";ctx.fillText("TOKYO SPEED",18,95);
    ctx.fillStyle="#ffffef";ctx.fillRect(245,250,110,70);
    ctx.fillStyle="#141620";ctx.font="bold 22px sans-serif";ctx.fillText("SIGN",267,295);
    const candidates=[
      {x:.07,y:.085,w:.31,h:.063,text:"東京速度",tr:"아포니"},
      {x:.66,y:.43,w:.15,h:.04,text:"案内板",tr:"엉뚱한 말"},
      {x:.12,y:.62,w:.1,h:.07,text:"ドーン",tr:"쾅",kind:"effect"},
    ];
    const positive=()=>{
      ctx.fillStyle="#fff";ctx.beginPath();ctx.ellipse(119,484,62,44,0,0,Math.PI*2);ctx.fill();
      ctx.fillStyle="#111";ctx.fillText("hello",98,493);
      const dialogue={x:.235,y:.735,w:.13,h:.045,text:"hello"};
      return mgDialogueFromImage(c,[...candidates,dialogue]).map(b=>b.text);
    };
    const blob=await new Promise(resolve=>c.toBlob(resolve,"image/png"));
    const node={id:"poster-fixture-1",name:"poster.png",kind:"image",file:blob};
    await mgPut({key:"poster-fixture::poster-fixture-1",index:0,src:"ja",tgt:"ko",bubbles:candidates});
    await openReader([node],0,{id:"poster-fixture",name:"Poster",kind:"folder",children:[node]},{fresh:true});
    let img;
    for(let i=0;i<80;i++){
      img=mgCurrentImage();if(img?.naturalWidth)break;
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    if(!img?.naturalWidth)throw Error("poster did not load");
    await mgLoadCurrent();
    const legacy=document.querySelectorAll("#mangaOv .mg-b").length;
    const wasTranslate=mgTranslateBubbles;
    await mgReleaseOCR();
    try{
      const fake=new EventTarget();
      fake.terminate=()=>{};
      fake.postMessage=m=>queueMicrotask(()=>fake.dispatchEvent(new MessageEvent("message",{data:{type:m.type==="ocr"?"bubbles":"error",bubbles:candidates}})));
      manga.worker=fake;
      mgTranslateBubbles=()=>{throw Error("Poster text reached the translation model");};
      const actual=await mgTranslatePage({src:"ja",tgt:"ko",force:true});
      const stored=await mgGet(mgKey());
      return {legacy,after:document.querySelectorAll("#mangaOv .mg-b").length,empty:actual.noDialogue,kept:stored.bubbles.length,positive:positive()};
    }finally{await mgReleaseOCR();mgTranslateBubbles=wasTranslate;}
  });
  assert.deepEqual(outcome,{legacy:0,after:0,empty:true,kept:3,positive:["hello"]});
  console.log("PASS",browserName,"poster signs and cached false bubbles stay hidden; real speech remains");
}
async function checkDensePosterPolicy(page) {
  const setup=await page.evaluate(async()=>{
    const c=document.createElement("canvas");
    c.width=720;c.height=1060;
    const x=c.getContext("2d"),rows=[];
    const background=x.createLinearGradient(0,0,720,1060);
    background.addColorStop(0,"#171320");background.addColorStop(.65,"#101931");background.addColorStop(1,"#271427");
    x.fillStyle=background;x.fillRect(0,0,720,1060);
    x.fillStyle="#873870";x.fillRect(0,591,720,16);
    x.fillStyle="#526377";x.beginPath();x.moveTo(174,858);x.lineTo(250,320);x.lineTo(316,282);x.lineTo(498,424);x.lineTo(603,855);x.closePath();x.fill();
    x.fillStyle="#aebac2";x.beginPath();x.moveTo(274,336);x.lineTo(314,303);x.lineTo(420,450);x.lineTo(386,734);x.lineTo(344,806);x.closePath();x.fill();
    x.fillStyle="#f3cfab";x.beginPath();x.ellipse(376,354,58,84,-.28,0,Math.PI*2);x.fill();
    x.fillStyle="#f8f6f1";x.fillRect(514,289,177,49);
    const put=(label,px,py,size,ink="#ffffff",kind)=>{
      // Keep synthetic legacy OCR boxes inside the same input rules as real OCR.
      const max=Math.min(716-px,720*((kind==="display"||kind==="effect") ? .84 : .41));
      x.font="bold "+size+"px sans-serif";
      if(x.measureText(label).width>max){size=Math.floor(size*max/x.measureText(label).width);x.font="bold "+size+"px sans-serif";}
      x.fillStyle=ink;x.fillText(label,px,py);
      rows.push({x:px/720,y:(py-size)/1060,w:x.measureText(label).width/720,h:size/1060,text:label,tr:"시험 문구",kind});
    };
    put("NIGHT CIRCUIT",31,96,76,"#f0dfe9","display");
    put("夜景線",40,156,40,"#ffffff","display");put("URBAN FLIGHT",372,162,38,"#ffffff","display");
    put("MIDNIGHT",521,323,31,"#131628");put("STUDIO",42,255,31);put("MIX ONE",44,307,31);
    put("TRACK TWO",41,372,31);put("HT EDIT",483,414,32);put("RACER",72,458,31);
    put("PERFORM",457,478,32);put("AFTER DARK",26,526,32);put("CITY LIGHTS",466,551,31);
    put("SOUND LAB",37,655,35);put("VOLUME UP",454,651,33);put("FILM CLUB",42,720,32);
    put("SHUTTER",478,723,37);put("北口",62,784,34);put("DRIVER",470,788,34);
    put("NIGHT STUDIO",28,926,61,"#edc9e7","display");put("ART EDITION",40,993,45,"#ded0ec","effect");
    const blob=await new Promise(resolve=>c.toBlob(resolve,"image/png"));
    const node={id:"dense-typography-screen",name:"dense-typography.png",kind:"image",file:blob};
    await openReader([node],0,{id:"dense-poster-fixture",name:"Dense art",kind:"folder",children:[node]},{fresh:true});
    window.__densePosterQA={rows,blob};
    await mgPut({key:mgKey(),index:0,src:"en",tgt:"ko",dialoguePolicy:"image-v1",bubbles:rows});
    await mgLoadCurrent();
    return {size:rows.length,valid:rows.filter(safeBubble).length,initial:document.querySelectorAll("#mangaOv .mg-b").length};
  });
  assert.deepEqual({size:setup.size,valid:setup.valid},{size:20,valid:20},"exercise 20 valid fixture boxes so the stale-overlay check is non-vacuous");
  assert.equal(setup.initial,0,"legacy automatic overlays must be screened before painting");
  const raw=await runOfflineStage("dense poster actual OCR",()=>page.evaluate(async()=>{
    const {blob}=window.__densePosterQA, bitmap=await createImageBitmap(blob);
    try{
      const rows=(await mgAsk({type:"ocr",image:blob,width:720,height:1060,langs:"eng"})).bubbles;
      return {raw:rows.length, safe:rows.filter(safeBubble).length, anchored:mgDialogueFromImage(bitmap,rows).length};
    }finally{bitmap.close();await mgReleaseOCR();}
  }),90_000);
  console.log("Synthetic dense poster metrics",JSON.stringify(raw));
  assert.ok(raw.raw>=4 && raw.safe>=4,"poster must contain detectable text, not silently pass because OCR returned nothing");
  assert.equal(raw.anchored,0,"dense poster raw OCR must reach no anchored speech");
  await page.evaluate(()=>{
    window.__densePosterQA.realMt=mgTranslateBubbles;
    window.__densePosterQA.calls=0;
    mgTranslateBubbles=()=>{window.__densePosterQA.calls++;throw Error("poster text reached automatic translation");};
    mgOpenSheet();
  });
  await page.locator('#mgSrc button[data-s="en"]').click();
  assert.equal(await page.locator("#mgTextScope").inputValue(),"dialogue");
  const automatic=await clickAndReadPosterResult(page,"default","dialogue");
  assert.match(automatic.status,/확인된 말풍선이 없어/);
  const result=await page.evaluate(async()=>{
    const stored=await mgGet(mgKey());
    await mgLoadCurrent();
    return {count:stored.bubbles.length,hidden:stored.suppressedByDialogue,overlays:document.querySelectorAll("#mangaOv .mg-b").length,calls:window.__densePosterQA.calls};
  });
  assert.deepEqual(result,{count:20,hidden:true,overlays:0,calls:0});
  await page.evaluate(async()=>{
    const qa=window.__densePosterQA;
    await mgReleaseOCR();
    const fake=new EventTarget();
    fake.terminate=()=>{};
    fake.postMessage=()=>queueMicrotask(()=>fake.dispatchEvent(new MessageEvent("message",{data:{type:"bubbles",bubbles:qa.rows}})));
    manga.worker=fake;
    mgTranslateBubbles=async rows=>{qa.explicit=rows.length;return rows;};
  });
  await page.locator("#mgTextScope").selectOption("all-text");
  assert.equal(await page.locator("#mgTextScope").inputValue(),"all-text","explicit scope is selected before the click");
  const all=await clickAndReadPosterResult(page,"all-text","all-text");
  assert.match(all.status,/^3\/3/);
  assert.equal(all.explicit,20,"all safe OCR rows should reach the explicit-text translation route");
  const explicit=await page.evaluate(async()=>{
    mgTranslateBubbles=window.__densePosterQA.realMt;
    return (await mgGet(mgKey())).dialoguePolicy;
  });
  assert.equal(explicit,"image-all-v2","explicit all-text mode remains available");
  await page.evaluate(()=>{
    const real=mgTranslateAlbum;
    window.__posterAlbumQA={calls:0,completed:false,record:null};
    mgTranslateAlbum=async function(opts){
      const qa=window.__posterAlbumQA;
      qa.calls++;qa.record={scope:opts?.scope,src:opts?.src,tgt:opts?.tgt};
      try{return await real.apply(this,arguments);}
      finally{qa.completed=true;mgTranslateAlbum=real;}
    };
  });
  assert.equal(await page.locator("#mgTextScope").inputValue(),"all-text");
  await page.locator("#btnMgAlbum").click();
  await page.waitForFunction(()=>window.__posterAlbumQA.completed,undefined,{timeout:25_000});
  assert.deepEqual(await page.evaluate(()=>window.__posterAlbumQA),{calls:1,completed:true,record:{scope:"all-text",src:"en",tgt:"ko"}});
  assert.equal(await page.evaluate(async()=>(await mgGet(mgKey())).dialoguePolicy),"image-all-v2","album scope must not replace a previously saved all-text record with dialogue");
  console.log("PASS",browserName,"dense poster with",raw.raw,"real OCR regions: zero automatic or stale overlays; explicit scope preserved");
}
async function clickAndReadPosterResult(page, label, expectedScope) {
  assert.equal(await page.locator("#mgTextScope").inputValue(),expectedScope);
  const expected=await page.evaluate(()=>{
    // Instrument the real app function without replacing behavior. A previous
    // terminal status is never sufficient for the next button click.
    if(!window.__posterClickQA){
      const real=mgTranslatePage, qa=window.__posterClickQA={starts:0,done:0,call:null};
      mgTranslatePage=async function(opts){
        const id=++qa.starts;
        qa.call={scope:opts?.scope,src:opts?.src,tgt:opts?.tgt,force:opts?.force};
        try{return await real.apply(this,arguments);}
        finally{qa.done=id;}
      };
    }
    const status=document.querySelector("#mgStatus");
    status.textContent="QA: waiting for this click";
    return window.__posterClickQA.starts+1;
  });
  const snapshot=()=>page.evaluate(async()=>{
    const stored=await mgGet(mgKey());
    const qa=window.__posterClickQA;
    return {status:document.querySelector("#mgStatus")?.textContent||"",busy:manga.busy,started:qa.starts,done:qa.done,call:qa.call,
      calls:window.__densePosterQA?.calls,explicit:window.__densePosterQA?.explicit,policy:stored?.dialoguePolicy,overlays:document.querySelectorAll("#mangaOv .mg-b").length};
  });
  await page.locator("#btnMgGo").click();
  try{
    await page.waitForFunction(expected=>!manga.busy&&window.__posterClickQA.done>=expected,expected,{timeout:25_000});
  }catch(e){console.log("Poster button timeout",label,JSON.stringify(await snapshot()));throw e;}
  const state=await snapshot();
  console.log("Poster button settled",label,JSON.stringify(state));
  assert.equal(state.started,expected,"exactly one new viewer translation request must start");
  assert.equal(state.done,expected,"the same request must finish");
  assert.equal(state.call.scope,expectedScope,"the UI must pass the selected scope to the real handler");
  assert.equal(state.call.force,true);
  assert.match(state.status,/^(?:3\/3|번역 실패:)|확인된 말풍선이 없어/,"new request must report its own terminal status");
  return state;
}
async function checkGenuineSpeechWithArtwork(page){
  const fixture=await readFile(join(root,"tests/fixtures/vertical-bubbles.png"));
  await page.evaluate(async bytes=>{
    const b=await createImageBitmap(new Blob([new Uint8Array(bytes)],{type:"image/png"}));
    const c=document.createElement("canvas");c.width=b.width;c.height=b.height;
    const x=c.getContext("2d");x.drawImage(b,0,0);b.close();
    x.fillStyle="#151728";x.fillRect(40,c.height-108,c.width-80,82);
    x.fillStyle="#e8dfeb";x.font="bold 38px sans-serif";x.fillText("NIGHT STUDIO — ART EDITION",75,c.height-54);
    const file=await new Promise(resolve=>c.toBlob(resolve,"image/png"));
    const node={id:"poster-real-bubble",name:"speech-and-sign.png",kind:"image",file};
    await openReader([node],0,{id:"poster-positive-with-sign",name:"Speech and art",kind:"folder",children:[node]},{fresh:true});
    window.__posterPositive={realMt:mgTranslateBubbles,seen:[]};
    // Real OCR and the real dialogue guard still execute. Stub only MT to
    // isolate the overlay path from the separate repeated-model CI failures.
    mgTranslateBubbles=async rows=>{
      window.__posterPositive.seen=rows.map(b=>b.text);
      return rows.map(b=>({...b,tr:"검사용 대사"}));
    };
    mgOpenSheet();
  },[...fixture]);
  await page.locator('#mgSrc button[data-s="ja"]').click();
  const state=await clickAndReadPosterResult(page,"genuine speech + sign","dialogue");
  assert.match(state.status,/^3\/3/);
  const seen=await page.evaluate(()=>{
    const qa=window.__posterPositive;
    mgTranslateBubbles=qa.realMt;
    closeSheet();
    return {texts:qa.seen,overlays:document.querySelectorAll("#mangaOv .mg-b").length};
  });
  console.log("Synthetic positive actual OCR dialogue",JSON.stringify(seen));
  assert.ok(seen.texts.some(text=>fixtureText(text)==="ここで待って"),"real vertical speech must reach translation");
  assert.ok(!seen.texts.some(text=>/NIGHT|STUDIO|EDITION/i.test(text)),"unanchored sign must not reach translation");
  assert.ok(seen.overlays>0,"genuine speech retains the in-reader overlay");
  console.log("PASS",browserName,"actual button preserves a positive vertical speech bubble alongside artwork");
}
async function checkBubbleGeometry(page) {
  const layouts = await page.evaluate(async()=>{
    const cases=[],coverAlone=reader.coverAlone;
    const check=(name)=>{
      const bubble=document.querySelector("#mangaOv .mg-b");
      const img=bubble.closest(".slot").querySelector("img");
      const box=img.getBoundingClientRect(), actual=bubble.getBoundingClientRect();
      const fitted=Math.min(box.width/img.naturalWidth,box.height/img.naturalHeight);
      const fill=getComputedStyle(img).objectFit==="fill";
      const w=fill?box.width:img.naturalWidth*fitted,h=fill?box.height:img.naturalHeight*fitted;
      const pos=Number.parseFloat(getComputedStyle(img).objectPosition)/100;
      const x=box.left+(box.width-w)*pos,y=box.top+(box.height-h)/2;
      cases.push({name,slot:img.parentElement.className,page:img.dataset.readerPage,dx:Math.abs(actual.left-(x+.15*w)),dy:Math.abs(actual.top-(y+.20*h)),dw:Math.abs(actual.width-.32*w),dh:Math.abs(actual.height-.15*h)});
    };
    reader.spreadMode="single";reader.fit="contain";
    await renderReaderViews();check("letterboxed");
    reader.zoom=1.65;applyZoom();mgPaint();check("zoom");
    reader.fit="cover";await renderReaderViews();check("stretch");
    reader.fit="contain";reader.spreadMode="spread";reader.rtl=true;reader.coverAlone=false;
    await renderReaderViews();check("right-to-left");
    reader.spreadMode="single";reader.rtl=false;reader.coverAlone=coverAlone;
    await renderReaderViews();
    return cases;
  });
  assert.equal(layouts.length,4);
  for(const row of layouts){
    assert.equal(row.page,"0",JSON.stringify(row));
    assert.ok([row.dx,row.dy,row.dw,row.dh].every(n=>n<2),JSON.stringify(row));
  }
  assert.match(layouts.at(-1).slot,/spine-start/);
  console.log("PASS",browserName,"bubble positioning in letterbox, zoom, stretch, RTL spread");
}
try {
  let page = await launch(false);
  assert.match(await page.evaluate(async () => (await (await fetch("manifest.webmanifest")).json()).name), /LUNERA VIEWER/);
  for (const id of packs) {
    console.log("Installing through app download manager", id);
    const status = await page.evaluate(async id => {
      await window.__viewer.dl.download(id);
      return window.__viewer.dl.status(id);
    }, id);
    assert.equal(status.state, "done", id + " " + JSON.stringify(status));
  }
  await page.evaluate(() => mgPut({ key: "regression/saved-page", bubbles: [{ text: "원본 대사" }] }));
  if (dropShellCache) {
    // Keep the browser profile, but remove the entry URLs and key dependencies.
    // The stopped HTTP server forces recovery from the separate persisted copy.
    const removed = await page.evaluate(async () => {
      let count = 0;
      for (const key of await caches.keys()) {
        if (!key.startsWith("lmp-pwa-")) continue;
        const cache = await caches.open(key);
        for (const path of ["./", "./index.html", "./manifest.webmanifest", "./vendor/model-storage.js"]) {
          if (await cache.delete(new URL(path, location.href), { ignoreSearch: true })) count++;
        }
      }
      return count;
    });
    assert.equal(removed, 4, "selected CacheStorage URLs were removed before restart");
  }
  await context.close(); context = null;
  await new Promise(r => server.close(r));
  const start = performance.now();
  page = await launch(true);
  console.log("Offline cold launch (ms)", Math.round(performance.now() - start));
  if (browserName === "chromium") assert.equal(await page.evaluate(() => navigator.onLine), false);
  assert.equal(server.listening, false);
  // WebKit offline emulation also blocks the cached service-worker navigation.
  // With the app server stopped, its external network is denied by the dead proxy.
  let lastOfflineTrace;
  const newTrace = () => lastOfflineTrace;
  if (full || quality || repeat || repeatSame || fixtureOCR) {
    page.on("console", message => {
      const prefix = "[offline-worker] ";
      const value = message.text();
      if (!value.startsWith(prefix)) return;
      lastOfflineTrace = value.slice(prefix.length);
      console.log("Offline worker:", lastOfflineTrace);
    });
    await runOfflineStage("worker trace setup", () => installSafeOfflineTrace(page), 10_000, newTrace);
  }
  if (browserName === "webkit") await runOfflineStage("verify network is blocked", () => lmpAssertProxyBlocks(page), 15_000, newTrace);
  await runOfflineStage("restore saved page", async () => {
    assert.equal(await page.evaluate(async () => (await mgGet("regression/saved-page")).bubbles[0].text), "원본 대사");
  }, 30_000, newTrace);
  for (const id of packs) await runOfflineStage("restore pack " + id, async () => {
    assert.equal(await page.evaluate(async id => (await window.__viewer.dl.status(id)).state, id), "done");
  }, 60_000, newTrace);
  if (shellOnly) {
    const assets = await page.evaluate(async () => {
      const manifest = await (await fetch("manifest.webmanifest")).json();
      const storage = await (await fetch("vendor/model-storage.js")).text();
      return { name: manifest.name, modelStorage: storage.includes("globalThis.luneraModelStorage") };
    });
    assert.match(assets.name, /LUNERA VIEWER/);
    assert.equal(assets.modelStorage, true);
    assert.equal(await page.locator("#lmpStudioActions [data-studio-open]").count(), 4);
    assert.equal(await page.locator("#lmpMediaTools [data-media-kind]").count(), 4);
    assert.equal(await page.locator("#lmpUpdateCheck").count(), 1);
    assert.equal(await page.evaluate(async () => {
      const channel = new MessageChannel();
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error("no release response")), 5000);
        channel.port1.onmessage = event => { clearTimeout(timeout); resolve(event.data?.cache); };
        navigator.serviceWorker.controller.postMessage({type: "lmp-release-info"}, [channel.port2]);
      });
    }), await page.evaluate(() => PWA_CACHE));
    await page.locator('[data-work="all"]').click();
    await page.locator("#lmpFateOpen").click();
    await page.locator('#lmpFateDialog [data-fate="numbers"]').click();
    await page.locator("#lmpFateDraw").click();
    const numbers = (await page.locator("#lmpFateNumbers .fate-ball").allTextContents()).map(Number);
    assert.equal(new Set(numbers).size, 6);
    assert(numbers.every(n => Number.isInteger(n) && n >= 1 && n <= 45));
    await page.locator("#lmpFateClose").click();
    // Intercept the platform share sheet: only the canonical public address should be passed.
    await page.evaluate(() => {
      Object.defineProperty(navigator, "canShare", {configurable:true, value: () => true});
      Object.defineProperty(navigator, "share", {configurable:true, value: async data => { window.__shareCapture = data; }});
    });
    await page.locator("#lmpShareApp").click();
    assert.deepEqual(await page.evaluate(() => window.__shareCapture), {
      title: "LUNERA VIEWER", url: "https://skaudtjd1987-bot.github.io/theclownart-studio/lunera-multiplayer/"
    });
    await openBubbleFixture(page);
    await page.waitForSelector("#mangaOv .mg-b");
    await checkBubbleGeometry(page);
    await checkPosterGuard(page);
    console.log("PASS", browserName, "offline shell, home, update handshake, Fate draw, share");
  } else if (posterPolicy) {
    await page.waitForFunction(()=>!navigator.onLine||!!navigator.serviceWorker.controller);
    await checkPosterGuard(page);
    await checkDensePosterPolicy(page);
    await checkGenuineSpeechWithArtwork(page);
  } else if (fixtureOCR) {
    await checkSequentialFixtureOCR(page,newTrace);
  } else if (repeat || repeatSame) {
    await checkSequentialReader(page,newTrace,repeatSame);
  } else if (quality) {
    const png=await readFile(join(root,"tests/fixtures/vertical-bubbles.png"));
    const rows=await page.evaluate(async png=>{
      try {
        const image=new Blob([new Uint8Array(png)],{type:"image/png"});
        return (await mgAsk({type:"ocr",image,width:900,height:1460,langs:"jpn_vert"})).bubbles;
      } finally { await mgReleaseOCR(); }
    },[...png]);
    const fixture=[
      [0.74,0.10,"これが本ですか"],[0.40,0.08,"ここで待って"],
      [0.73,0.35,"今日は休みです"],[0.40,0.35,"もう一度読んで"],
      [0.74,0.62,"早く家に帰ろう"],[0.40,0.62,"まだ誰もいません"],
    ];
    const matched=fixture.map(([x,y,jp])=>{
      const found=rows.find(b=>Math.abs(b.x+b.w/2-x)<.07 && Math.abs(b.y+b.h/2-y)<.07 &&
        b.text.normalize("NFKC").replace(/[^\p{L}\p{N}]/gu,"")===jp);
      return {jp,found:!!found};
    });
    console.log("Japanese vertical OCR", JSON.stringify(rows.map(b=>[b.text,b.confidence,b.x,b.y,b.w,b.h,b.kind])));
    assert.equal(matched.filter(r=>r.found).length,6,JSON.stringify(matched));
    // Use a Node watchdog: Playwright's page.evaluate has no per-call timeout,
    // and a wedged WebKit renderer cannot be trusted to fire its own timers.
    let phase = "evaluate";
    let qualityWatchdog;
    const onMangaPhase = message => {
      const prefix = "[manga-quality] ";
      const value = message.text();
      if (!value.startsWith(prefix)) return;
      phase = value.slice(prefix.length);
      console.log("Manga semantic phase:", phase);
    };
    page.on("console", onMangaPhase);
    const semantic=await Promise.race([
      page.evaluate(async ({rows,png})=>{
      const mark=step=>console.info("[manga-quality] "+step);
      mark("offline route");
      if(await lmpMangaRoute("ja")!=="pivot")throw Error("iPhone pivot unavailable");
      mark("image decode");
      const source=await createImageBitmap(new Blob([new Uint8Array(png)],{type:"image/png"}));
      mark("dialogue geometry");
      const accepted=mgDialogueFromImage(source,rows).map(b=>b.text);
      source.close();
      const selected=["ここで待って","早く家に帰ろう"].map(jp=>rows.find(b=>b.text===jp));
      mark("offline model load / inference");
      const results=await mgTranslateBubbles(selected,"ja","ko");
      mark("semantic assertions");
      const checks=["もう家へ帰ろう。","一緒にうちに帰ろう","家まで送っていく","家に帰ろうか？"].map(mangaJaVolitional);
      return {translated:results.map(b=>b.tr),checks,accepted};
      },{rows,png:[...png]}),
      new Promise((_, reject) => {
        qualityWatchdog=setTimeout(() => reject(Error(`Manga semantic test timed out (6 min; last phase: ${phase})`)), 360_000);
      }),
    ]).finally(() => {
      clearTimeout(qualityWatchdog);
      page.off("console", onMangaPhase);
    });
    assert.equal(fixture.filter(([, ,jp])=>semantic.accepted.includes(jp)).length,6,JSON.stringify(semantic.accepted));
    const ko=semantic.translated;
    console.log("Offline vertical dialogue: wait here / let's hurry home",ko);
    assert.match(ko[0],/기다/);assert.match(ko[0],/여기|이곳/);
    assert.match(ko[1],/빨리/);assert.match(ko[1],/집에 돌아가자/);
    assert.deepEqual(semantic.checks,["이제 집에 돌아가자","같이 집에 돌아가자","",""]);
  } else {
    const ocr = await runOfflineStage("baseline English OCR", () => page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1000; canvas.height = 300;
      const x = canvas.getContext("2d");
      x.fillStyle = "white"; x.fillRect(0, 0, 1000, 300);
      x.fillStyle = "black"; x.font = "44px sans-serif";
      x.fillText("HELLO WORLD", 60, 100); x.fillText("GOOD MORNING", 60, 205);
      const image = await new Promise(r => canvas.toBlob(r, "image/png"));
      try {
        const result = await mgAsk({ type: "ocr", image, width: 1000, height: 300, langs: "eng" });
        return result.bubbles.map(b => b.text).join(" ");
      } finally { await mgReleaseOCR(); }
    }), 180_000, newTrace);
    assert.match(ocr, /HELLO\s+WORLD/i); assert.match(ocr, /GOOD\s+MORNING/i);
    if (full) {
      await runOfflineStage("baseline Japanese pivot route", async () => {
        assert.equal(await page.evaluate(() => lmpMangaRoute("ja")), "pivot", "iPhone pivot unavailable");
      }, 45_000, newTrace);
      const ko = await runOfflineStage("baseline Japanese-to-Korean pivot", () => page.evaluate(() => {
        return lmpMangaPivot(["こんにちは。ありがとう。", "今日はいい天気です。"], "ja");
      }), 360_000, newTrace);
      assert.equal(ko.length, 2); assert.match(ko[0], /안녕|감사|고마/); assert.match(ko[1], /날씨|날|오늘/);
      console.log("Offline Korean", ko);
    }
    console.log("PASS", browserName, ocr);
  }
} finally {
  await context?.close();
  if (server.listening) await new Promise(r => server.close(r));
  await rm(profile, { recursive: true, force: true });
}

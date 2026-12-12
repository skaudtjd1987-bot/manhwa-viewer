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
const full = !shellOnly && !quality && !process.argv.includes("--ocr-only");
const packs = shellOnly ? [] : quality ? ["ocr-jpn", "mt-ja-en", "mt-en-ko"] : full ? ["ocr-eng", "mt-ja-en", "mt-en-ko"] : ["ocr-eng"];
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
function bounded(promise, ms, label) {
  let timeout;
  return Promise.race([promise,new Promise((_,reject)=>{
    timeout=setTimeout(()=>reject(Error(label)),ms);
  })]).finally(()=>clearTimeout(timeout));
}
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
  page.on("crash",()=>console.error("BROWSER RENDERER CRASHED"));
  page.on("console",msg=>{if(msg.text().startsWith("LMP_TRACE"))console.log(msg.text());});
  const navigation = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
  assert.ok(navigation?.ok(), "entry page returns a usable HTTP response");
  if (offline) {
    const source = navigation.headers()["x-lunera-shell"];
    if (dropShellCache) assert.equal(source, "indexeddb", "entry page came from the independent backup");
    console.log("Cold entry source:", source || "CacheStorage");
  }
  await page.waitForFunction(() => window.__viewer?.dl && !!navigator.serviceWorker.controller, undefined, { timeout: 120000 });
  if(offline)await page.evaluate(()=>{
    const trace=lmpTrace;
    lmpTrace=(stage,detail)=>{console.log("LMP_TRACE "+stage+" "+(detail||""));return trace(stage,detail);};
  });
  return page;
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
  assert.deepEqual(outcome,{legacy:0,after:0,empty:true,kept:3,positive:["ドーン","hello"]});
  console.log("PASS",browserName,"poster signs and cached false bubbles stay hidden; real speech remains");
}
async function matchBubbleEdit(page,revised) {
  await page.waitForFunction(word=>document.querySelector("#mangaOv .mg-b")?.textContent?.includes(word),revised);
  const record=await page.evaluate(()=>mgGet("bubble-fixture::bubble-fixture-0"));
  assert.deepEqual(record.bubbles[1],{x:.52,y:.43,w:.30,h:.15,text:"待ってください",tr:"그대로 남을 대사"});
  assert.equal(await page.evaluate(()=>reader.index),0);
  return record.bubbles[0];
}
async function runBubbleEdit(page,original) {
  await page.locator("#mangaOv .mg-b").first().tap();
  const editor=page.locator(".mg-bubble-editor");
  await editor.getByLabel("인식한 원문").fill(original);
  // Count page-to-engine calls without substituting the actual translation.
  await page.evaluate(()=>{
    window.__bubbleCalls=[];
    const translate=mgTranslateBubbles;
    mgTranslateBubbles=async(bubbles,...rest)=>{
      window.__bubbleCalls.push(bubbles.map(b=>b.text));
      return translate(bubbles,...rest);
    };
  });
  await editor.getByRole("button",{name:"이 말풍선만 다시 번역"}).tap();
  return editor;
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
  if (browserName === "webkit") await lmpAssertProxyBlocks(page);
  assert.equal(await page.evaluate(async () => (await mgGet("regression/saved-page")).bubbles[0].text), "원본 대사");
  for (const id of packs) assert.equal(await page.evaluate(async id => (await window.__viewer.dl.status(id)).state, id), "done");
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
    await openBubbleFixture(page);
    await page.waitForSelector("#mangaOv .mg-b");
    const editor=await runBubbleEdit(page,"X");
    await editor.getByRole("status").filter({hasText:"기존 번역은 그대로예요"}).waitFor();
    await matchBubbleEdit(page,"수정하기 전 대사");
    await editor.getByLabel("인식한 원문").fill("ドーン");
    await editor.getByRole("button",{name:"이 말풍선만 다시 번역"}).tap();
    await editor.waitFor({state:"detached"});
    assert.equal((await matchBubbleEdit(page,"쾅")).text,"ドーン");
    assert.deepEqual(await page.evaluate(()=>window.__bubbleCalls),[["X"],["ドーン"]]);
    await page.locator("#mangaOv .mg-b").first().tap();
    await editor.getByLabel("현재 번역").fill("직접 고친 대사");
    await page.evaluate(()=>renderReaderViews()); // same page; loading a fresh record must not discard an edit
    await editor.getByRole("button",{name:"직접 고친 내용 저장"}).tap();
    await editor.waitFor({state:"detached"});
    await matchBubbleEdit(page,"직접 고친 대사");
    await page.locator("#mangaOv .mg-b").first().tap();
    await editor.getByLabel("현재 번역").fill("덮어쓰면 안 되는 값");
    await page.evaluate(async()=>{
      const saved=await mgGet(mgKey());
      await mgPut({...saved,bubbles:[{...saved.bubbles[0],tr:"다른 쪽에서 저장"},saved.bubbles[1]]});
    });
    await editor.getByRole("button",{name:"직접 고친 내용 저장"}).tap();
    await editor.getByRole("status").filter({hasText:"저장된 번역이 바뀌었어요"}).waitFor();
    await context.close(); context=null;
    page=await launch(true);
    await openBubbleFixture(page);
    await matchBubbleEdit(page,"다른 쪽에서 저장");
    console.log("PASS",browserName,"offline single bubble UI, failed translation preserved, manual edit, concurrent update, cold restore");
    console.log("PASS", browserName, "offline shell, home, update handshake, Fate draw, share");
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
    const semantic=await page.evaluate(async ({rows,png})=>{
      if(await lmpMangaRoute("ja")!=="pivot")throw Error("iPhone pivot unavailable");
      const source=await createImageBitmap(new Blob([new Uint8Array(png)],{type:"image/png"}));
      const accepted=mgDialogueFromImage(source,rows).map(b=>b.text);
      source.close();
      const selected=["ここで待って","早く家に帰ろう"].map(jp=>rows.find(b=>b.text===jp));
      const results=await mgTranslateBubbles(selected,"ja","ko");
      const checks=["もう家へ帰ろう。","一緒にうちに帰ろう","家まで送っていく","家に帰ろうか？"].map(mangaJaVolitional);
      return {translated:results.map(b=>b.tr),checks,accepted};
    },{rows,png:[...png]});
    assert.equal(fixture.filter(([, ,jp])=>semantic.accepted.includes(jp)).length,6,JSON.stringify(semantic.accepted));
    const ko=semantic.translated;
    console.log("Offline vertical dialogue: wait here / let's hurry home",ko);
    assert.match(ko[0],/기다/);assert.match(ko[0],/여기|이곳/);
    assert.match(ko[1],/빨리/);assert.match(ko[1],/집에 돌아가자/);
    assert.deepEqual(semantic.checks,["이제 집에 돌아가자","같이 집에 돌아가자","",""]);
  } else {
    const ocrStarted=performance.now();
    const ocr = await page.evaluate(async () => {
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
    });
    assert.match(ocr, /HELLO\s+WORLD/i); assert.match(ocr, /GOOD\s+MORNING/i);
    const ocrMs=Math.round(performance.now()-ocrStarted);
    if (full) {
      await openBubbleFixture(page);
      await page.waitForSelector("#mangaOv .mg-b");
      const pageStarted=performance.now();
      const ko=await bounded(page.evaluate(async()=>{
        const first=manga.rec.bubbles;
        const result=await mgTranslatePage({src:"ja",tgt:"ko",force:true,bubbles:[
          {...first[0],text:"こんにちは。ありがとう。"},
          {...first[1],text:"今日はいい天気です。"},
        ]});
        return result.bubbles.map(b=>b.tr);
      }),390000,"initial whole-page inference did not return");
      assert.equal(ko.length,2);
      assert.match(ko[0],/안녕|감사|고마/);assert.match(ko[1],/날씨|날|오늘/);
      const pageMs=Math.round(performance.now()-pageStarted);
      const otherBefore=await page.evaluate(async()=>(await mgGet(mgKey())).bubbles[1]);
      const editStarted=performance.now();
      const editor=await runBubbleEdit(page,"ここで待って");
      const reportedFailure=editor.getByRole("status").filter({hasText:"기존 번역은 그대로예요"});
      const result=await bounded(Promise.race([
        editor.waitFor({state:"detached",timeout:390000}).then(()=>"saved"),
        reportedFailure.waitFor({timeout:390000}).then(()=>reportedFailure.textContent()),
      ]),410000,"single-bubble request stalled; see preceding LMP_TRACE");
      assert.equal(result,"saved","the real translation must succeed: "+result);
      const saved=await page.evaluate(async()=>({rec:await mgGet(mgKey()),page:reader.index}));
      const actual=saved.rec.bubbles[0].tr;
      assert.match(actual,/기다/);assert.match(actual,/여기|이곳/);
      assert.equal(saved.rec.bubbles[0].text,"ここで待って");
      assert.deepEqual(saved.rec.bubbles[1],otherBefore);
      assert.equal(saved.page,0);
      assert.deepEqual(await page.evaluate(()=>window.__bubbleCalls),[["ここで待って"]]);
      console.log("Offline edited bubble",actual, JSON.stringify({singleBubbleMs:Math.round(performance.now()-editStarted),ocrMs,twoBubbleTranslationMs:pageMs}));
      console.log("Offline Korean", ko);
    }
    console.log("PASS", browserName, ocr);
  }
} finally {
  if(context)await bounded(context.close(),8000,"browser close stalled").catch(e=>console.error(e.message));
  if (server.listening) await new Promise(r => server.close(r));
  await rm(profile, { recursive: true, force: true });
}

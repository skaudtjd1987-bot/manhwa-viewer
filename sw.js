/* LUNERA MULTIPLAYER service worker: cache-first, versioned, engine precache with progress */
const CACHE_VERSION = "lmp-pwa-v1701-offline2";
const AI_RUNTIME_CACHE="lmp-ml-runtime-v1";
let aiOfflineUntil=0;
self.addEventListener("message",event=>{if(event.data?.type!=="lmp-ai-offline-test")return;aiOfflineUntil=event.data.enabled?Date.now()+20*60*1000:0;event.ports[0]?.postMessage({ok:true,enabled:aiOfflineUntil>0});});
// BGM files live in their own cache that survives app updates (no 19MB re-download per version)
const BGM_CACHE = "lmp-bgm-v1";
// Caption / translation models (transformers.js + ONNX) survive app updates
const ML_CACHE_PREFIXES = ["lmp-ml-", "transformers", "huggingface", "tesseract"];
// Engine files that did not change since the previous version can be copied from the old cache
// (fast update, works even on a weak connection). Files listed here are always re-downloaded.
const ENGINE_CHANGED = new Set(["./vendor/ffmpeg-worker.js"]);

const APP_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./lunera-catalog.json",
  "./fonts/PretendardSub.woff2",
  "./icons/pocket-v7-180.png",
  "./icons/pocket-v7-192.png",
  "./icons/pocket-v7-512.png",
  "./vendor/cap-worker.js",
  "./vendor/ocr-worker.js",
];

const ENGINE_ASSETS = [
  "./vendor/ffmpeg-core.js",
  "./vendor/ffmpeg-core.wasm",
  "./vendor/ffmpeg-worker.js",
  "./vendor/libarchive-factory.js",
  "./vendor/libarchive.wasm",
  "./vendor/libarchive-worker.js",
];

function toAbs(path) {
  return new URL(path, self.location).href;
}

async function broadcast(data) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
  for (const c of clients) {
    if (!c.url.startsWith(self.registration.scope)) continue;
    try { c.postMessage(data); } catch (_) {}
  }
}

async function cacheWithProgress(cache, url, info) {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error("Failed to fetch " + url + " (" + res.status + ")");
  const total = Number(res.headers.get("content-length")) || 0;
  if (!res.body || !total) {
    await cache.put(url, res);
    await broadcast({
      type: "precache-progress",
      url,
      file: info.file,
      index: info.index,
      files: info.files,
      loaded: total,
      total,
      bytesLoaded: info.bytesLoaded + total,
      bytesTotal: info.bytesTotal,
    });
    return total;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastNotify = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    const now = Date.now();
    if (now - lastNotify > 120) {
      lastNotify = now;
      await broadcast({
        type: "precache-progress",
        url,
        file: info.file,
        index: info.index,
        files: info.files,
        loaded,
        total,
        bytesLoaded: info.bytesLoaded + loaded,
        bytesTotal: info.bytesTotal,
      });
    }
  }
  const headers = new Headers(res.headers);
  const out = new Response(new Blob(chunks), { status: res.status, statusText: res.statusText, headers });
  await cache.put(url, out);
  await broadcast({
    type: "precache-progress",
    url,
    file: info.file,
    index: info.index,
    files: info.files,
    loaded,
    total,
    bytesLoaded: info.bytesLoaded + loaded,
    bytesTotal: info.bytesTotal,
  });
  return loaded;
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const appUrls = APP_ASSETS.map(toAbs);
    // bypass the HTTP cache so the new app shell is really the new one
    await cache.addAll(appUrls.map((u) => new Request(u, { cache: "reload" })));

    // reuse unchanged engine files from an older cache
    const reused = new Set();
    try {
      const olds = (await caches.keys()).filter((k) => k.startsWith("lmp-pwa-") && k !== CACHE_VERSION);
      for (const rel of ENGINE_ASSETS) {
        if (ENGINE_CHANGED.has(rel)) continue;
        const url = toAbs(rel);
        for (const k of olds) {
          const hit = await (await caches.open(k)).match(url, { ignoreSearch: true });
          if (hit && hit.ok) { await cache.put(url, hit); reused.add(rel); break; }
        }
      }
    } catch (_) {}
    await broadcast({ type: "precache-start", files: ENGINE_ASSETS.length });

    // Probe sizes (HEAD may be blocked; fall back to 0 and learn as we go)
    let bytesTotal = 0;
    const sizes = [];
    const todo = ENGINE_ASSETS.filter((rel) => !reused.has(rel));
    for (const rel of todo) {
      const url = toAbs(rel);
      let n = 0;
      try {
        const h = await fetch(url, { method: "HEAD", cache: "no-cache" });
        n = Number(h.headers.get("content-length")) || 0;
      } catch (_) {}
      sizes.push(n);
      bytesTotal += n;
    }

    let bytesLoaded = 0;
    for (let i = 0; i < todo.length; i++) {
      const rel = todo[i];
      const url = toAbs(rel);
      const got = await cacheWithProgress(cache, url, {
        file: rel.replace("./", ""),
        index: i + 1,
        files: todo.length,
        bytesLoaded,
        bytesTotal: bytesTotal || 1,
      });
      bytesLoaded += got;
      if (!sizes[i]) bytesTotal = Math.max(bytesTotal, bytesLoaded);
    }

    await broadcast({ type: "precache-complete", cache: CACHE_VERSION, bytesLoaded });
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const keepCache = (k) => k === CACHE_VERSION || k === BGM_CACHE || ML_CACHE_PREFIXES.some((p) => k === p || k.startsWith(p));
    await Promise.all(keys.filter((k) => k.startsWith("lmp-pwa-") && !keepCache(k)).map((k) => caches.delete(k)));
    await self.clients.claim();
    await broadcast({ type: "sw-activated", cache: CACHE_VERSION });
  })());
});


const LMP_MODULE_PREFIX="vendor/ai-module/";
const LMP_MODULE_ENTRIES=["/npm/tesseract.js@5.1.1/+esm","/npm/@huggingface/transformers@3.7.2/+esm"];
function lmpModuleRemote(spec,base){
  if(!/^(?:https:\/\/cdn\.jsdelivr\.net\/npm\/|\/npm\/|\.{1,2}\/)/.test(spec))return null;
  const u=new URL(spec,base);
  return u.origin==="https://cdn.jsdelivr.net"&&u.pathname.startsWith("/npm/")&&!u.hash?u:null;
}
function lmpRewriteModule(source,remote,scope){
  const deps=new Set();
  const body=source.replace(/(\bfrom\s*|\bimport\s*(?:\(\s*)?)(["'])([^"'\n]+)\2/g,(all,head,quote,spec)=>{
    const u=lmpModuleRemote(spec,remote);if(!u)return all;
    deps.add(u.href);
    return head+quote+new URL(LMP_MODULE_PREFIX+u.pathname.slice(1)+u.search,scope).href+quote;
  });
  return {body,deps:[...deps]};
}
async function lmpModuleSource(remote,offline){
  const cache=await caches.open(AI_RUNTIME_CACHE);
  let r=await cache.match(remote,{ignoreVary:true});
  if(!r?.ok){
    if(offline)throw Error("Offline module missing: "+new URL(remote).pathname);
    r=await fetch(remote,{mode:"cors",credentials:"omit"});
    if(!r.ok)throw Error("Module HTTP "+r.status+": "+new URL(remote).pathname);
    await cache.put(remote,r.clone());r=await cache.match(remote,{ignoreVary:true});
    if(!r?.ok)throw Error("Module cache verification failed");
  }
  return lmpRewriteModule(await r.text(),remote,self.registration.scope);
}
async function lmpModuleResponse(url,offline){
  try{
    const scope=new URL(self.registration.scope),path=url.pathname.slice(scope.pathname.length+LMP_MODULE_PREFIX.length);
    const remote=lmpModuleRemote("/"+path+url.search,"https://cdn.jsdelivr.net");
    if(!remote)return new Response("Invalid module",{status:400});
    const {body}=await lmpModuleSource(remote.href,offline);
    return new Response(body,{headers:{"Content-Type":"text/javascript; charset=utf-8"},status:200});
  }catch(e){return new Response(String(e.message||e),{status:503});}
}
async function lmpPrepareRuntimeGraph(offline){
  const seen=new Set(),queue=LMP_MODULE_ENTRIES.map(p=>"https://cdn.jsdelivr.net"+p);
  while(queue.length){
    const remote=queue.shift();if(seen.has(remote))continue;
    if(seen.size>=160)throw Error("Runtime dependency graph exceeds safety limit");
    const {deps}=await lmpModuleSource(remote,offline);seen.add(remote);
    for(const dep of deps)if(!seen.has(dep))queue.push(dep);
  }
  const assets=[
    "tesseract.js@5.1.1/dist/worker.min.js",
    "tesseract.js-core@5.1.1/tesseract-core-lstm.wasm.js",
    "tesseract.js-core@5.1.1/tesseract-core-lstm.wasm",
    "tesseract.js-core@5.1.1/tesseract-core-simd-lstm.wasm.js",
    "tesseract.js-core@5.1.1/tesseract-core-simd-lstm.wasm",
    "@huggingface/transformers@3.7.2/dist/ort-wasm-simd-threaded.mjs",
    "@huggingface/transformers@3.7.2/dist/ort-wasm-simd-threaded.wasm"
  ];
  for(const path of assets){
    const r=await lmpRuntimeResponse("vendor/ai-runtime/"+path,offline);
    if(!r?.ok)throw Error("Runtime asset "+path+": "+(r?.status||"missing"));
    if(r.body)await r.body.cancel().catch(()=>{});
  }
  return {modules:seen.size,assets:assets.length};
}
self.addEventListener("message",event=>{
  if(event.data?.type!=="lmp-ai-runtime-prepare")return;
  event.waitUntil((async()=>{
    try{const info=await lmpPrepareRuntimeGraph(event.data.offline===true||Date.now()<aiOfflineUntil||self.navigator?.onLine===false);event.ports[0]?.postMessage({ok:true,...info});}
    catch(e){event.ports[0]?.postMessage({ok:false,error:String(e.message||e)});}
  })());
});

async function lmpRuntimeResponse(rel,offline){
  const prefix="vendor/ai-runtime/",langPrefix="vendor/ai-lang/";
  if(rel.startsWith(langPrefix)){
    const name=rel.slice(langPrefix.length);
    if(!/^[a-z_]+\.traineddata\.gz$/.test(name))return new Response("invalid language",{status:400});
    const key="https://tessdata.projectnaptha.com/4.0.0/"+name;
    for(const name of ["transformers-cache","lmp-ml-v1",AI_RUNTIME_CACHE]){const saved=await (await caches.open(name)).match(key,{ignoreVary:true});if(saved?.ok&&saved.status===200&&!saved.headers.get("content-range"))return saved;}
    return new Response("Language pack missing: "+name,{status:503});
  }
  if(!rel.startsWith(prefix))return null;
  const path=rel.slice(prefix.length);
  if(!/^(?:@huggingface\/transformers@3\.7\.2\/dist\/ort-wasm-simd-threaded(?:\.jsep)?\.(?:mjs|wasm)|tesseract\.js@5\.1\.1\/dist\/worker\.min\.js|tesseract\.js-core@5\.1\.1\/tesseract-core(?:-simd)?-lstm\.wasm(?:\.js)?)$/.test(path))return new Response("Unknown runtime asset",{status:404});
  const key="https://cdn.jsdelivr.net/npm/"+path,cache=await caches.open(AI_RUNTIME_CACHE);
  let r=await cache.match(key);
  if(!r?.ok){
    if(offline)return new Response("Offline runtime missing: "+path,{status:503});
    r=await fetch(key,{mode:"cors",credentials:"omit"});
    if(!r.ok)return new Response("Runtime HTTP "+r.status,{status:502});
    await cache.put(key,r.clone());
    r=await cache.match(key);
    if(!r?.ok)throw Error("Runtime cache write verification failed");
  }
  const headers=new Headers(r.headers);headers.delete("content-encoding");headers.delete("content-length");headers.set("content-type",path.endsWith(".wasm")?"application/wasm":"text/javascript");
  return new Response(r.body,{headers,status:200});
}

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return;
  // Cache only versioned AI runtime dependencies; never cache arbitrary remote resources.
  if(url.origin!==self.location.origin){
    const runtime=url.hostname==="cdn.jsdelivr.net"&&/^\/npm\/(?:@huggingface\/transformers@|onnxruntime-web@|tesseract\.js@|tesseract\.js-core@|wasm-feature-detect@|@huggingface\/jinja@|onnxruntime-common@|@protobufjs\/|protobufjs@|long@)/.test(url.pathname);
    const language=url.hostname==="tessdata.projectnaptha.com"&&/^\/4\.0\.0\/[a-z_]+\.traineddata\.gz$/.test(url.pathname);
    if(runtime||language)event.respondWith((async()=>{
      if(language){const pack=await caches.open("transformers-cache"),saved=await pack.match(event.request);if(saved&&saved.ok)return saved;}
      const cache=await caches.open(AI_RUNTIME_CACHE),hit=await cache.match(event.request);
      if(hit&&hit.ok)return hit;
      if(Date.now()<aiOfflineUntil)return new Response("Offline runtime cache miss: "+url.pathname,{status:503});
      const response=await fetch(event.request);
      if(response.ok&&response.type!=="opaque"){try{await cache.put(event.request,response.clone());}catch(_){}}
      return response;
    })());
    else if(Date.now()<aiOfflineUntil)event.respondWith((async()=>{const hit=await caches.match(event.request);return hit||new Response("Offline test: network blocked",{status:503});})());
    return;
  }
  if(!url.href.startsWith(self.registration.scope))return;
  const rel=url.pathname.slice(new URL(self.registration.scope).pathname.length);
  if(rel.startsWith(LMP_MODULE_PREFIX)){event.respondWith(lmpModuleResponse(url,Date.now()<aiOfflineUntil||self.navigator?.onLine===false));return;}
  if(rel.startsWith("vendor/ai-runtime/")||rel.startsWith("vendor/ai-lang/")){event.respondWith(lmpRuntimeResponse(rel,Date.now()<aiOfflineUntil||self.navigator?.onLine===false));return;}
  // Bare UUID paths are not app assets (WebKit/Playwright file routes). Let the browser handle them.
  if (/^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i.test(url.pathname)) return;

  if (/\/bgm\/[^/]+\.(mp3|jpg)$/i.test(url.pathname)) { event.respondWith(bgmResponse(event)); return; }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const cached = await cache.match(event.request, { ignoreSearch: true });
    if (cached) return cached;

    // Navigation fallback to the app shell
    if (event.request.mode === "navigate") {
      const shell = await cache.match(toAbs("./index.html")) || await cache.match(toAbs("./"));
      if (shell) return shell;
    }

    if(Date.now()<aiOfflineUntil)return new Response("Offline test: local asset not cached",{status:503});
    try {
      const res = await fetch(event.request);
      if (res && res.ok && url.origin === self.location.origin) {
        try { await cache.put(event.request, res.clone()); } catch (_) {}
      }
      return res;
    } catch (err) {
      if (event.request.mode === "navigate") {
        const shell = await cache.match(toAbs("./index.html")) || await cache.match(toAbs("./"));
        if (shell) return shell;
      }
      throw err;
    }
  })());
});

/* v16: built-in BGM — cache-first with Range support (audio elements ask for byte ranges), cached on first play */
function parseBgmRange(range, size) {
  if (!Number.isSafeInteger(size) || size <= 0) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(String(range).trim());
  if (!m || (!m[1] && !m[2])) return null;
  const a = m[1] ? Number(m[1]) : null, b = m[2] ? Number(m[2]) : null;
  if ((a !== null && !Number.isSafeInteger(a)) || (b !== null && !Number.isSafeInteger(b))) return null;
  if (a === null) return b > 0 ? {start: Math.max(0, size - b), end: size - 1} : null;
  if (a >= size || (b !== null && b < a)) return null;
  return {start: a, end: b === null ? size - 1 : Math.min(b, size - 1)};
}
async function sliceRange(req, res) {
  const range = req.headers.get("range");
  if (!range) return res;
  const blob = await res.blob();
  const size = blob.size;
  const bounds = parseBgmRange(range, size);
  if (!bounds) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" } });
  const {start,end} = bounds;
  return new Response(blob.slice(start, end + 1), { status: 206, statusText: "Partial Content", headers: {
    "Content-Type": res.headers.get("content-type") || "audio/mpeg",
    "Content-Range": `bytes ${start}-${end}/${size}`,
    "Content-Length": String(end - start + 1),
    "Accept-Ranges": "bytes",
  } });
}
function usableBgmResponse(res) {
  if (!res || res.status !== 200 || res.headers.get("content-range")) return false;
  const type = (res.headers.get("content-type") || "").toLowerCase();
  return !type.includes("text/html") && !type.includes("application/json") && res.headers.get("content-length") !== "0";
}
async function bgmResponse(event) {
  const req = event.request;
  const key = new URL(req.url); key.search = "";
  const cache = await caches.open(BGM_CACHE);
  const hit = await cache.match(key.href);
  if (usableBgmResponse(hit)) return sliceRange(req,hit);
  // not cached yet: stream from the network now, and store the whole file in the background
  event.waitUntil((async () => {
    try { const full = await fetch(key.href); if (usableBgmResponse(full)) await cache.put(key.href, full); } catch (_) {}
  })());
  try { return await fetch(req); }
  catch (e) { return new Response("", { status: 504, statusText: "offline" }); }
}

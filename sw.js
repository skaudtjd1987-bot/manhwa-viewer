/* LUNERA MULTIPLAYER service worker: cache-first, versioned, engine precache with progress */
importScripts("./vendor/model-storage.js");
const CACHE_VERSION = "lmp-pwa-v1832-engine-cache-guard";
self.addEventListener("message", event => {
  if (event.data?.type === "lmp-release-info") event.ports[0]?.postMessage({cache:CACHE_VERSION});
  if (event.data?.type === "lmp-apply-release") event.waitUntil(self.skipWaiting());
});
const AI_RUNTIME_CACHE="lmp-ml-runtime-v1";
// Transformers 3.7.2 imports an unversioned jsDelivr alias. Use the exact
// onnxruntime-common version required by its pinned onnxruntime-web build.
const ORT_COMMON_ALIAS="onnxruntime-common/+esm";
const ORT_COMMON_PIN="onnxruntime-common@1.22.0-dev.20250409-89f8206ba4/+esm";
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
  "./pdf-vendor/LICENSE.txt",
  "./pdf-vendor/THIRD-PARTY-NOTICES.txt",
  "./pdf-vendor/cmaps.json",
  "./pdf-vendor/decoders.json",
  "./pdf-vendor/fonts.json",
  "./pdf-vendor/pdf.min.mjs",
  "./pdf-vendor/pdf.worker.min.mjs",
  "./pdf-vendor/wasm/jbig2_nowasm_fallback.js",
  "./pdf-vendor/wasm/openjpeg_nowasm_fallback.js",
  "./pdf-vendor/wasm/qcms_bg.wasm",
  "./assets/fate/00.webp",
  "./assets/fate/01.webp",
  "./assets/fate/02.webp",
  "./assets/fate/03.webp",
  "./assets/fate/04.webp",
  "./assets/fate/05.webp",
  "./assets/fate/06.webp",
  "./assets/fate/07.webp",
  "./assets/fate/08.webp",
  "./assets/fate/09.webp",
  "./assets/fate/10.webp",
  "./assets/fate/11.webp",
  "./assets/fate/12.webp",
  "./assets/fate/13.webp",
  "./assets/fate/14.webp",
  "./assets/fate/15.webp",
  "./assets/fate/16.webp",
  "./assets/fate/17.webp",
  "./assets/fate/18.webp",
  "./assets/fate/19.webp",
  "./assets/fate/20.webp",
  "./assets/fate/21.webp",
  "./assets/fate/manifest.json",
  "./index.html",
  "./css/design-system.css",
  "./manifest.webmanifest",
  "./lunera-catalog.json",
  "./fonts/PretendardSub.woff2",
  "./icons/pocket-portal-v8-180.png",
  "./icons/pocket-portal-v8-192.png",
  "./icons/pocket-portal-v8-512.png",
  "./vendor/cap-worker.js",
  "./vendor/model-storage.js",
  "./vendor/ocr-worker.js",
  "./vendor/tesseract-5.1.1/tesseract.esm.min.js",
];

const ENGINE_ASSETS = [
  "./vendor/tesseract-5.1.1/worker.min.js",
  "./vendor/tesseract-5.1.1/tesseract-core-lstm.wasm.js",
  "./vendor/tesseract-5.1.1/tesseract-core-simd-lstm.wasm.js",
  "./vendor/ffmpeg-core.js",
  "./vendor/ffmpeg-core.wasm",
  "./vendor/ffmpeg-worker.js",
  "./vendor/libarchive-factory.js",
  "./vendor/libarchive.wasm",
  "./vendor/libarchive-worker.js",
];

function toAbs(path) {
  return new URL(path, self.registration.scope).href;
}

// Persist one validated copy of the entry page independently of CacheStorage.
const SHELL_DB = "lmp-offline-shell-v1";
const shellPrefix = self.registration.scope + "|";
const shellBuild = shellPrefix + CACHE_VERSION + "|";
const shellKey = url => shellBuild + url;
const shellUrls = new Set([...APP_ASSETS, ...ENGINE_ASSETS.filter(path => path.startsWith("./vendor/tesseract-"))].map(toAbs));
const shellIndex = toAbs("./index.html");

async function shellStore(mode, run) {
  const db = await new Promise((resolve, reject) => {
    const open = indexedDB.open(SHELL_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("pages");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("pages", mode);
      const request = run(tx.objectStore("pages"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
      tx.onerror = () => reject(tx.error);
    });
  } finally { db.close(); }
}

async function saveShellAsset(cache, url) {
  // Fetch once. Some WebKit CacheStorage responses have metadata but an
  // unreadable body even immediately after a successful addAll().
  const response = await fetch(url, {cache: "reload"});
  if (!response.ok || response.status !== 200 || response.headers.has("content-range")) throw Error("Invalid offline asset: " + url);
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength) throw Error("Empty offline asset: " + url);
  const headers = new Headers(response.headers);
  for (const key of ["content-length", "content-encoding", "transfer-encoding"]) headers.delete(key);
  if (/^text\/html\b/i.test(headers.get("Content-Type") || "") !== (url === shellIndex)) throw Error("Unexpected asset type: " + url);
  const stored = {bytes, headers: [...headers]};
  await shellStore("readwrite", store => store.put(stored, shellKey(url)))
    .catch(error => console.warn("Offline asset backup unavailable", url, error));
  const keep = async key => cache.put(key, new Response(bytes, {status: 200, headers}));
  await keep(url);
  if (url === shellIndex) await keep(toAbs("./"));
}

async function readShellBackup(url, navigation) {
  try {
    const saved = await shellStore("readonly", store => store.get(shellKey(url)));
    if (!saved?.bytes?.byteLength) return null;
    const headers = new Headers(saved.headers);
    if (navigation) headers.set("X-Lunera-Shell", "indexeddb");
    return new Response(saved.bytes, { status: 200, headers });
  } catch (_) { return null; }
}

async function trimShellBackups() {
  const keys = await shellStore("readonly", store => store.getAllKeys());
  await Promise.all(keys.filter(key => typeof key === "string" && key.startsWith(shellPrefix) && !key.startsWith(shellBuild))
    .map(key => shellStore("readwrite", store => store.delete(key))));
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
  if (res.status !== 200 || !res.body || res.headers.has("content-range") || /text\/html/i.test(res.headers.get("content-type") || "")) throw new Error("Failed to fetch " + url + " (" + res.status + ")");
  const encoding = res.headers.get("content-encoding");
  const encoded = !!encoding && encoding.toLowerCase() !== "identity";
  const total = encoded ? 0 : (Number(res.headers.get("content-length")) || 0);
  let loaded = 0, lastNotify = 0;
  const notify = async () => {
    try { await broadcast({type:"precache-progress",url,file:info.file,index:info.index,files:info.files,loaded,total,bytesLoaded:info.bytesLoaded+loaded,bytesTotal:info.bytesTotal}); } catch (_) {}
  };
  if (!res.body || typeof TransformStream !== "function") {
    await cache.put(url, res);
    loaded = total;
  } else {
    const headers = new Headers(res.headers);
    if (encoded) { headers.delete("content-encoding"); headers.delete("content-length"); }
    const meter = new TransformStream({
      async transform(chunk, controller) {
        loaded += chunk.byteLength;
        controller.enqueue(chunk);
        const now = Date.now();
        if (now - lastNotify >= 250) { lastNotify = now; await notify(); }
      },
      flush() {
        if (total && loaded !== total) throw new Error("Incomplete engine download: " + url);
      }
    });
    const out = new Response(res.body.pipeThrough(meter), {status:res.status,statusText:res.statusText,headers});
    await cache.put(url, out);
  }
  await notify();
  return loaded;
}

// Exact byte sizes from the vendored Git blobs in this build. CI verifies
// these values against the actual files; unknown assets simply download fresh.
const ENGINE_REUSE_BYTES = new Map(Object.entries({
  "vendor/ffmpeg-core.js": 112059,
  "vendor/ffmpeg-core.wasm": 32232419,
  "vendor/libarchive-factory.js": 133680,
  "vendor/libarchive-worker.js": 5084,
  "vendor/libarchive.wasm": 1002547
}).map(([path,size]) => [toAbs("./"+path),size]));

// A cache entry can retain HTTP metadata after its body was evicted or
// corrupted (notably in WebKit). Only reuse a readable, full engine asset.
async function reuseEngineAsset(cache, url, hit) {
  if (!hit || hit.status !== 200 || hit.headers.has("content-range")) return false;
  const type = (hit.headers.get("content-type") || "").toLowerCase();
  if (type.includes("text/html") || type.includes("application/json")) return false;
  try {
    // Blob-backed storage avoids duplicating a large WASM as an ArrayBuffer.
    const blob = await hit.blob();
    if (!blob.size || blob.size !== ENGINE_REUSE_BYTES.get(url)) return false;
    const declared = hit.headers.get("content-length");
    const encoding = hit.headers.get("content-encoding");
    if (declared !== null && (!encoding || encoding.toLowerCase() === "identity")
        && (!/^\d+$/.test(declared) || Number(declared) !== blob.size)) return false;
    if (url.endsWith(".wasm")) {
      const magic = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
      if (magic.length !== 8 || ![0,97,115,109,1,0,0,0].every((byte, i) => magic[i] === byte)) return false;
    } else {
      const start = (await blob.slice(0, 512).text()).trimStart();
      if (/^<(?:!doctype\b|html\b|head\b|body\b)/i.test(start)) return false;
    }
    const headers = new Headers(hit.headers);
    for (const key of ["content-length", "content-encoding", "transfer-encoding"]) headers.delete(key);
    await cache.put(url, new Response(blob, {status: 200, headers}));
    return true;
  } catch (_) {
    return false;
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // Limit decoded assets held at once and bypass the HTTP cache for every build.
    const appUrls = [...shellUrls];
    for (let i = 0; i < appUrls.length; i += 3) {
      await Promise.all(appUrls.slice(i, i + 3).map(url => saveShellAsset(cache, url)));
    }

    // reuse unchanged engine files from an older cache
    const reused = new Set();
    try {
      const olds = (await caches.keys()).filter((k) => k.startsWith("lmp-pwa-") && k !== CACHE_VERSION);
      for (const rel of ENGINE_ASSETS) {
        if (ENGINE_CHANGED.has(rel) || shellUrls.has(toAbs(rel))) continue;
        const url = toAbs(rel);
        for (const k of olds) {
          try {
            const hit = await (await caches.open(k)).match(url, { ignoreSearch: true });
            if (await reuseEngineAsset(cache, url, hit)) { reused.add(rel); break; }
          } catch (_) { /* Try another old cache, then download fresh. */ }
        }
      }
    } catch (_) {}
    await broadcast({ type: "precache-start", files: ENGINE_ASSETS.length });

    const todo = ENGINE_ASSETS.filter((rel) => !reused.has(rel) && !shellUrls.has(toAbs(rel)));
    // Each streamed GET reports its length. Avoid a second network round trip per file.
    let bytesLoaded = 0;
    for (let i = 0; i < todo.length; i++) {
      const rel = todo[i];
      const url = toAbs(rel);
      const got = await cacheWithProgress(cache, url, {
        file: rel.replace("./", ""),
        index: i + 1,
        files: todo.length,
        bytesLoaded,
        bytesTotal: 0,
      });
      bytesLoaded += got;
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
    await trimShellBackups().catch(() => {});
    await self.clients.claim();
    await broadcast({ type: "sw-activated", cache: CACHE_VERSION });
  })());
});

async function lmpOcrDiskRead(url){
  let db;try{
    db=await new Promise((resolve,reject)=>{const req=indexedDB.open("lmp-ocr-language-v1",1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains("packs"))req.result.createObjectStore("packs");};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
    const data=await new Promise((resolve,reject)=>{const q=db.transaction("packs","readonly").objectStore("packs").get(url);q.onsuccess=()=>resolve(q.result);q.onerror=()=>reject(q.error);});
    if(!data?.bytes?.byteLength)return null;
    return new Response(data.bytes,{headers:{"Content-Type":data.type||"application/octet-stream","Content-Length":String(data.bytes.byteLength)}});
  }catch(_){return null;}finally{db?.close();}
}
async function lmpRuntimeResponse(rel,offline){
  const prefix="vendor/ai-runtime/",langPrefix="vendor/ai-lang/";
  if(rel.startsWith(langPrefix)){
    const name=rel.slice(langPrefix.length);
    if(!/^[a-z_]+\.traineddata\.gz$/.test(name))return new Response("invalid language",{status:400});
    const key="https://tessdata.projectnaptha.com/4.0.0/"+name;
    const disk=await lmpOcrDiskRead(key);if(disk)return disk;
    const saved=await (await caches.open("transformers-cache")).match(key);
    if(saved?.ok)return saved;
    return new Response("Language pack missing: "+name,{status:503});
  }
  if(!rel.startsWith(prefix))return null;
  const requested=rel.slice(prefix.length);
  const path=requested===ORT_COMMON_ALIAS?ORT_COMMON_PIN:requested;
  const pinnedModule=/^(?:@huggingface\/(?:transformers|jinja)@|onnxruntime-web@|onnxruntime-common@|wasm-feature-detect@|@protobufjs\/[^/]+@|protobufjs@|long@)[0-9][^?#]*\/(?:\+esm|[^/]+\.(?:mjs|js|wasm))$/.test(path)&&!path.split("/").some(p=>p==="."||p==="..");
  if(!pinnedModule&&!/^(?:@huggingface\/transformers@3\.7\.2\/dist\/ort-wasm-simd-threaded(?:\.jsep)?\.(?:mjs|wasm)|tesseract\.js@5\.1\.1\/dist\/worker\.min\.js|tesseract\.js-core@5\.1\.1\/tesseract-core(?:-simd)?-lstm\.wasm(?:\.js)?)$/.test(path))return new Response("Unknown runtime asset",{status:404});
  const key="https://cdn.jsdelivr.net/npm/"+path,stored=luneraModelStorage.runtime;
  const type=path.endsWith(".wasm")?"application/wasm":"text/javascript";
  let blob=await stored.get(key).catch(()=>null);
  if(!blob?.size){
    // Legacy runtime downloads remain usable if present. Fresh responses
    // go straight to IndexedDB: WebKit can lose CacheStorage writes made
    // inside a service-worker fetch event even after put() has resolved.
    const old=await (await caches.open(AI_RUNTIME_CACHE)).match(key,{ignoreVary:true}).catch(()=>null);
    if(old?.ok)blob=await old.blob();
    if(!blob?.size){
      if(offline)return new Response("Offline runtime missing: "+path,{status:503});
      const fetched=await fetch(key,{mode:"cors",credentials:"omit"});
      if(!fetched.ok)return new Response("Runtime HTTP "+fetched.status,{status:502});
      blob=await fetched.blob();
      if(!blob.size||blob.type.includes("text/html"))return new Response("Invalid runtime asset: "+path,{status:502});
    }
    await stored.put(key,blob);
    const verified=await stored.get(key);
    if(!verified?.size||verified.size!==blob.size)throw Error("Runtime storage verification failed: "+path);
    blob=verified;
  }
  const headers=new Headers({"Content-Type":type});
  if(pinnedModule&&!path.endsWith(".wasm")){
    const localPrefix=new URL("vendor/ai-runtime/",self.registration.scope).pathname;
    // jsDelivr ESM uses root-relative /npm/ imports. Keep the entire graph on our origin.
    const source=(await blob.text()).replace(/(["'])(?:https:\/\/cdn\.jsdelivr\.net)?\/npm\//g,(_,quote)=>quote+localPrefix)
      .replaceAll(localPrefix+ORT_COMMON_ALIAS,localPrefix+ORT_COMMON_PIN);
    return new Response(source,{headers,status:200});
  }
  return new Response(blob,{headers,status:200});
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
  if(rel.startsWith("vendor/ai-runtime/")||rel.startsWith("vendor/ai-lang/")){event.respondWith(lmpRuntimeResponse(rel,Date.now()<aiOfflineUntil));return;}
  // Bare UUID paths are not app assets (WebKit/Playwright file routes). Let the browser handle them.
  if (/^\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/?$/i.test(url.pathname)) return;

  if (/\/bgm\/[^/]+\.(mp3|jpg)$/i.test(url.pathname)) { event.respondWith(bgmResponse(event)); return; }

  event.respondWith((async () => {
    const navigation = event.request.mode === "navigate";
    const cache = await caches.open(CACHE_VERSION).catch(() => null);
    const cached = await cache?.match(event.request, { ignoreSearch: true }).catch(() => null);
    const cleanUrl = new URL(url.pathname, url.origin).href;
    const durableAsset = !navigation && shellUrls.has(cleanUrl);
    if (!navigation && !durableAsset && cached) return cached;

    if (navigation || durableAsset) {
      const shell = cached || (navigation && (await cache?.match(shellIndex).catch(() => null)
        || await cache?.match(toAbs("./")).catch(() => null)));
      if (shell) {
        // Read the cached navigation body here so a broken on-disk entry
        // can still use the independent backup instead of failing mid-load.
        try {
          const bytes = await shell.arrayBuffer();
          if (bytes.byteLength) {
            const headers = new Headers(shell.headers);
            for (const key of ["content-length", "content-encoding", "transfer-encoding"]) headers.delete(key);
            return new Response(bytes, {status: shell.status, statusText: shell.statusText, headers});
          }
        } catch (_) {}
      }
      const backup = await readShellBackup(navigation ? shellIndex : cleanUrl, navigation);
      if (backup) return backup;
    }

    if(Date.now()<aiOfflineUntil)return new Response("Offline test: local asset not cached",{status:503});
    const res = await fetch(event.request);
    if (res.ok && url.origin === self.location.origin) {
      try { await cache?.put(event.request, res.clone()); } catch (_) {}
    }
    return res;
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
  if (Date.now() < aiOfflineUntil) return new Response("Offline test: music not cached", { status: 503 });
  // not cached yet: stream from the network now, and store the whole file in the background
  event.waitUntil((async () => {
    try { const full = await fetch(key.href); if (usableBgmResponse(full)) await cache.put(key.href, full); } catch (_) {}
  })());
  try { return await fetch(req); }
  catch (e) { return new Response("", { status: 504, statusText: "offline" }); }
}

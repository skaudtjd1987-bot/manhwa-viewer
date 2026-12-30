const vm = require('node:vm'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const candidate = fs.readFileSync(path.resolve(__dirname, '../sw.js'), 'utf8');
const i = /CACHE_VERSION = "lmx-pwa-/.test(candidate) ? 1 : 0;
const sizes = {
  "vendor/ffmpeg-core.js": 112059,
  "vendor/ffmpeg-core.wasm": 32232419,
  "vendor/libarchive-factory.js": 133680,
  "vendor/libarchive-worker.js": 5084,
  "vendor/libarchive.wasm": 1002547
};
for (const [file,size] of Object.entries(sizes))
  assert.equal(fs.statSync(path.resolve(__dirname,'..',file)).size,size,file+" pinned Git blob size");
const validBytes = file => {
  if (file.endsWith('.wasm')) {
    const bytes = new Uint8Array(sizes[file]); bytes.set([0,97,115,109,1,0,0,0]); return bytes;
  }
  return new TextEncoder().encode("const foo = 1;".padEnd(sizes[file]||20,' '));
};
const mk = (body,headers={},status=200) => new Response(body,{headers,status});
const healthy = file => mk(validBytes(file),{'content-type':file.endsWith('.wasm')?'application/wasm':'text/javascript','content-length':String(validBytes(file).length)});
const wasm='vendor/libarchive.wasm', js='vendor/ffmpeg-core.js', factory='vendor/libarchive-factory.js';
const targets = [
 ["healthy WASM", wasm, healthy, true],
 ["healthy JS", js, healthy, true],
 ["empty response", wasm, ()=>mk(new Uint8Array(0),{'content-type':'application/wasm'}), false],
 ["wrong WASM magic (full size)", wasm, file=>mk(new Uint8Array(sizes[file]),{'content-type':'application/wasm'}), false],
 ["HTML MIME", factory, file=>mk("<html>oops</html>".padEnd(sizes[file],' '),{'content-type':'text/html'}), false],
 ["HTML mislabeled JS (full size)", factory, file=>mk("  <!DOCTYPE html><html>Error</html>".padEnd(sizes[file],' '),{'content-type':'application/javascript'}), false],
 ["truncated JS", js, file=>mk("const foo=1;",{'content-type':'text/javascript','content-length':String(sizes[file])}), false],
 ["compressed healthy", js, file=>mk(validBytes(file),{'content-type':'application/javascript','content-length':'9999','content-encoding':'gzip'}), true],
 ["partial response", wasm, file=>mk(validBytes(file),{'content-type':'application/wasm','content-range':'bytes 0-11/20'},206), false],
 ["unreadable cache payload", wasm, ()=>({ok:true,status:200,headers:new Headers({'content-type':'application/wasm'}),blob:async()=>{throw Error('lost body')}}), false],
 ["malformed declared length", js, file=>mk(validBytes(file),{'content-type':'text/javascript','content-length':'abc'}), false],
 ["JSON", js, file=>mk('{"error":"not found"}'.padEnd(sizes[file],' '),{'content-type':'application/json'}),false],
 ["headerless valid-magic truncated WASM", wasm, ()=>mk(Uint8Array.from([0,97,115,109,1,0,0,0]),{'content-type':'application/wasm'}),false],
 ["headerless truncated JS", js, ()=>mk('const foo=1;',{'content-type':'application/javascript'}),false],
 ["headerless healthy WASM", wasm, file=>mk(validBytes(file),{'content-type':'application/wasm'}),true],
];
async function run(src,index,caseSpec,second=false){
  const prefix=index?'lmx-pwa-':'lmp-pwa-',old1=prefix+'old1',old2=prefix+'old2',scope='https://test.example/player/';
  const listeners={},put=new Map(),fresh=[],log=[];
  const [label,file,make,want]=caseSpec;
  const url=scope+file,oldCache=(which)=>({match:async key=>String(key)===url?(which===1?make(file):healthy(file)):null});
  const newCache={put:async(key,response)=>{put.set(String(key),response);}};
  const ctx=vm.createContext({Response,Headers,Request,Blob,URL,Uint8Array,TransformStream,console,importScripts(){},
    self:{registration:{scope},location:{origin:'https://test.example'},addEventListener(type,cb){listeners[type]=cb},clients:{matchAll:async()=>[]},skipWaiting:async()=>log.push('skipped')},
    caches:{keys:async()=>second?[old1,old2]:[old1],open:async(k)=>k===old1?oldCache(1):k===old2?oldCache(2):newCache},
    fetch:async()=>{throw Error("unexpected fetch")},fresh,put});
  vm.runInContext(src,ctx);
  vm.runInContext('saveShellAsset=async()=>{}; cacheWithProgress=async(cache,url)=>{fresh.push(url);return 1};',ctx);
  let installed; listeners.install({waitUntil(p){installed=p}}); await installed;
  assert.equal(log.at(-1),'skipped');
  const actual=put.has(url),fetched=fresh.includes(url),expected=second||want;
  assert.notEqual(actual,fetched,"one source only: "+label);
  if (actual && expected) {
    const saved=put.get(url);
    assert.equal(saved.status,200,label);
    assert.equal(saved.headers.has("content-range"),false,label);
    assert.equal(saved.headers.has("content-encoding"),false,label);
    assert.deepEqual(new Uint8Array(await saved.arrayBuffer()),validBytes(file),label+" payload");
  }
  return {label,actual,expected,fetched};
}
(async()=>{
 for (const t of targets) {
   const result=await run(candidate,i,t);
   assert.equal(result.actual,result.expected,result.label);
 }
 const fallback=await run(candidate,i,targets[4],true);assert.equal(fallback.actual,true);assert.equal(fallback.fetched,false);
 const changed=await run(candidate,i,["worker must redownload","vendor/ffmpeg-worker.js",healthy,false]);assert.equal(changed.fetched,true);
 console.log(JSON.stringify({app:i?'iPad':'iPhone',candidatePassed:targets.length,alternateCacheFallback:'PASS',changedWorkerForcedDownload:'PASS',pinnedFileSizes:'PASS'}));
})().catch(e=>{console.error(e);process.exit(1)});

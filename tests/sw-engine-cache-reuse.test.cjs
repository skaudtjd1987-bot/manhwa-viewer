const vm=require('node:vm'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const candidate=fs.readFileSync(path.resolve(__dirname,'../sw.js'),'utf8');
const i=/CACHE_VERSION = "lmx-pwa-/.test(candidate)?1:0;
const wasm=Uint8Array.from([0,97,115,109,1,0,0,0,1,2,3,4]);
const script="const foo = 1;";
const mk=(body,headers={},status=200)=>new Response(body,{headers,status});
const validWasm=()=>mk(wasm,{'content-type':'application/wasm','content-length':String(wasm.length)});
const validJS=()=>mk(script,{'content-type':'text/javascript','content-length':String(script.length)});
const targets=[
 ["healthy WASM", "vendor/ffmpeg-core.wasm", validWasm, true],
 ["healthy JS", "vendor/ffmpeg-core.js", validJS, true],
 ["empty response", "vendor/ffmpeg-core.wasm", ()=>mk(new Uint8Array(0),{'content-type':'application/wasm'}), false],
 ["wrong WASM magic", "vendor/ffmpeg-core.wasm", ()=>mk(new Uint8Array([1,2,3,4,5,6,7,8]),{'content-type':'application/wasm'}), false],
 ["HTML MIME", "vendor/libarchive-factory.js", ()=>mk("<html>oops</html>",{'content-type':'text/html'}), false],
 ["HTML mislabeled JS", "vendor/libarchive-factory.js", ()=>mk("  <!DOCTYPE html><html>Error</html>",{'content-type':'application/javascript'}), false],
 ["truncated JS", "vendor/ffmpeg-core.js", ()=>mk(script,{'content-type':'text/javascript','content-length':'100'}), false],
 ["compressed healthy", "vendor/ffmpeg-core.js", ()=>mk(script,{'content-type':'application/javascript','content-length':'9999','content-encoding':'gzip'}), true],
 ["partial response", "vendor/ffmpeg-core.wasm", ()=>mk(wasm,{'content-type':'application/wasm','content-range':'bytes 0-11/20'},206), false],
 ["unreadable cache payload", "vendor/ffmpeg-core.wasm", ()=>({ok:true,status:200,headers:new Headers({'content-type':'application/wasm'}),blob:async()=>{throw Error('lost body')}}), false],
 ["malformed declared length", "vendor/ffmpeg-core.js", ()=>mk(script,{'content-type':'text/javascript','content-length':'abc'}), false],
 ["unversioned wrong JS response", "vendor/ffmpeg-core.js", ()=>mk('{"error":"not found"}',{'content-type':'application/json'}),false],
];
async function run(src,index,caseSpec,second=false){
  const prefix=index?'lmx-pwa-':'lmp-pwa-',old1=prefix+'old1',old2=prefix+'old2',scope='https://test.example/player/';
  const listeners={},put=new Map(),fresh=[],log=[];
  const [label,path,make,want]=caseSpec;
  const url=scope+path,oldCache=(which)=>({match:async key=>String(key)===url?(which===1?make():path.endsWith('.wasm')?validWasm():validJS()):null});
  const newCache={put:async(key,response)=>{put.set(String(key),response);}};
  const ctx=vm.createContext({Response,Headers,Request,Blob,URL,Uint8Array,TransformStream,console,importScripts(){},
    self:{registration:{scope},location:{origin:'https://test.example'},addEventListener(type,cb){listeners[type]=cb},clients:{matchAll:async()=>[]},skipWaiting:async()=>log.push('skipped')},
    caches:{keys:async()=>second?[old1,old2]:[old1],open:async(k)=>k===old1?oldCache(1):k===old2?oldCache(2):newCache},
    fetch:async()=>{throw Error("unexpected fetch")},fresh,put});
  vm.runInContext(src,ctx);
  vm.runInContext('saveShellAsset=async()=>{}; cacheWithProgress=async(cache,url)=>{fresh.push(url);return 1};',ctx);
  let installed;listeners.install({waitUntil(p){installed=p}});await installed;
  assert.equal(log.at(-1),'skipped');
  const actual=put.has(url);
  const fetched=fresh.includes(url);
  assert.notEqual(actual,fetched,"one source only: "+label);
  const expected=second||want;
  if (actual && expected) {
    const saved=put.get(url);
    assert.equal(saved.status,200,label);
    assert.equal(saved.headers.has("content-range"),false,label);
    assert.equal(saved.headers.has("content-encoding"),false,label);
    const wantBytes=path.endsWith(".wasm") ? wasm : new TextEncoder().encode(script);
    assert.deepEqual(new Uint8Array(await saved.arrayBuffer()),wantBytes,label+" payload");
  }
  return {label,actual,expected,fetched};
}
(async()=>{
 let passed=0;
   for (const t of targets){
     const improved=await run(candidate,i,t);
     assert.equal(improved.actual,improved.expected,improved.label);
     passed++;
   }
   const fallback=await run(candidate,i,targets[4],true);assert.equal(fallback.actual,true);assert.equal(fallback.fetched,false);
   const changed=await run(candidate,i,["worker must redownload","vendor/ffmpeg-worker.js",validJS,false]);assert.equal(changed.fetched,true);
   console.log(JSON.stringify({app:i?'iPad':'iPhone',candidatePassed:passed,alternateCacheFallback:'PASS',changedWorkerForcedDownload:'PASS',syntax:'PASS'}));
})().catch(e=>{console.error(e);process.exit(1)});

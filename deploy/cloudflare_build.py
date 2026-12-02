#!/usr/bin/env python3
"""Build an isolated, static Cloudflare Pages artifact without changing source files."""
import hashlib
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "dist"
MAX_FILE = 25 * 1024 * 1024
PART_SIZE = 16 * 1024 * 1024
if OUT.exists():
    shutil.rmtree(OUT)
OUT.mkdir()
for name in ("index.html","sw.js","manifest.webmanifest","lunera-catalog.json",".nojekyll"):
    shutil.copy2(ROOT / name, OUT / name)
for name in ("bgm","vendor","fonts","icons","assets"):
    shutil.copytree(ROOT / name, OUT / name)
wasm = OUT / "vendor" / "ffmpeg-core.wasm"
data = wasm.read_bytes()
if data[:4] != b"\x00asm":
    raise SystemExit("Invalid FFmpeg WASM header")
parts = []
for n, off in enumerate(range(0, len(data), PART_SIZE)):
    name = "ffmpeg-core.wasm.part" + str(n)
    chunk = data[off:off + PART_SIZE]
    (wasm.parent / name).write_bytes(chunk)
    parts.append({"name":name,"bytes":len(chunk)})
assert b"".join((wasm.parent / p["name"]).read_bytes() for p in parts) == data
digest = hashlib.sha256(data).hexdigest()
wasm.unlink()
loader = r'''
async function lmpCloudflareWasm() {
  const specs = __PARTS__;
  const expected = "__SHA256__";
  const old = await idbGet("ffmpeg-core.wasm");
  const check = async bytes => {
    if (!bytes || bytes.length !== __SIZE__) return false;
    const hash = await crypto.subtle.digest("SHA-256",bytes);
    return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,"0")).join("") === expected;
  };
  if(old) {
    const bytes=old instanceof Uint8Array?old:new Uint8Array(old);
    if(await check(bytes)) return bytes;
  }
  const result = new Uint8Array(__SIZE__);
  let offset=0;
  for(const spec of specs) {
    const response=await fetch(new URL("vendor/"+spec.name,document.baseURI));
    if(!response.ok) throw Error("코덱 조각 다운로드 실패 "+response.status);
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(bytes.length!==spec.bytes)throw Error("코덱 조각 크기 불일치");
    result.set(bytes,offset);offset+=bytes.length;
  }
  if(!(await check(result)))throw Error("코덱 무결성 검사 실패");
  try{await idbPut("ffmpeg-core.wasm",result);}catch(_){}
  return result;
}
'''
loader = loader.replace("__PARTS__",json.dumps(parts)).replace("__SHA256__",digest).replace("__SIZE__",str(len(data)))
def replace_one(path, old, new):
    s = path.read_text(encoding="utf-8")
    if s.count(old) != 1:
        raise SystemExit("Build anchor changed: " + old)
    path.write_text(s.replace(old,new), encoding="utf-8")
replace_one(OUT / "index.html", "async function fetchAsset(name) {", loader + '\nasync function fetchAsset(name) {\n  if(name === "ffmpeg-core.wasm") return lmpCloudflareWasm();')
replace_one(OUT / "sw.js", '  "./vendor/ffmpeg-core.wasm",', '\n'.join('  "./vendor/' + p["name"] + '",' for p in parts))
# Serve only static assets, never create a Worker or Function. Disable implicit SPA fallback.
(OUT / "404.html").write_text("<!doctype html><html lang=ko><meta charset=utf-8><title>파일 없음</title><p>요청한 파일을 찾을 수 없습니다.</p></html>",encoding="utf-8")
files = [p for p in OUT.rglob("*") if p.is_file()]
oversized = [str(p.relative_to(OUT)) for p in files if p.stat().st_size > MAX_FILE]
if oversized or len(files)>20000:
    raise SystemExit("Cloudflare Pages Free limits exceeded: "+str(oversized))
print(json.dumps({"files":len(files),"total_bytes":sum(p.stat().st_size for p in files),"largest_bytes":max(p.stat().st_size for p in files),"wasm_parts":parts,"wasm_sha256":digest},ensure_ascii=False))

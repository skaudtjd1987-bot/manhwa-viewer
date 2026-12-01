import urllib.request, urllib.parse, re, pathlib, json, concurrent.futures
ROOT="https://lunera-music.theclown87.chatgpt.site/"
out=pathlib.Path("tarot-recovery");out.mkdir(exist_ok=True)
def fetch(url):
    if not url.startswith(ROOT): raise ValueError("unexpected origin")
    with urllib.request.urlopen(urllib.request.Request(url,headers={"User-Agent":"LUNERA-asset-verification"}),timeout=15) as r:
        if not r.url.startswith(ROOT): raise ValueError("unexpected redirect")
        data=r.read(12_000_001)
        if len(data)>12_000_000: raise ValueError("file exceeds budget")
        return data, r.headers.get("Content-Type","")
report={"pages":[],"assets":[],"errors":[]}
texts=[]
for p in ("tarot",""):
    try:
        raw,mime=fetch(ROOT+p)
        s=raw.decode("utf-8",errors="replace")
        texts.append(s);report["pages"].append({"path":p,"bytes":len(raw),"type":mime})
    except Exception as e:report["errors"].append([p,str(e)])
scripts=set()
for s in texts:
    for path in re.findall(r'<script[^>]+src=["\']([^"\']+)["\']',s):
        url=urllib.parse.urljoin(ROOT,path)
        if url.startswith(ROOT):scripts.add(url)
for url in sorted(scripts)[:12]:
    try:texts.append(fetch(url)[0].decode("utf-8",errors="replace"))
    except Exception as e:report["errors"].append([url,str(e)])
# Discover explicitly referenced artwork paths. Also probe the previously recorded
# Priestess deck only as a historical candidate, not as proof of the current deck.
refs=set()
for s in texts:
    for path in re.findall(r'(?:https://lunera-music\.theclown87\.chatgpt\.site/|/)?tarot/[A-Za-z0-9_./-]+\.(?:webp|png|jpe?g)',s,re.I):
        refs.add(urllib.parse.urljoin(ROOT,path))
report["discovered"]=sorted(refs)
candidate=ROOT+"tarot/lunera-cosplay-v5/"
for n in range(22):refs.add(candidate+f"{n:02d}.webp")
def retrieve(url):
    try:
        data,mime=fetch(url)
        valid=data[:8]==b"\x89PNG\r\n\x1a\n" or (data[:4]==b"RIFF" and data[8:12]==b"WEBP") or data[:2]==b"\xff\xd8"
        if not valid or not mime.startswith("image/"):raise ValueError("not an image")
        rel=url.removeprefix(ROOT);p=out/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
        return {"url":url,"bytes":len(data),"file":rel}
    except Exception as e:return {"url":url,"error":str(e)}
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    for item in pool.map(retrieve,sorted(refs)[:80]):
        report["assets"].append(item)
(out/"report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2))
print(json.dumps(report,ensure_ascii=False))
if not any("file" in item for item in report["assets"]):raise SystemExit("No official artwork could be recovered")

import concurrent.futures, io, json, pathlib, urllib.request
from PIL import Image
root="https://lunera-music.theclown87.chatgpt.site/tarot/lunera-couture-v6/"
out=pathlib.Path("assets/fate")
out.mkdir(parents=True,exist_ok=True)
def get(n):
    url=root+f"{n:02d}.webp"
    req=urllib.request.Request(url,headers={"User-Agent":"LUNERA-asset-verification"})
    with urllib.request.urlopen(req,timeout=20) as r:
        if not r.url.startswith(root): raise ValueError("Unexpected redirect")
        data=r.read(8_000_001)
        if len(data)>8_000_000 or not r.headers.get("Content-Type","").startswith("image/"):raise ValueError("Invalid image")
    im=Image.open(io.BytesIO(data)).convert("RGB")
    if im.height<im.width or im.width<200:raise ValueError("Unexpected image dimensions")
    im.thumbnail((640,1080),Image.Resampling.LANCZOS)
    file=out/f"{n:02d}.webp"
    im.save(file,"WEBP",quality=89,method=5)
    return {"card":n,"source":url,"width":im.width,"height":im.height,"bytes":file.stat().st_size}
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    report=list(pool.map(get,range(22)))
assert len(report)==22
(out/"manifest.json").write_text(json.dumps(report,indent=2))
print(json.dumps(report))

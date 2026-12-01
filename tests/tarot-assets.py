import concurrent.futures, io, json, pathlib, urllib.request, re, urllib.parse
from PIL import Image, ImageOps, ImageDraw
root="https://lunera-music.theclown87.chatgpt.site/"
out=pathlib.Path("assets/fate")
out.mkdir(parents=True,exist_ok=True)
def request(url):
    req=urllib.request.Request(url,headers={"User-Agent":"LUNERA-asset-verification"})
    with urllib.request.urlopen(req,timeout=25) as r:
        if not r.url.startswith(root):raise ValueError("Unexpected redirect")
        return r.read(12_000_001), r.headers.get("Content-Type","")
chunk=root+"_next/static/chunks/play-discovery-DPg5vDJM.js"
src=request(chunk)[0].decode("utf8")
refs={}
for path,n in re.findall(r'(/tarot/[a-zA-Z0-9_-]+/(\d{2})\.webp)',src):
    idx=int(n)
    if idx in refs and refs[idx]!=path:raise ValueError("Ambiguous artwork index "+n)
    refs[idx]=path
if set(refs)!=set(range(22)):raise ValueError("Incomplete official mapping: "+repr(refs))
def get(n):
    url=urllib.parse.urljoin(root,refs[n])
    data,mime=request(url)
    if len(data)>12_000_000 or not mime.startswith("image/"):raise ValueError("Invalid image "+url)
    im=Image.open(io.BytesIO(data)).convert("RGB")
    if im.height<im.width or im.width<200:raise ValueError("Unexpected image dimensions "+url)
    # Preserve the character, eliminate outer legacy card frame and lettering band.
    w,h=im.size
    im=im.crop((round(w*.075),round(h*.06),round(w*.925),round(h*.90)))
    im.thumbnail((640,1080),Image.Resampling.LANCZOS)
    file=out/f"{n:02d}.webp"
    im.save(file,"WEBP",quality=88,method=5)
    return {"card":n,"source":url,"width":im.width,"height":im.height,"bytes":file.stat().st_size}
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
    report=list(pool.map(get,range(22)))
assert len(report)==22
(out/"manifest.json").write_text(json.dumps(report,indent=2))
sheet=Image.new("RGB",(6*104,4*168),"#15111f")
draw=ImageDraw.Draw(sheet)
for n in range(22):
    img=ImageOps.contain(Image.open(out/f"{n:02d}.webp"),(96,146))
    x=(n%6)*104+4;y=(n//6)*168+2
    sheet.paste(img,(x+(96-img.width)//2,y));draw.text((x+38,y+148),f"{n:02d}",fill="white")
sheet.save(out/"contact.jpg",quality=85)
print(json.dumps(report))

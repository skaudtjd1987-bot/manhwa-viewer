import urllib.request,re,html,json,urllib.parse,concurrent.futures
root="https://lunera-music.theclown87.chatgpt.site/"
def get(p):
    with urllib.request.urlopen(urllib.request.Request(p,headers={"User-Agent":"LUNERA-asset-verification"}),timeout=20) as r:return r.read(16_000_000).decode("utf8",errors="replace")
s=html.unescape(get(root+"tarot")).replace("\\/","/").replace("\\u002F","/")
seen=set()
def urls(s):
    matches=re.findall(r'[^\s"\'<>\\]{0,170}\.js(?:\?[^\s"\'<>\\]{0,50})?',s)
    out=set()
    for x in matches:
        if x.startswith("/_next/"):out.add(urllib.parse.urljoin(root,x))
        elif re.fullmatch(r"[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{6,}\.js",x):out.add(root+"_next/static/chunks/"+x)
        elif x.startswith("./") and re.fullmatch(r"\./[A-Za-z0-9_.-]+\.js",x):out.add(root+"_next/static/chunks/"+x[2:])
    return out
todo=urls(s); print("initial",len(todo))
def scan(u):
    try:return u,get(u)
    except Exception as e:return u,""
for level in range(4):
    batch=sorted(todo-seen)[:100-len(seen)]
    if not batch:break
    seen.update(batch); print("level",level,"chunks",len(batch))
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
        for u,t in pool.map(scan,batch):
            if not t:continue
            todo.update(urls(t))
            for term in ("lunera-couture-v6","lunera-cosplay","majorArcana","The Fool","여사제","cardImages","tarot/"):
                ms=list(re.finditer(re.escape(term),t,re.I))
                if ms:
                    print("MATCH",u,term,len(ms))
                    for m in ms[:4]: print(t[max(0,m.start()-350):m.end()+500])
print("seen",len(seen))

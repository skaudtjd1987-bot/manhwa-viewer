import urllib.request, re, html, json, urllib.parse
root="https://lunera-music.theclown87.chatgpt.site/"
def get(p):
    with urllib.request.urlopen(urllib.request.Request(p,headers={"User-Agent":"LUNERA-asset-verification"}),timeout=20) as r:return r.read(12_000_000).decode("utf8",errors="replace")
s=html.unescape(get(root+"tarot")).replace("\\/","/").replace("\\u002F","/").replace("\\u002f","/")
print("page",len(s))
print("scripts",re.findall(r'<script[^>]+src=["\']([^"\']+)["\']',s))
for needle in ["lunera-couture-v6","lunera-cosplay-v5","tarot/","THE FOOL","The Fool","바보","majorArcana"]:
    print("TERM",needle,"count",s.count(needle))
    for m in list(re.finditer(re.escape(needle),s,re.I))[:8]:
        print(s[max(0,m.start()-200):m.end()+350])
refs=re.findall(r'[^\s"<>\\]{0,200}\.(?:webp|png|jpg|jpeg)(?:\?[^\s"<>\\]{0,70})?',s,re.I)
print("IMAGE_REFS",json.dumps(sorted(set(refs))[:200],ensure_ascii=False))

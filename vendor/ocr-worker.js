/* v21 manga OCR worker: tesseract.js language packs, on-device, never censors. */
import Tesseract from "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/+esm";

const LANG_PATH = new URL("./ai-lang/",self.location.href).href.replace(/\/$/,"");
let worker = null, workerLangs = "";
let cancelled = false;
const MANGA_SFX={"ドン":"쿵","ドーン":"쾅","ドカン":"쾅","バン":"탕","バーン":"쾅","ガーン":"충격","ガチャ":"철컥","カチャ":"찰칵","パチパチ":"짝짝","ドキドキ":"두근두근","ワクワク":"두근두근","キラキラ":"반짝반짝","ゴゴゴ":"쿠구구","ゴロゴロ":"데굴데굴","ザザッ":"사사삭","ザザー":"쏴아","ザーザー":"쏴아쏴아","ピカッ":"번쩍","パッ":"팟","バッ":"홱","サッ":"슥","スッ":"슥","ガタガタ":"덜덜","ブルブル":"부들부들","シーン":"고요","ニコニコ":"방긋방긋","ニヤニヤ":"히죽히죽","チラッ":"힐끗","ジーッ":"지그시","バタバタ":"허둥지둥","ペコペコ":"꾸벅꾸벅","モグモグ":"우물우물","ゴクゴク":"꿀꺽꿀꺽","クスクス":"킥킥","ゲラゲラ":"깔깔","ワンワン":"멍멍","ニャー":"야옹","ポタポタ":"똑똑","ポツポツ":"톡톡","ピンポン":"딩동","ブーン":"부웅","キーン":"끼이잉","ズキズキ":"욱신욱신","ヒュッ":"휙","ビクッ":"움찔","カチカチ":"딸깍딸깍","カシャ":"찰칵","カシャッ":"찰칵","カチッ":"딸깍","ガクッ":"털썩","ハッ":"흠칫","あっ":"앗","えっ":"엥","わっ":"와앗","ピッ":"삑","ピー":"삐","シーッ":"쉿","シッ":"쉿","フー":"후","ハアハア":"헉헉"};
function mangaSfx(text){const t=String(text||"").normalize("NFKC").replace(/[\s!！?？、。…・]+/g,"").replace(/[\u3041-\u3096]/g,c=>String.fromCharCode(c.charCodeAt(0)+96));return MANGA_SFX[t]||MANGA_SFX[String(text||"").trim()]||"";}


function prog(pct, detail) {
  self.postMessage({ type: "progress", phase: "ocr", pct: Math.max(0, Math.min(100, pct || 0)), detail: detail || "" });
}

async function getWorker(langs) {
  const key = (langs || "eng").split("+").filter(Boolean).sort().join("+");
  if (worker && workerLangs === key) return worker;
  if (worker) { try { await worker.terminate(); } catch (_) {} worker = null; }
  prog(2, "문자 인식 엔진을 준비하는 중");
  worker = await Tesseract.createWorker(key, 1, {
    langPath: LANG_PATH,
    workerPath: new URL("./ai-runtime/tesseract.js@5.1.1/dist/worker.min.js",self.location.href).href,
    workerBlobURL: false,
    corePath: new URL("./ai-runtime/tesseract.js-core@5.1.1/",self.location.href).href,
    logger: (m) => {
      if (!m) return;
      if (m.status === "loading language traineddata") prog(10, "문자 언어 팩을 여는 중");
      else if (m.status === "initializing api") prog(25, "인식 준비");
      else if (m.status === "recognizing text" && typeof m.progress === "number") prog(30 + m.progress * 65, "글자를 읽는 중");
    },
    errorHandler: () => {},
    cacheMethod: "write",
    gzip: true,
  });
  workerLangs = key;
  return worker;
}

function clusterWords(words,W,H,vertical=false){
  const cjk=/[\u3040-\u30ff\u3400-\u9fff]/g;
  const usable=words.filter(o=>{if(mangaSfx(o.text))return false;const t=String(o.text||"").trim(), b=o.bbox||{},w=b.x1-b.x0,h=b.y1-b.y0;return t&&o.confidence>=(vertical?45:35)&&w>3&&h>3&&w<W*.4&&h<H*.23&&(!vertical||(t.match(cjk)||[]).length>=Math.max(1,Math.ceil(t.replace(/\s/g,"").length*.45)));});
  const rect=g=>({x0:Math.min(...g.map(o=>o.bbox.x0)),y0:Math.min(...g.map(o=>o.bbox.y0)),x1:Math.max(...g.map(o=>o.bbox.x1)),y1:Math.max(...g.map(o=>o.bbox.y1))});
  const median=a=>{a=a.slice().sort((x,y)=>x-y);return a[Math.floor(a.length/2)]||12;};
  const char=median(usable.map(o=>vertical?o.bbox.x1-o.bbox.x0:o.bbox.y1-o.bbox.y0));
  const maxW=W*.36,maxH=H*.22, gap=Math.max(5,Math.min(char*1.15,W*.023));
  usable.sort((a,b)=>vertical?b.bbox.x0-a.bbox.x0||a.bbox.y0-b.bbox.y0:a.bbox.y0-b.bbox.y0||a.bbox.x0-b.bbox.x0);
  const groups=[];
  for(const o of usable){
    const b=o.bbox;let best=null,bestD=Infinity;
    for(const g of groups){
      const a=rect(g),u=rect([...g,o]);
      if(u.x1-u.x0>maxW||u.y1-u.y0>maxH||(u.x1-u.x0)*(u.y1-u.y0)>W*H*.055)continue;
      const dx=Math.max(0,a.x0-b.x1,b.x0-a.x1),dy=Math.max(0,a.y0-b.y1,b.y0-a.y1);
      const xov=Math.min(a.x1,b.x1)-Math.max(a.x0,b.x0),yov=Math.min(a.y1,b.y1)-Math.max(a.y0,b.y0);
      const aligned=vertical?((xov>0&&dy<gap)||(yov>Math.min(a.y1-a.y0,b.y1-b.y0)*.35&&dx<gap)):((yov>0&&dx<gap)||(xov>Math.min(a.x1-a.x0,b.x1-b.x0)*.4&&dy<gap));
      if(aligned&&dx+dy<bestD){best=g;bestD=dx+dy;}
    }
    if(best)best.push(o);else groups.push([o]);
  }
  return groups.map(g=>{
    const a=rect(g),pad=Math.max(2,Math.min(char*.25,10));
    if(vertical)g.sort((a,b)=>Math.abs(a.bbox.x0-b.bbox.x0)>char*.55?b.bbox.x0-a.bbox.x0:a.bbox.y0-b.bbox.y0);
    else g.sort((a,b)=>Math.abs(a.bbox.y0-b.bbox.y0)>char*.55?a.bbox.y0-b.bbox.y0:a.bbox.x0-b.bbox.x0);
    const x=Math.max(0,a.x0-pad)/W,y=Math.max(0,a.y0-pad)/H;
    return {x,y,w:Math.min(1-x,(a.x1+pad)/W-x),h:Math.min(1-y,(a.y1+pad)/H-y),text:g.map(o=>String(o.text).trim()).join(vertical?"":" "),dir:vertical?"v":"h",confidence:g.reduce((s,o)=>s+o.confidence,0)/g.length};
  }).filter(b=>b.text.length>=2&&b.confidence>=40&&b.w*b.h<=.06&&b.w<=.4&&b.h<=.24);
}

function union(g) {
  let x0 = 1e9, y0 = 1e9, x1 = 0, y1 = 0;
  for (const w of g) {
    const b = w.bbox;
    x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
  }
  const pad = 8;
  return { x0: Math.max(0, x0 - pad), y0: Math.max(0, y0 - pad), x1: x1 + pad, y1: y1 + pad };
}

function parseTsv(tsv){
  const words=[],lines=new Map();
  for(const row of String(tsv||"").split(/\r?\n/)){
    const c=row.split("\t");
    if(c.length<12||Number(c[0])!==5)continue;
    const [x,y,w,h,conf]=c.slice(6,11).map(Number),text=c.slice(11).join("\t").trim();
    if(!text||![x,y,w,h,conf].every(Number.isFinite)||w<=0||h<=0)continue;
    const wd={text,confidence:conf,bbox:{x0:x,y0:y,x1:x+w,y1:y+h}};
    words.push(wd);const k=c.slice(1,5).join(":");
    if(!lines.has(k))lines.set(k,[]);lines.get(k).push(wd);
  }
  return {words,lines:[...lines.values()].map(a=>({text:a.map(w=>w.text).join(" "),bbox:{x0:Math.min(...a.map(w=>w.bbox.x0)),y0:Math.min(...a.map(w=>w.bbox.y0)),x1:Math.max(...a.map(w=>w.bbox.x1)),y1:Math.max(...a.map(w=>w.bbox.y1))}}))};
}
function overlap(a,b){return Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));}
function mergeDisplay(normal,extra){
  const out=normal.slice();
  for(const b of extra){
    const same=out.findIndex(q=>overlap(q,b)/Math.max(.000001,Math.min(q.w*q.h,b.w*b.h))>.7);
    if(same<0)out.push(b);
    else if((b.kind==="effect"||b.kind==="display")&&out[same].text.replace(/\s/g,"")===b.text.replace(/\s/g,""))out[same]=b;
  }
  return out;
}
function displayRegions(words,W,H,vertical){
  const heights=words.map(o=>Math.min(o.bbox.x1-o.bbox.x0,o.bbox.y1-o.bbox.y0)).filter(x=>x>=4).sort((a,b)=>a-b);
  const typical=heights[Math.floor(heights.length/2)]||12;
  return words.map(o=>{
    const text=String(o.text||"").trim(),a=o.bbox,w=a.x1-a.x0,h=a.y1-a.y0,known=mangaSfx(text);
    const large=Math.min(w,h)>=Math.max(12,typical*1.7)||w>W*.42||h>H*.25;
    if(!text||text.length>45||(!known&&!large)||o.confidence<(known?30:55)||w<4||h<4||w/W>.85||h/H>.38||w*h/(W*H)>.12||!/\p{L}/u.test(text))return null;
    return {x:a.x0/W,y:a.y0/H,w:w/W,h:h/H,text,kind:known?"effect":"display",confidence:o.confidence,dir:vertical?"v":"h"};
  }).filter(Boolean);
}

function extract(data, W, H, vertical) {
  if(typeof data.tsv === "string" && data.tsv.trim())data={...data,...parseTsv(data.tsv)};
  const words = Array.isArray(data.words) ? data.words.slice() : [];
  const lines = Array.isArray(data.lines) ? data.lines.slice() : [];
  if (!words.length || !lines.length) {
    const nestedWords=[], nestedLines=[];
    for (const block of data.blocks || []) for (const para of block.paragraphs || []) for (const line of para.lines || []) {
      nestedLines.push(line); for (const word of line.words || []) nestedWords.push(word);
    }
    if (!words.length) words.push(...nestedWords);
    if (!lines.length) lines.push(...nestedLines);
  }
  const valid = o => o && o.bbox && [o.bbox.x0,o.bbox.y0,o.bbox.x1,o.bbox.y1].every(Number.isFinite) && o.bbox.x1>o.bbox.x0 && o.bbox.y1>o.bbox.y0 && String(o.text||"").trim();
  let bubbles = clusterWords(words.filter(valid),W,H,vertical);
  const display=displayRegions(words.filter(valid),W,H,vertical);
  if (!bubbles.length) bubbles=clusterWords(lines.filter(valid).map(l=>({...l,confidence:l.confidence??40})),W,H,vertical);
  return mergeDisplay(bubbles,display).map(b=>{const x=Math.max(0,Math.min(1,b.x)),y=Math.max(0,Math.min(1,b.y));return {...b,x,y,w:Math.min(1-x,b.w),h:Math.min(1-y,b.h)};}).filter(b=>b.w>0&&b.h>0);
}
function score(bubbles,japanese){
  return bubbles.reduce((sum,b)=>{
    const t=String(b.text||"").replace(/\s/g,""), n=(t.match(japanese?/[\u3040-\u30ff\u3400-\u9fff]/g:/[\p{L}\p{N}]/gu)||[]).length;
    const conf=Math.max(0,Math.min(100,Number(b.confidence)||0));
    return sum+Math.min(n,40)*Math.max(0,(conf-30)/70)**2;
  },0);
}
function strongRegions(bubbles){return bubbles.filter(b=>b.confidence>=65&&String(b.text||"").length>=2).length;}
async function pass(w,image,W,H,psm,vertical){
  if(cancelled) throw Error("cancelled");
  await w.setParameters({tessedit_pageseg_mode:String(psm)});
  const res=await w.recognize(image,{rotateAuto:false},{text:true,blocks:false,hocr:false,tsv:true,layoutBlocks:false});
  return extract(res&&res.data||{},W,H,vertical);
}
async function recognize(image, langs, width, height) {
  cancelled=false;
  const W=Number(width)||1,H=Number(height)||1;
  const japanese=langs.includes("jpn"),vertical=langs.includes("jpn_vert");
  let best=[],bestScore=0, completed=0,lastError;
  const consider=arr=>{
    // Keep the best complete candidate set, but recover independent regions missed by it.
    const n=score(arr,japanese), primary=n>bestScore?arr:best, secondary=n>bestScore?best:arr;
    const merged=primary.slice();
    for(const b of secondary){
      if(b.confidence<65||score([b],japanese)<.7)continue;
      const collides=merged.some(q=>overlap(q,b)/Math.max(.000001,Math.min(q.w*q.h,b.w*b.h))>.25);
      if(!collides)merged.push(b);
    }
    best=merged;bestScore=score(best,japanese);
  };
  async function tryPass(w,img,ww,hh,psm,v){
    const out=await pass(w,img,ww,hh,psm,v); completed++; return out;
  }
  const w=await getWorker(langs||"eng");
  for (const psm of vertical?[3,5,11]:[11,3]) {
    try{consider(await tryPass(w,image,W,H,psm,vertical));}catch(e){if(cancelled)throw e;lastError=e;}
    if(!vertical&&bestScore>=24 && strongRegions(best)>=4)break;
  }
  if(vertical && (bestScore<24||strongRegions(best)<4) && typeof createImageBitmap==="function" && typeof OffscreenCanvas==="function"){
    let bmp;
    try {
      prog(30,"만화 컷을 나누어 세로쓰기 재인식");
      bmp=await createImageBitmap(image);
      const found=[];
      for(let row=0;row<4;row++)for(let col=1;col>=0;col--){
        if(cancelled)throw Error("cancelled");
        const x=Math.max(0,Math.floor(W*col/2-W*.035)),y=Math.max(0,Math.floor(H*row/4-H*.035));
        const tw=Math.min(W-x,Math.ceil(W*.57)),th=Math.min(H-y,Math.ceil(H*.32));
        if(tw<10||th<10)continue;
        const scale=Math.min(1.5,Math.max(1,1000/Math.max(tw,th)));
        const cw=Math.round(tw*scale),ch=Math.round(th*scale);
        const cv=new OffscreenCanvas(cw,ch);cv.getContext("2d").drawImage(bmp,x,y,tw,th,0,0,cw,ch);
        const tile=await cv.convertToBlob({type:"image/png"});cv.width=1;cv.height=1;
        let out=await tryPass(w,tile,cw,ch,3,true);
        if(score(out,true)<2)out=await tryPass(w,tile,cw,ch,5,true);
        for(const b of out){
          const p={...b,x:(x+b.x*tw)/W,y:(y+b.y*th)/H,w:b.w*tw/W,h:b.h*th/H};
          if(!/^[\s\u3040-\u30ff\u3400-\u9fff\u3000-\u303f！？。、・ー…0-9]+$/.test(p.text)||p.text.length<2)continue;
          const idx=found.findIndex(q=>overlap(q,p)/Math.max(.000001,Math.min(q.w*q.h,p.w*p.h))>.65);if(idx<0)found.push(p);else if(score([p],true)>score([found[idx]],true))found[idx]=p;
        }
      }
      consider(found);
    }catch(e){if(cancelled)throw e;lastError=e;}finally{if(bmp&&bmp.close)bmp.close();}
  }
  // Re-read uncertain dialogue regions at higher local resolution, sequentially.
  if(vertical && typeof createImageBitmap==="function" && typeof OffscreenCanvas==="function"){
    let bmp;
    try{
      bmp=await createImageBitmap(image);
      const candidates=best.filter(b=>!b.kind&&b.confidence<78&&b.w*b.h<.045).sort((a,b)=>a.confidence-b.confidence).slice(0,8);
      for(const b of candidates){
        if(cancelled)throw Error("cancelled");
        const pad=Math.max(5,Math.round(W*.008));
        const x=Math.max(0,Math.floor(b.x*W)-pad),y=Math.max(0,Math.floor(b.y*H)-pad);
        const tw=Math.min(W-x,Math.ceil(b.w*W)+2*pad),th=Math.min(H-y,Math.ceil(b.h*H)+2*pad);
        if(tw<8||th<8)continue;
        const scale=Math.min(2.5,900/Math.max(tw,th)),cw=Math.max(1,Math.round(tw*scale)),ch=Math.max(1,Math.round(th*scale));
        const cv=new OffscreenCanvas(cw,ch);
        let tile;
        try{
          const ctx=cv.getContext("2d",{willReadFrequently:true});
          ctx.drawImage(bmp,x,y,tw,th,0,0,cw,ch);
          const im=ctx.getImageData(0,0,cw,ch);
          for(let i=0;i<im.data.length;i+=4){const g=Math.max(0,Math.min(255,((im.data[i]*.299+im.data[i+1]*.587+im.data[i+2]*.114)-128)*1.35+128));im.data[i]=im.data[i+1]=im.data[i+2]=g;}
          ctx.putImageData(im,0,0);tile=await cv.convertToBlob({type:"image/png"});
        }finally{cv.width=1;cv.height=1;}
        const arr=await tryPass(w,tile,cw,ch,5,true);
        const candidate=arr.sort((a,b)=>score([b],true)-score([a],true))[0];
        if(candidate&&candidate.confidence>=b.confidence+8&&candidate.text.length>=Math.max(2,b.text.length*.7)&&candidate.text.length<=b.text.length*1.6&&score([candidate],true)>score([b],true)){
          const i=best.indexOf(b);if(i>=0)best[i]={...b,text:candidate.text,confidence:candidate.confidence};
        }
      }
    }catch(e){if(cancelled)throw e;lastError=e;}finally{if(bmp&&bmp.close)bmp.close();}
  }
  if(vertical){
    try{prog(35,"가로 글자·효과음·큰 글자 인식");const h=await getWorker("jpn");const extra=await tryPass(h,image,W,H,11,false);if(bestScore<6)consider(extra);else best=mergeDisplay(best,extra.filter(b=>b.confidence>=60));}catch(e){if(cancelled)throw e;lastError=e;}
  }
  if(!completed&&lastError)throw lastError;
  return best.sort((a,b)=>Math.abs(a.y-b.y)>.10?a.y-b.y:vertical?b.x-a.x:a.x-b.x);
}

self.onmessage = async (ev) => {
  const m = ev.data || {};
  try {
    if (m.type === "cancel") { cancelled = true; return; }
    if(m.type==="release"){if(worker){await worker.terminate();worker=null;workerLangs="";}self.postMessage({type:"released"});return;}
    if (m.type === "warmup") {
      await getWorker(m.langs || "eng");
      self.postMessage({ type: "ready", langs: workerLangs });
      return;
    }
    if (m.type === "ocr") {
      cancelled = false;
      const bubbles = await recognize(m.image,m.langs||"eng+jpn",m.width,m.height);
      self.postMessage({ type: "bubbles", bubbles });
      return;
    }
  } catch (e) {
    const msg = (e && e.message) || String(e);
    if (msg === "cancelled") self.postMessage({ type: "cancelled" });
    else self.postMessage({ type: "error", message: (m.type === "ocr" ? "OCR 엔진: " : "OCR 모델 준비: ") + msg });
  }
};

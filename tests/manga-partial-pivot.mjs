// Runs the actual manga worker, Japanese pivot, page-save and overlay functions with deterministic OCR/inference doubles.
// This verifies validation containment, not model semantics, real-browser OCR, or physical-device behavior.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read=(path)=>fs.readFileSync(new URL(path,import.meta.url),'utf8');
const [worker,html]=process.env.LMP_SOURCE_FIXTURE?JSON.parse(process.env.LMP_SOURCE_FIXTURE):[read('../vendor/cap-worker.js'),read('../index.html')];
const section=(source,from,to)=>{const a=source.indexOf(from),b=source.indexOf(to,a+from.length);assert.ok(a>=0&&b>a,from);return source.slice(a,source.slice(b-2,b)==='//'?b-2:b);};
const fail=()=>Object.assign(Error('영어→한국어 출력 검증 실패 · 토큰 2개 · 미지/범위 오류 0개 · 한글 2자'),{code:'LMP_KO_OUTPUT_REJECTED'});
const seen=[];
const mkModel=pair=>async src=>{
  seen.push([pair,src]);
  if(pair==='ja-en')return [{translation_text:({'帰ろう':'Let us go back.','クマアン':'Unknown mixed output.','おはよう':'Good morning.'})[src]||src}];
  if(src==='Unknown mixed output.')throw fail();
  if(src==='Throw hardware.')throw Error('WASM/session failed');
  if(src==='Cancel.')throw Error('cancelled');
  return [{translation_text:({'Let us go back.':'돌아가자.','Good morning.':'좋은 아침.'})[src]||'그래'}];
};
const workerCtx=vm.createContext({loadMt:async pair=>mkModel(pair),cancelled:false});
vm.runInContext(section(worker,'async function translateTexts','const MANGA_DIRECT_ID')+section(worker,'function goodKorean','async function loadMangaDirect')+section(worker,'function lmpKoDecode','async function loadKoTranslator'),workerCtx);
const translate=(...args)=>workerCtx.translateTexts(...args);
const stored=new Map(), overlayEntries=[], status=[];
const overlay={style:{},appendChild:el=>overlayEntries.push(el),set innerHTML(_) {overlayEntries.length=0;}};
const pageCtx=vm.createContext({
  setTimeout:fn=>fn(),reader:{index:0,pages:[{name:'a.png'}]},manga:{mode:'tr',busy:false},
  mgKey:()=> 'a',mgGet:async key=>stored.get(key),mgPut:async rec=>{stored.set(rec.key,rec);return rec;},
  mgRenderFix:()=>{},mgCurrentImage:()=> ({}),mgEnsureOv:()=>overlay,mgImgRect:()=>({x:0,y:0,w:800,h:800}),$:()=>null,
  document:{createElement:()=>({style:{},dataset:{},setAttribute:()=>{}})},
  localStorage:{setItem:()=>{},removeItem:()=>{}},lmpTrace:()=>{},lmpMangaStatus:s=>status.push(s),
  capOnProgress:()=>{},capHideProg:()=>{},toast:()=>{},mgReleaseMT:()=>{},mgReleaseOCR:()=>{},
  lmpMangaPairs:src=>src==='ja'?['ja-en','en-ko']:['en-ko'],lmpMangaRoute:async()=> 'pivot',
  LUNERA_PACK_LABELS:{ja:'일본어'},safeBubble:b=>!!b?.text,sourceMangaOK:()=>true,mgDetectSrc:()=> 'ja',
  mangaSfx:()=>'',mangaJaVolitional:()=>'',mangaMtAsk:async ({texts,pair,offline,allowUntranslated})=>({texts:await translate(texts,pair,offline,allowUntranslated)})
});
vm.runInContext(section(html,'async function lmpMangaPivot','function expectedModelBytes')+section(html,'function validKo','function validMangaRecord')+section(html,'function validMangaRecord','async function mgTranslatePage')+section(html,'async function mgTranslatePage','async function mgTranslateAlbum')+section(html,'function mgPaint()','function mgPaintSplit()')+section(html,'  function mangaPendingTexts','  const _v21cDlOpen'),pageCtx);
const serial=x=>JSON.parse(JSON.stringify(x));
const target={model:{vocab:['<pad>','</s>','<unk>','그래','ㅋ']},decode:()=> '그래'};
assert.equal(workerCtx.lmpKoDecode([0,3,1],target,{start:0,pad:0,eos:1,unk:2}).text,'그래','valid short Korean accepted');
const badDiagnostic=workerCtx.lmpKoDecode([0,3,4,1],{model:{vocab:['<pad>','</s>','<unk>','그X','래ZZ']},decode:()=> '그래 XYZ'},{start:0,pad:0,eos:1,unk:2});
assert.equal(badDiagnostic.text,null,'two Hangul characters in a letter-heavy invalid output do not bypass quality checks');
assert.match(badDiagnostic.diagnostic,/토큰 2개.*한글 2자/);
assert.equal(workerCtx.lmpKoDecode([0,3,2,1],target,{start:0,pad:0,eos:1,unk:2}).text,null,'unknown still rejected');
const bubble=(id,text)=>({id,text,x:id*.2,y:.2,w:.1,h:.1});
const good1=bubble(1,'帰ろう'), bad=bubble(2,'クマアン'), good2=bubble(3,'おはよう');
const rec=await pageCtx.mgTranslatePage({force:true,src:'ja',bubbles:[good1,bad,good2]});
assert.equal(rec.partial,true);
assert.deepEqual(serial(rec.bubbles.map(b=>[b.id,b.tr])),[[1,'돌아가자.'],[3,'좋은 아침.']]);
assert.deepEqual(overlayEntries.map(el=>Math.round(parseFloat(el.style.left))),[20,60]);
assert.equal(stored.get('a::ocr-v1.3.15-vertical').bubbles[1].text,bad.text,'untranslated original remains in OCR draft');
seen.length=0;
await pageCtx.mgTranslatePage({force:true,src:'ja',bubbles:[good1,bad,good2]});
assert.deepEqual(seen,[['ja-en',bad.text],['en-ko','Unknown mixed output.']],'rerun only unresolved text');
await assert.rejects(()=>pageCtx.lmpMangaPivot([bad.text],'ja'),/출력 검증 실패/,'diagnostics remain strict');
await assert.rejects(()=>translate(['Throw hardware.'],'en-ko',true,true),/WASM\/session failed/,'runtime errors remain hard failures');
await assert.rejects(()=>translate(['Cancel.'],'en-ko',true,true),/^Error: cancelled$/);
assert.deepEqual(serial(await translate(['Unknown mixed output.','Unknown mixed output.','Let us go back.'],'en-ko',true,true)),[null,null,'돌아가자.']);
stored.clear();
await assert.rejects(()=>pageCtx.mgTranslatePage({force:true,src:'ja',bubbles:[bad]}),/원문 글자는 그대로/);
assert.equal(stored.has('a'),false,'all-rejected page cannot be cached as success');
console.log('PASS: short/unknown output checks, strict diagnostics, per-page partial save and overlay, resume, duplicate index, cancellation, hard failures and all-rejected page.');

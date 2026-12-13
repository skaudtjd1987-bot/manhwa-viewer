import "./model-storage.js";
/* v21 caption worker: Whisper ASR (tiered) + Marian translation. On-device only. Never censors. */
import { pipeline, env, AutoTokenizer, AutoModelForSeq2SeqLM, PreTrainedTokenizer, Tensor } from "./ai-runtime/@huggingface/transformers@3.7.2/+esm";

env.allowLocalModels = false;
env.useBrowserCache = true;
env.allowRemoteModels = true;
// Read previously prepared model packs from either cache without network fallback.
function lmpFullModelResponse(r){return !!r&&r.status===200&&!r.headers.get("content-range");}
/* LUNERA model file store */
async function lmpModelFileHandle(url,create=false){
 if(typeof url!=="string"||!/^https:\/\/huggingface\.co\/[^?#]+\.onnx$/.test(url)||!navigator.storage?.getDirectory||!crypto.subtle)return null;
 const key=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(url))),v=>v.toString(16).padStart(2,"0")).join("")+".onnx";
 const root=await navigator.storage.getDirectory(),dir=await root.getDirectoryHandle("lmp-model-files-v1",{create});
 return {dir,key,handle:await dir.getFileHandle(key,{create})};
}
async function lmpReadModelFile(url){
 try{const h=await lmpModelFileHandle(url);if(!h)return null;const f=await h.handle.getFile();if(!f.size||new Uint8Array(await f.slice(0,1).arrayBuffer())[0]!==8)return null;return new Response(f,{headers:{"Content-Type":"application/octet-stream","Content-Length":String(f.size)}});}catch(_){return null;}
}
// Isolated staging diagnostic. Only fixed Korean model component/storage names are logged.
function lmpQaKoFile(file){
  const m=String(file||"").match(/(?:^|\/)(encoder_model|decoder_model_merged|decoder_with_past_model|decoder_model)(?:_[a-z0-9]+)*\.onnx(?:_data)?$/);
  return m ? m[1]+(String(file).endsWith("_data")?"_data":"") : "";
}
function lmpQaKoTrace(file,event){if(file)prog("mt",0,"세션 진단 "+file+" "+event);}
const lmpModelCache = {
  async match(key){
    const qaFile=typeof key==="string"&&key.startsWith("https://huggingface.co/teamwon/opus-mt-en-ko-onnx/")?lmpQaKoFile(key):"";
    lmpQaKoTrace(qaFile,"opfs-check");
    const disk=await lmpReadModelFile(key);
    if(disk){lmpQaKoTrace(qaFile,"opfs-hit");return disk;}
    lmpQaKoTrace(qaFile,"idb-check");
    const stored=await luneraModelStorage.read(key).catch(()=>null);
    if(stored){lmpQaKoTrace(qaFile,"idb-hit");return stored;}
    if(self.caches){
      lmpQaKoTrace(qaFile,"cache-check");
      for(const name of ["transformers-cache","lmp-ml-v1"]){
        try{const c=await caches.open(name),r=await c.match(key);if(lmpFullModelResponse(r)){lmpQaKoTrace(qaFile,"cache-hit");return r;}}catch(_){}
      }
    }
    lmpQaKoTrace(qaFile,"cache-miss");
    return undefined;
  },
  async put(key,value){if(lmpFullModelResponse(value)){const c=await caches.open("transformers-cache");await c.put(key,value);}}
};
env.useCustomCache=true;
env.customCache=lmpModelCache;
function lmpSetModelMode(offline){
  // Transformers.js 3.7.2 rejects local=false + remote=false before cache lookup.
  env.allowLocalModels=!!offline;
  env.allowRemoteModels=!offline;
}
try {
  if (env.backends && env.backends.onnx && env.backends.onnx.wasm) {
    env.backends.onnx.wasm.numThreads = 1;
    env.backends.onnx.wasm.wasmPaths = new URL("./ai-runtime/@huggingface/transformers@3.7.2/dist/",self.location.href).href;
  }
} catch (_) {}

export const ASR = {
  fast: { id: "Xenova/whisper-tiny", dtype: "q8", label: "빠름" },
  balanced: { id: "Xenova/whisper-base", dtype: "q8", label: "균형" },
  accurate: { id: "Xenova/whisper-small", dtype: "q8", label: "정확" },
  max: { id: "onnx-community/whisper-large-v3-turbo", dtype: "q4", label: "최고 정확" },
};

export const MT = {
  "en-ja": "Xenova/opus-mt-en-jap",
  "ja-en": "Xenova/opus-mt-ja-en",
  "en-zh": "Xenova/opus-mt-en-zh",
  "zh-en": "Xenova/opus-mt-zh-en",
  "en-es": "Xenova/opus-mt-en-es",
  "es-en": "Xenova/opus-mt-es-en",
  "ko-en": "Xenova/opus-mt-ko-en",
  "en-ko": "teamwon/opus-mt-en-ko-onnx",
};

const KO_HEAVY = new Set(["en-ko"]);

let asr = null, asrKey = "", asrDevice = "wasm";
const mt = {};
let cancelled = false;

function prog(phase, pct, detail, extra) {
  self.postMessage(Object.assign({ type: "progress", phase, pct: Math.max(0, Math.min(100, pct || 0)), detail: detail || "" }, extra || {}));
}

async function devicePref() {
  try {
    if (self.navigator && self.navigator.gpu && self.navigator.gpu.requestAdapter) {
      const ad = await self.navigator.gpu.requestAdapter();
      if (ad) return "webgpu";
    }
  } catch (_) {}
  try { if (env.backends && env.backends.onnx) env.backends.onnx.backend = "wasm"; } catch (_) {}
  return "wasm";
}

function buildPrompt(language, vocab) {
  const v = String(vocab || "").replace(/\s+/g, " ").trim();
  const names = v ? (" 자주 나오는 단어와 이름: " + v.slice(0, 280)) : "";
  const lang = language || "auto";
  if (lang === "ko" || lang === "auto") {
    // Short on purpose: Whisper's initial_prompt window is small. Never asks to sanitize.
    return ("일상 입말. 경상도·전라도·충청도 사투리, 유행어, 비속어도 들린 그대로 받아 적는다. 순화하지 않는다. "
      + "와이라노 억수로 겁나 징하다 거시기 뭐하노 존나 씨발 개같다 야 그니까 맞다 진짜."
      + names);
  }
  if (lang === "ja") return ("自然な話し言葉。方言・スラング・罵倒も聞こえたまま書き起こす。検閲しない。" + names);
  if (lang === "en") return ("Casual speech. Keep slang, dialect, and profanity verbatim. Do not censor or soften." + names);
  return names.trim();
}

function asrGenerateOpts(language, vocab) {
  const prompt = buildPrompt(language, vocab);
  return {
    return_timestamps: true,
    chunk_length_s: 20,
    stride_length_s: 4,
    temperature: [0, 0.2, 0.4],
    no_repeat_ngram_size: 3,
    repetition_penalty: 1.12,
    compression_ratio_threshold: 2.4,
    logprob_threshold: -1,
    no_speech_threshold: 0.6,
    condition_on_previous_text: true,
    // Do not pass suppress_tokens — keep swear words and slang.
    prompt,
    initial_prompt: prompt,
  };
}

async function loadAsr(tier, offline=true) {
  const t = ASR[tier] || ASR.accurate;
  const key = t.id + ":" + t.dtype;
  if (asr && asrKey === key) return asr;
  // Keep only one model family resident on mobile; release sessions before ASR reload.
  if(asr){try{await asr.dispose();}catch(_){}}
  asr = null; asrKey = "";
  for(const key of Object.keys(mt)){try{await mt[key]?.dispose?.();}catch(_){}delete mt[key];}
  if(mangaDirect){try{await mangaDirect.dispose();}catch(_){}mangaDirect=null;}
  lmpSetModelMode(offline);
  const want = await devicePref();
  const opts = {
    local_files_only: !!offline,
    dtype: t.dtype,
    progress_callback: (p) => {
      const frac = p && typeof p.progress === "number" ? p.progress : (p && p.status === "ready" ? 100 : 0);
      const name = (p && (p.file || p.name)) || "";
      prog("model", frac, name ? ("모델: " + String(name).split("/").pop()) : (t.label + " 음성 모델을 준비하는 중"));
    },
  };
  try {
    if (want === "webgpu") {
      asr = await pipeline("automatic-speech-recognition", t.id, { ...opts, device: "webgpu" });
      asrDevice = "webgpu";
      asrKey = key;
      return asr;
    }
  } catch (e) {
    asr = null;
  }
  asr = await pipeline("automatic-speech-recognition", t.id, { ...opts, device: "wasm" });
  asrDevice = "wasm";
  asrKey = key;
  return asr;
}


function resolvePair(pair) {
  const p = String(pair || "").trim();
  if (MT[p]) return p;
  // v20 and short target codes: English source unless already a pair
  const alias = { ja: "en-ja", ko: "en-ko", zh: "en-zh", es: "en-es", jap: "en-ja", jp: "en-ja", en: "ja-en" };
  return alias[p] || p;
}
async function checkMtJson(id,offline){
  if(!self.caches)return;
  const names=(await caches.keys()).filter(k=>k==="transformers-cache"||k.startsWith("lmp-ml-")||k.startsWith("transformers"));
  const files=["config.json","generation_config.json","tokenizer.json","tokenizer_config.json","special_tokens_map.json","vocab.json","tokenizer_target.json"];
  for(const file of files){
    const url="https://huggingface.co/"+id+"/resolve/main/"+file;
    if(await luneraModelStorage.read(url).catch(()=>null))continue;
    const broken=[];let good=null;
    for(const name of names){
      const cache=await caches.open(name),hit=await cache.match(url);
      if(!hit)continue;
      try{const j=JSON.parse(await hit.clone().text());if(!j||typeof j!=="object")throw Error("invalid JSON");good=hit;}
      catch(e){broken.push(cache);}
    }
    if(!broken.length)continue;
    prog("mt",0,"번역 모델 JSON 복구: "+file);
    if(!good){
      if(offline)throw Error(file+" 손상 · Wi-Fi 연결 후 만화 번역 모델 준비를 눌러 주세요");
      let fresh;
      try{fresh=await fetch(url,{cache:"reload"});if(!fresh.ok)throw Error("HTTP "+fresh.status);const j=JSON.parse(await fresh.clone().text());if(!j||typeof j!=="object")throw Error("invalid JSON");}
      catch(e){throw Error(file+" 복구 실패: "+(e.message||e));}
      good=fresh;
    }
    for(const cache of broken)await cache.put(url,good.clone());
  }
}

function lmpTokenId(tok,name,fallback){
 const direct=tok?.[name+"_token_id"];
 const token=tok?.[name+"_token"]||({eos:"</s>",pad:"<pad>",unk:"<unk>"})[name];
 const mapped=tok?.model?.tokens_to_ids?.get?.(token);
 for(const value of [direct,mapped,fallback])if(value!==null&&value!==undefined&&Number.isSafeInteger(Number(value))&&Number(value)>=0)return Number(value);
 return null;
}
function lmpNormalizeInput(ids,mask,eos,pad,unk){
 if(!Number.isSafeInteger(eos)||eos<0)throw Error("원문 EOS 설정을 찾지 못했습니다");
 let body=ids.map(Number).filter((n,i)=>!mask||Number(mask[i])===1);
 while(body.length&& (body.at(-1)===eos||(pad!==null&&body.at(-1)===pad)))body.pop();
 body=body.slice(0,127);
 if(!body.length||body.every(n=>n===unk||n===pad||n===eos))throw Error("원문 토큰 변환 실패");
 if(body.some(n=>!Number.isSafeInteger(n)||n<0))throw Error("잘못된 원문 토큰");
 return [...body,eos];
}
function lmpKoDecode(ids,target,special){
 const content=ids.map(Number);
 if(content[0]===special.start)content.shift();
 const end=content.indexOf(special.eos);
 if(end>=0)content.splice(end);
 const tokens=content.filter(n=>n!==special.pad);
 const pieces=tokens.map(n=>target.model.vocab[n]);
 const unknown=tokens.filter((n,i)=>n===special.unk||!Number.isSafeInteger(n)||n<0||typeof pieces[i]!=="string").length;
 const clean=s=>String(s||"").normalize("NFC").trim();
 const candidates=[clean(target.decode(tokens,{skip_special_tokens:false,clean_up_tokenization_spaces:false})),clean(pieces.every(p=>typeof p==="string")?pieces.join("").replace(/▁/g," "):"")];
 return {text:candidates.find(s=>!unknown&&goodKorean(s)&&!/<(?:unk|pad|\/s)>/.test(s))||null,diagnostic:"토큰 "+tokens.length+"개 · 미지/범위 오류 "+unknown+"개 · 한글 "+Math.max(...candidates.map(s=>(s.match(/[가-힣]/g)||[]).length))+"자"};
}
// Keep the identical quantized model and decoding. In isolated CI, test
// whether skipping extended/layout graph passes improves cold WASM startup.
function lmpKoSessionOptions(existing,offline){
  return offline ? {...existing,graphOptimizationLevel:"basic"} : existing;
}
async function loadKoTranslator(id,opts,offline){
  prog("mt",3,"원문 토크나이저 로딩");
  const source=await AutoTokenizer.from_pretrained(id,{local_files_only:!!offline});
  prog("mt",5,"한국어 출력 사전 로딩");
  const url="https://huggingface.co/"+id+"/resolve/main/tokenizer_target.json";
  let response=await luneraModelStorage.read(url).catch(()=>null);
  if(!response&&self.caches){
    for(const name of ["transformers-cache","lmp-ml-v1"]){
      const cache=await caches.open(name);const hit=await cache.match(url);
      if(hit){try{const j=JSON.parse(await hit.clone().text());if(j.model){response=hit;break;}}catch(_){}}
    }
  }
  if(!response){
    if(offline)throw Error("한국어 출력 사전(tokenizer_target.json)이 필요합니다");
    response=await fetch(url,{cache:"reload"});
    if(!response.ok)throw Error("한국어 출력 사전 다운로드 실패 "+response.status);
    const j=JSON.parse(await response.clone().text());if(!j.model)throw Error("한국어 출력 사전 형식 오류");
    if(self.caches){const cache=await caches.open("transformers-cache");await cache.put(url,response.clone());}
  }
  const target=new PreTrainedTokenizer(await response.json(),source.config);
  prog("mt",10,"한국어 ONNX 세션 생성 시작");
  const firstChunk=new Set();
  const progress_callback=(p)=>{
    // Pinned Transformers reports 'done' only after collecting the full model body.
    // Mark the first positive chunk once, even when Content-Length is unknown.
    const file=lmpQaKoFile(p?.file);
    if(file&&p.status==="download")lmpQaKoTrace(file,"read-start");
    if(file&&p.status==="progress"&&Number(p.loaded)>0&&!firstChunk.has(file)){
      firstChunk.add(file);lmpQaKoTrace(file,"first-chunk");
    }
    if(file&&p.status==="done")lmpQaKoTrace(file,"read-done");
    opts.progress_callback?.(p);
  };
  const model=await AutoModelForSeq2SeqLM.from_pretrained(id,{
    ...opts,progress_callback,device:"wasm",local_files_only:!!offline,
    session_options:lmpKoSessionOptions(opts.session_options,offline),
  });
  prog("mt",20,"한국어 ONNX 세션 생성 완료");
  const cfg=model.config||{};
  const eos=lmpTokenId(target,"eos",Array.isArray(cfg.eos_token_id)?cfg.eos_token_id[0]:cfg.eos_token_id);
  const pad=lmpTokenId(target,"pad",cfg.pad_token_id);
  const start=cfg.decoder_start_token_id??pad;
  const unk=lmpTokenId(target,"unk",cfg.unk_token_id);
  const sourceEos=lmpTokenId(source,"eos",eos);
  const sourcePad=lmpTokenId(source,"pad",pad);
  const sourceUnk=lmpTokenId(source,"unk",cfg.unk_token_id);
  const special={eos,pad,start,unk};
  const translate=async(text,gen={})=>{
    const inputs=source(String(text).trim(),{truncation:true,max_length:128,add_special_tokens:true});
    let last="",normalized;
    try{
      const ids=lmpNormalizeInput(inputs.input_ids.tolist()[0],inputs.attention_mask?.tolist()[0],sourceEos,sourcePad,sourceUnk);
      normalized={input_ids:new Tensor("int64",BigInt64Array.from(ids,BigInt),[1,ids.length]),attention_mask:new Tensor("int64",BigInt64Array.from(ids,()=>1n),[1,ids.length])};
      if([eos,pad,start].some(n=>!Number.isSafeInteger(n)||n<0))throw Error("한국어 모델 특수 토큰 설정 오류");
      for(const retry of [false,true]){
        let out;
        try{
          prog("mt",retry?45:25,retry?"한국어 출력 재추론":"한국어 토큰 생성");
          const bad=[pad, ...(retry&&unk!==null?[unk]:[])].filter(n=>n!==eos);
          out=await model.generate({...normalized,decoder_start_token_id:start,pad_token_id:pad,eos_token_id:eos,forced_eos_token_id:eos,max_new_tokens:Math.min(64,gen.max_new_tokens||64),num_beams:1,do_sample:false,bad_words_ids:[...new Set(bad)].map(n=>[n]),min_new_tokens:retry?2:0,return_dict_in_generate:false});
          prog("mt",65,"한국어 추론 완료 · 디코더 시작");
          const result=lmpKoDecode(out.tolist()[0],target,special);
          if(result.text)return [{translation_text:result.text}];
          last=result.diagnostic;
        }finally{try{out?.dispose?.();}catch(_){}}
      }
      throw Error("영어→한국어 출력 검증 실패 · "+last);
    }finally{for(const t of [...Object.values(inputs),...Object.values(normalized||{})]){try{t?.dispose?.();}catch(_){}}}
  };
  translate.dispose=()=>model.dispose();
  return translate;
}

// Isolated staging: trace only known model pair names and fixed phase labels.
function lmpQaPairTrace(pair,phase){
  if(pair==="ja-en"||pair==="en-ko")prog("mt",0,"세션 진단 "+pair+" "+phase);
}
async function loadMt(pair, offline=true) {
  pair = resolvePair(pair);
  if (mt[pair]) {lmpQaPairTrace(pair,"pipeline-hit");return mt[pair];}
  lmpQaPairTrace(pair,"pipeline-miss");
  for(const key of Object.keys(mt)){
    lmpQaPairTrace(key,"dispose-start");
    try{await mt[key]?.dispose?.();}catch(_){lmpQaPairTrace(key,"dispose-error");}
    delete mt[key];
    lmpQaPairTrace(key,"dispose-done");
  }
  if(asr){try{await asr.dispose();}catch(_){}asr=null;asrKey="";}
  if(mangaDirect){try{await mangaDirect.dispose();}catch(_){}mangaDirect=null;}
  const id = MT[pair];
  if (!id) throw new Error("지원하지 않는 번역: " + pair);
  lmpSetModelMode(offline);
  await checkMtJson(id,offline);
  lmpQaPairTrace(pair,"model-metadata-ready");
  const heavy = KO_HEAVY.has(pair);
  const opts = {
    local_files_only: !!offline,
    dtype: "q8",
    progress_callback: (p) => {
      const frac = p && typeof p.progress === "number" ? p.progress : 0;
      const name = (p && (p.file || p.name)) || "";
      const total = p && (p.total || p.size);
      if (total && total > 400 * 1024 * 1024) throw new Error("번역 모델이 너무 커서 받지 않았어요");
      prog("mt", frac, name ? ("번역 모델: " + String(name).split("/").pop()) : (pair + " 번역 모델"));
    },
  };
  lmpQaPairTrace(pair,"pipeline-init");
  if(pair==="en-ko"){mt[pair]=await loadKoTranslator(id,opts,offline);lmpQaPairTrace(pair,"pipeline-ready");return mt[pair];}
  try {
    const device = asrDevice === "webgpu" && !heavy ? "webgpu" : "wasm";
    mt[pair] = await pipeline("translation", id, { ...opts, device });
    lmpQaPairTrace(pair,"pipeline-ready");
    return mt[pair];
  } catch (e) {
    const msg = (e && e.message) || String(e);
    if (/너무 커서|JSON|parse|hex digits/i.test(msg) || heavy) throw Error(pair+" 모델 로딩: "+msg);
    lmpQaPairTrace(pair,"pipeline-retry");
    mt[pair] = await pipeline("translation", id, { ...opts, device: "wasm" });
    lmpQaPairTrace(pair,"pipeline-ready");
    return mt[pair];
  }
}

function chunksToCues(out, offset) {
  offset = offset || 0;
  const chunks = (out && out.chunks) || [];
  const cues = [];
  if (chunks.length) {
    for (const c of chunks) {
      const ts = c.timestamp || [0, 0];
      const start = Math.max(0, (Number(ts[0]) || 0) + offset);
      let end = Number(ts[1]);
      if (!isFinite(end)) end = (Number(ts[0]) || 0) + 2;
      end = end + offset;
      if (end <= start) end = start + 2;
      // Never sanitize text.
      const text = String(c.text || "").replace(/\s+/g, " ").trim();
      if (text) cues.push({ start, end, text });
    }
  } else if (out && out.text && String(out.text).trim()) {
    cues.push({ start: offset, end: offset + 2, text: String(out.text).trim() });
  }
  const merged = [];
  for (const c of cues) {
    const prev = merged[merged.length - 1];
    if (prev && c.start - prev.end < 0.12 && (prev.text + " " + c.text).length < 90) {
      prev.end = Math.max(prev.end, c.end);
      prev.text = (prev.text + " " + c.text).replace(/\s+/g, " ").trim();
    } else merged.push({ ...c });
  }
  for (const c of merged) {
    c.text = c.text.replace(/\b(.{2,20}?)(?:\s+\1){3,}\b/g, "$1").replace(/\s+/g, " ").trim();
  }
  return merged;
}

function slicePcm(audio, sampleRate, start, dur) {
  const a0 = Math.max(0, Math.floor(start * sampleRate));
  const a1 = Math.min(audio.length, Math.floor((start + dur) * sampleRate));
  if (a1 <= a0) return null;
  return audio.subarray(a0, a1);
}


/* Acoustic language ID: Transformers.js 3.7.2 defaults to English without language.
   Decode one token from SOT, restricting the first generated token to language IDs. */
async function acousticLanguage(audio,tier){
 const pipe=await loadAsr(tier);
 const model=pipe.model, config=model._prepare_generation_config(null,{});
 const map=config.lang_to_id||{};
 const allowed=new Set(Object.values(map).map(Number));
 const vocab=Number(model.config.vocab_size),sot=Number(config.decoder_start_token_id);
 if(!allowed.size||!Number.isFinite(vocab)||!Number.isFinite(sot))throw Error("음성 언어 판별을 지원하지 않는 모델");
 const blocked=Array.from({length:vocab},(_,i)=>i).filter(i=>!allowed.has(i));
 const sample=audio.subarray(0,Math.min(audio.length,16000*24));
 const features=await pipe.processor(sample);
 try {
  const out=await model.generate({inputs:features.input_features,decoder_input_ids:[sot],max_new_tokens:1,do_sample:false,num_beams:1,return_timestamps:false,return_token_timestamps:false,return_dict_in_generate:false,begin_suppress_tokens:blocked,forced_eos_token_id:null});
  const seq=(out.sequences||out).tolist()[0];
  const id=Number(seq[seq.length-1]);
  const token=Object.keys(map).find(k=>Number(map[k])===id);
  const lang=token&&token.match(/^<\|([a-z]+)\|>$/);
  if(!lang||seq.length<2)throw Error("입력 언어 판별 실패 · 원어를 직접 선택하세요");
  return lang[1];
 }finally{try{features.input_features.dispose();}catch(_){}}
}

async function transcribeFull(audio, sampleRate, language, task, tier, vocab) {
  cancelled = false;
  const pipe = await loadAsr(tier);
  if (cancelled) throw new Error("cancelled");
  prog("asr", 5, "음성을 받아적는 중");
  if(!language||language==="auto")language=await acousticLanguage(audio,tier);
  const opts = asrGenerateOpts(language, vocab);
  opts.task = task === "translate" ? "translate" : "transcribe";
  if (language && language !== "auto") opts.language = language;
  const out = await pipe(audio, opts);
  if (cancelled) throw new Error("cancelled");
  return chunksToCues(out, 0);
}

async function transcribeProgressive(audio, sampleRate, language, task, tier, vocab, kind) {
  cancelled = false;
  await loadAsr(tier);
  if (cancelled) throw new Error("cancelled");
  if(!language||language==="auto")language=await acousticLanguage(audio,tier);
  const dur = audio.length / (sampleRate || 16000);
  const win = 20, hop = 16;
  const all = [];
  let i = 0, t = 0;
  const n = Math.max(1, Math.ceil(Math.max(0, dur - 0.2) / hop));
  while (t < dur - 0.15) {
    if (cancelled) throw new Error("cancelled");
    const sl = slicePcm(audio, sampleRate, t, Math.min(win, dur - t + 0.05));
    if (!sl || sl.length < sampleRate * 0.2) break;
    prog("asr", Math.round(((i + 1) / n) * 100), `${(t).toFixed(0)}초부터 받아적는 중`, { chunk: i, of: n });
    const opts = asrGenerateOpts(language, vocab);
    opts.task = task === "translate" ? "translate" : "transcribe";
    if (language && language !== "auto") opts.language = language;
    const out = await asr(sl, opts);
    const cues = chunksToCues(out, t);
    for (const c of cues) all.push(c);
    self.postMessage({ type: "chunk", kind: kind || "orig", cues, t, dur, done: false });
    i++; t += hop;
  }
  // merge overlaps
  all.sort((a, b) => a.start - b.start);
  const merged = [];
  for (const c of all) {
    const prev = merged[merged.length - 1];
    if (prev && c.start < prev.end - 0.3 && similar(prev.text, c.text)) {
      prev.end = Math.max(prev.end, c.end);
    } else if (prev && c.start < prev.end && c.start >= prev.start) {
      if (c.end > prev.end) prev.end = c.end;
      if (c.text.length > prev.text.length + 8) prev.text = c.text;
    } else merged.push({ ...c });
  }
  return merged;
}

function similar(a, b) {
  a = String(a || ""); b = String(b || "");
  if (!a || !b) return false;
  if (a === b) return true;
  return a.includes(b) || b.includes(a);
}

async function translateCues(cues, pair) {
  cancelled = false;
  const pipe = await loadMt(pair);
  const out = [];
  const n = cues.length || 1;
  const memo=new Map();
  for (let i = 0; i < cues.length; i++) {
    if (cancelled) throw new Error("cancelled");
    prog("mt", Math.round(((i + 1) / n) * 100), `${i + 1}/${cues.length} 줄 번역`);
    const src = String(cues[i].text||"").trim();
    if(!src)continue;
    let text=memo.get(src);
    if(text===undefined){
      try {
        const r=await pipe(src,{max_new_tokens:160});
        const item=Array.isArray(r)?r[0]:r;
        text=String(item?.translation_text||item?.text||"").trim();
        if(!text||(pair==="en-ko"&&!goodKorean(text)))throw Error("유효한 번역 결과 없음");
        memo.set(src,text);
      }catch(e){throw Error("번역 추론 실패: "+(e.message||e));}
    }
    if(cancelled)throw Error("cancelled");
    out.push({start:cues[i].start,end:cues[i].end,text});
  }
  return out;
}

async function translateTexts(texts, pair, offline=true) {
  let pipe;
  try{pipe=await loadMt(pair,offline);}catch(e){throw Error(pair+" 번역 모델: "+(e.message||e));}
  lmpQaPairTrace(pair,"inference-start");
  const out = [];
  const translated = new Map();
  for (let i = 0; i < texts.length; i++) {
    if (cancelled) throw new Error("cancelled");
    const src = String(texts[i] || "");
    if (translated.has(src)) { out.push(translated.get(src)); continue; }
    let text = src;
    try {
      const r = await pipe(src, { max_new_tokens: 160 });
      const item = Array.isArray(r) ? r[0] : r;
      text = (item && (item.translation_text || item.text)) || src;
      if (item && (item.translation_text || item.text)) translated.set(src, String(text).trim() || src);
    } catch (e) { throw Error("번역 추론 실패: "+(e.message||e)); }
    out.push(String(text).trim() || src);
  }
  lmpQaPairTrace(pair,"inference-done");
  return out;
}


const MANGA_DIRECT_ID="Xenova/m2m100_418M";
let mangaDirect=null;
function goodKorean(s){
  s=String(s||"").trim();
  const hangul=(s.match(/[가-힣]/g)||[]).length, letters=(s.match(/[\p{L}]/gu)||[]).length;
  return hangul>0 && hangul>=letters*.55 && !/<unk>|�/.test(s);
}
async function loadMangaDirect(){
  if(mangaDirect)return mangaDirect;
  await checkMtJson(MANGA_DIRECT_ID,true);
  const previous={local:env.allowLocalModels,remote:env.allowRemoteModels};
  let p;
  try{env.allowLocalModels=true;env.allowRemoteModels=false;p=await pipeline("translation",MANGA_DIRECT_ID,{dtype:"q8",device:"wasm",local_files_only:true,progress_callback:m=>prog("mt",Number(m.progress)||0,"직접 번역 모델 "+String(m.file||m.status||""))});}finally{env.allowLocalModels=previous.local;env.allowRemoteModels=previous.remote;}
  try{
    const sample=await p("こんにちは。ありがとう。",{src_lang:"ja",tgt_lang:"ko",max_new_tokens:24,num_beams:1,do_sample:false});
    const s=sample?.[0]?.translation_text||"";
    if(!goodKorean(s))throw Error("일본어→한국어 기본문장 검사 실패");
    mangaDirect=p;return p;
  }catch(e){try{await p.dispose();}catch(_){}throw e;}
}
async function translateMangaDirect(texts,src){
  const pipe=await loadMangaDirect(),out=[];
  const translated = new Map();
  for(let i=0;i<texts.length;i++){
    if(cancelled)throw Error("cancelled");
    prog("mt",100*i/Math.max(1,texts.length),(i+1)+"/"+texts.length+" 말풍선 직접 번역");
    const input=String(texts[i]||"").trim();
    if (translated.has(input)) { out.push(translated.get(input)); continue; }
    try{
      const r=await pipe(input,{src_lang:src,tgt_lang:"ko",max_new_tokens:Math.min(72,Math.max(20,input.length*2)),num_beams:1,do_sample:false});
      const s=r?.[0]?.translation_text||"";
      const result = goodKorean(s) ? s.trim() : null;
      if (result) translated.set(input, result);
      out.push(result);
    }catch(e){throw Error("직접 번역 추론: "+String(e.message||e));}
  }
  return out;
}

self.onmessage = async (ev) => {
  const m = ev.data || {};
  try {
    if (m.type === "cancel") { cancelled = true; return; }
    if (m.type === "info") {
      self.postMessage({ type: "info", device: await devicePref(), asr: ASR, mt: MT });
      return;
    }
    if (m.type === "warmup") {
      await loadAsr(m.tier || "accurate", m.offline!==false);
      self.postMessage({ type: "ready", device: asrDevice, model: (ASR[m.tier || "accurate"] || ASR.accurate).id });
      return;
    }
    if (m.type === "verify") {
      const prev = env.allowRemoteModels, prevLocal=env.allowLocalModels;
      try {
        if (m.kind === "asr") await loadAsr(m.tier || "fast", true);
        else if (m.kind === "mt") {
          const pair=resolvePair(m.pair),pipe=await loadMt(pair,true);
          if(pair==="en-ko"){
            for(const sample of ["Hello.","Thank you.","Where are you going?"]){
              const r=await pipe(sample,{max_new_tokens:48});
              if(!goodKorean(r?.[0]?.translation_text))throw Error("한국어 실제 문장 추론 검사 실패");
            }
          }
        }
        self.postMessage({ type: "verified", ok: true, id: m.id || m.tier || m.pair });
      } catch (e) {
        self.postMessage({ type: "verified", ok: false, id: m.id || m.tier || m.pair, message: (e && e.message) || String(e) });
      } finally {
        env.allowRemoteModels = prev;env.allowLocalModels=prevLocal;
      }
      return;
    }
    if (m.type === "language") { cancelled=false;const language=await acousticLanguage(m.audio,m.tier||"balanced");self.postMessage({type:"language",language});return; }
    if (m.type === "transcribe") {
      cancelled = false;
      const off = Number(m.offset) || 0;
      let cues;
      if (m.progressive) {
        cues = await transcribeProgressive(m.audio, m.sampleRate || 16000, m.language || "auto", m.task || "transcribe", m.tier || "accurate", m.vocab || "", m.kind || "orig");
        if (off) cues = cues.map((c) => ({ start: c.start + off, end: c.end + off, text: c.text }));
      } else {
        cues = await transcribeFull(m.audio, m.sampleRate || 16000, m.language || "auto", m.task || "transcribe", m.tier || "accurate", m.vocab || "");
        if (off) cues = cues.map((c) => ({ start: c.start + off, end: c.end + off, text: c.text }));
      }
      self.postMessage({ type: "cues", kind: m.kind || "orig", cues, device: asrDevice, model: (ASR[m.tier || "accurate"] || ASR.accurate).id, offset: off });
      return;
    }
    if (m.type === "translate") {
      cancelled = false;
      const cues = await translateCues(m.cues || [], resolvePair(m.pair || m.kind));
      self.postMessage({ type: "cues", kind: m.kind || m.pair, cues });
      return;
    }
    if(m.type==="mangaVerify"){cancelled=false;await loadMangaDirect();self.postMessage({type:"verified",ok:true,id:"mt-manga-direct"});return;}
    if(m.type==="mangaDirect"){cancelled=false;const texts=await translateMangaDirect(m.texts||[],m.src||"ja");self.postMessage({type:"texts",texts});return;}
    if (m.type === "translateTexts") {
      cancelled = false;
      const texts = await translateTexts(m.texts || [], resolvePair(m.pair || m.kind), m.offline!==false || self.navigator?.onLine===false);
      self.postMessage({ type: "texts", kind: m.kind || m.pair, texts });
      return;
    }
  } catch (e) {
    const msg = (e && e.message) || String(e);
    if (msg === "cancelled") self.postMessage({ type: "cancelled" });
    else self.postMessage({ type: "error", message: msg });
  }
};

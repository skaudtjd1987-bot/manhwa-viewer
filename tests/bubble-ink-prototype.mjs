// QA-only: no application renderer imports this prototype.
const KO_SYSTEM = '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';
const FALLBACK = Object.freeze({weight:400, confidence:0, ink:"#17171a", family:KO_SYSTEM});
export function inkStyle(raster, box) {
  if (box.confirmed !== true) return null;
  if (!raster) return FALLBACK;
  const {data,width:W,height:H}=raster;
  const left=Math.max(0,Math.floor(box.x*W)), top=Math.max(0,Math.floor(box.y*H));
  const right=Math.min(W,Math.ceil((box.x+box.w)*W)), bottom=Math.min(H,Math.ceil((box.y+box.h)*H));
  const w=right-left,h=bottom-top;
  if(w<15||h<15) return FALLBACK;
  const hist=new Uint32Array(256), lum=new Uint8Array(w*h);
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const p=((j+top)*W+i+left)*4,l=Math.round(.213*data[p]+.715*data[p+1]+.072*data[p+2]);
    lum[j*w+i]=l;hist[l]++;
  }
  const quantile=q=>{let n=0;for(let i=0;i<256;i++){n+=hist[i];if(n>=q*lum.length)return i;}return 255;};
  const dark=quantile(.08), paper=quantile(.85);
  if(paper<174||paper-dark<65)return FALLBACK;
  const cut=dark+.42*(paper-dark);
  let area=0,edge=0,minX=w,maxX=0,minY=h,maxY=0;
  for(let j=1;j<h-1;j++)for(let i=1;i<w-1;i++){
    const p=j*w+i;if(lum[p]>=cut)continue;
    area++;edge+=(lum[p-w]>=cut)+(lum[p+w]>=cut)+(lum[p-1]>=cut)+(lum[p+1]>=cut);
    minX=Math.min(i,minX);maxX=Math.max(i,maxX);minY=Math.min(j,minY);maxY=Math.max(j,maxY);
  }
  const fraction=area/lum.length,cross=box.dir==="v"?maxX-minX+1:maxY-minY+1;
  if(fraction<.04||fraction>.55||edge<50||cross<9)return FALLBACK;
  const stroke=2*area/edge/cross;
  const gray=Math.max(18,Math.min(64,dark)).toString(16).padStart(2,"0");
  return {weight:stroke>=.105?700:400, confidence:Math.min(1,(paper-dark)/190), ink:"#"+gray.repeat(3),family:KO_SYSTEM};
}
export function imageInkSampler(canvasFactory=()=>document.createElement("canvas")){
  const cache=new WeakMap();
  return (image,box)=>{
    if(box.confirmed!==true)return null;
    const w=image.naturalWidth||image.width,h=image.naturalHeight||image.height;
    if(!w||!h)return FALLBACK;
    const key=image.currentSrc||image.src||"";
    let cached=cache.get(image);
    if(!cached||cached.key!==key){
      const scale=Math.min(1,512/Math.max(w,h)), c=canvasFactory();
      c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
      try{const x=c.getContext("2d",{willReadFrequently:true});x.drawImage(image,0,0,c.width,c.height);cached={key,raster:x.getImageData(0,0,c.width,c.height)};}
      catch(_){cached={key,raster:null};}
      finally{c.width=1;c.height=1;}
      cache.set(image,cached);
    }
    return inkStyle(cached.raster,box);
  };
}
export function styleExistingOverlay(element,text,style,confidenceFloor=.45){
  if(!style)return false;
  const chosen=style.confidence>=confidenceFloor?style:FALLBACK;
  element.textContent=text;
  element.style.fontFamily=chosen.family;
  element.style.fontWeight=String(chosen.weight);
  element.style.color=chosen.ink;
  // Target text still wraps horizontally in the existing bubble; source OCR
  // direction is a sampling hint, never a command to stack Korean glyphs.
  element.style.overflowWrap="anywhere";
  return true;
}

// 미리보기 iframe 문서 만들기 (브라우저 전용). ai365 rhBuildDoc · rhRuntime 이식:
// srcdoc = 우리 머리(CSP meta 맨 앞 · 앱 테마 색 변수 · Chart.js 인라인 · 데이터 JSON · 런타임 DS) + 모델이 쓴 문서(doctype 만 뺌).
// iframe 은 sandbox="allow-scripts"(allow-same-origin 없음) — 로그인 정보·앱 데이터에 접근 못 하고, CSP 로 외부 요청도 막힘.
import type { Source } from "./types";

export const CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; " +
  "media-src 'none'; object-src 'none'; child-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; manifest-src 'none'";
export const SANDBOX = "allow-scripts";

/** 앱 테마 색 → iframe 안 변수 (어두운/밝은 화면 그대로) */
const THEME_MAP: [string, string][] = [
  ["--bg", "--bg-base"],
  ["--surface", "--bg-surface"],
  ["--surface2", "--bg-elevated"],
  ["--text", "--text-primary"],
  ["--text2", "--text-secondary"],
  ["--text3", "--text-tertiary"],
  ["--border", "--border-subtle"],
  ["--accent", "--accent"],
  ["--up", "--up"],
  ["--down", "--down"],
  ["--up-bg", "--up-bg"],
  ["--down-bg", "--down-bg"],
];
export type Theme = Record<string, string>;
export function readTheme(): Theme {
  const cs = getComputedStyle(document.documentElement);
  return Object.fromEntries(THEME_MAP.map(([to, from]) => [to, cs.getPropertyValue(from).trim()]));
}

// 기본 글꼴 Pretendard — iframe 은 외부 글꼴을 못 받으니(CSP) 부모가 woff2 를 받아 넘기고, 안에서 FontFace 로 등록한다
const FONT = 'Pretendard,"Pretendard Variable",-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif';
const FONT_FILES: [number, string][] = [
  [400, "/fonts/pretendard/Pretendard-Regular.subset.woff2"],
  [600, "/fonts/pretendard/Pretendard-SemiBold.subset.woff2"],
  [700, "/fonts/pretendard/Pretendard-Bold.subset.woff2"],
];
export type FontData = { weight: number; data: ArrayBuffer }[];
let fontsP: Promise<FontData> | null = null;
/** Pretendard woff2 3가지 굵기 (한 번만 받아 둠, 실패하면 빈 목록 — 기본 글꼴로) */
export function loadFonts(): Promise<FontData> {
  if (!fontsP) {
    fontsP = Promise.all(
      FONT_FILES.map(([weight, url]) =>
        fetch(url)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
          .then((data) => ({ weight, data }))
      )
    ).catch(() => {
      fontsP = null;
      return [];
    });
  }
  return fontsP;
}
/** 내려받기용: 글꼴을 data: 주소로 문서 안에 넣는 @font-face */
export function fontCss(fonts: FontData): string {
  return fonts
    .map((f) => {
      let bin = "";
      const bytes = new Uint8Array(f.data);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return `@font-face{font-family:Pretendard;font-weight:${f.weight};font-display:swap;src:url(data:font/woff2;base64,${btoa(bin)}) format("woff2")}`;
    })
    .join("");
}
const safeCss = (v: string) => v.replace(/[;{}<>]/g, "");
const baseCss = (t: Theme) =>
  `:root{${Object.entries(t)
    .map(([k, v]) => `${k}:${safeCss(v)}`)
    .join(";")}}*,*::before,*::after{box-sizing:border-box;min-width:0}html,body{margin:0}canvas{max-width:100%}body{font-family:${FONT};background:var(--bg);color:var(--text);-webkit-font-smoothing:antialiased;word-break:keep-all}`;

/** <script> 안에 넣어도 안전한 JSON */
const safeJson = (v: unknown) =>
  JSON.stringify(v ?? null)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(new RegExp(String.fromCharCode(0x2028), "g"), "\\u2028")
    .replace(new RegExp(String.fromCharCode(0x2029), "g"), "\\u2029");
const stripDoctype = (html: string) => (html ?? "").replace(/^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i, "");

export interface FrameData {
  title: string;
  sources: Pick<Source, "id" | "label" | "columns" | "rows" | "types" | "basDd" | "fetchedAt">[];
}
export const frameData = (title: string, sources: Source[]): FrameData => ({
  title,
  sources: sources.map((s) => ({ id: s.id, label: s.label, columns: s.columns, rows: s.rows, types: s.types, basDd: s.basDd, fetchedAt: s.fetchedAt })),
});

// iframe 안 런타임 DS (평범한 ES5 글 — 바깥 변수를 쓰지 않는다). 밖으로 나가는 API 는 지운다(CSP 가 주된 벽, 이건 보조).
const RUNTIME = `(function(){'use strict';
var W=window,D=document,inFrame=W.parent!==W,ready=false,A={},cache={},renders=[],charts=[];
['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','WebSocket','EventSource','Worker','SharedWorker','XMLHttpRequest','fetch','BroadcastChannel','WebTransport'].forEach(function(k){try{Object.defineProperty(W,k,{value:undefined,writable:false,configurable:false});}catch(e){}});
try{Object.defineProperty(W.navigator,'sendBeacon',{value:function(){return false;}});}catch(e){}
function post(m){if(inFrame){try{W.parent.postMessage(m,'*');}catch(e){}}}
function setData(d){d=d||{};A.title=String(d.title||'');A.sources={};A._order=[];cache={};(d.sources||[]).forEach(function(s){if(s&&s.id){A.sources[s.id]=s;A._order.push(s.id);}});}
var node=D.getElementById('ds-data');try{setData(JSON.parse(node?node.textContent:'{}'));}catch(e){setData({});}
A.ids=function(){return A._order.slice();};
A.source=function(id){return A.sources[id||A._order[0]]||null;};
A.rows=function(id){var key=id||A._order[0],s=A.sources[key];if(!s)return[];if(!cache[key])cache[key]=(s.rows||[]).map(function(r){var o={};(s.columns||[]).forEach(function(c,i){o[c]=r[i];});return o;});return cache[key].slice();};
A.num=function(v){if(typeof v==='number')return isFinite(v)?v:null;if(v===null||v===undefined||typeof v==='boolean')return null;var s=String(v).replace(/,/g,'').trim();if(s.slice(-1)==='%')s=s.slice(0,-1).trim();if(!s)return null;var n=Number(s);return isFinite(n)?n:null;};
function vals(rows,col){var out=[];(rows||[]).forEach(function(r){var n=A.num(r!==null&&typeof r==='object'?r[col]:r);if(n!==null)out.push(n);});return out;}
A.sum=function(rows,col){return vals(rows,col).reduce(function(a,b){return a+b;},0);};
A.avg=function(rows,col){var v=vals(rows,col);return v.length?v.reduce(function(a,b){return a+b;},0)/v.length:null;};
A.min=function(rows,col){var v=vals(rows,col);return v.length?Math.min.apply(null,v):null;};
A.max=function(rows,col){var v=vals(rows,col);return v.length?Math.max.apply(null,v):null;};
A.count=function(rows,col){if(col===undefined)return(rows||[]).length;return(rows||[]).filter(function(r){return r&&r[col]!==null&&r[col]!==undefined&&r[col]!=='';}).length;};
A.group=function(rows,by,col,agg){var how=agg||'sum',order=[],map={};(rows||[]).forEach(function(r){var k=(r[by]===null||r[by]===undefined)?'':String(r[by]);if(!map[k]){map[k]=[];order.push(k);}map[k].push(r);});return order.map(function(k){var g=map[k],value=how==='count'?(col?A.count(g,col):g.length):((A[how]&&how!=='group')?A[how](g,col):A.sum(g,col));return{key:k,value:value,rows:g};});};
A.fmt=function(n,o){o=o||{};var x=typeof n==='number'?n:A.num(n),d=o.digits;if(x===null||x===undefined||!isFinite(x))return'-';var abs=Math.abs(x),txt,opt=function(dd,def){return{minimumFractionDigits:dd===undefined?0:dd,maximumFractionDigits:dd===undefined?def:dd};};
if(o.compact&&abs>=1e12)txt=(abs/1e12).toLocaleString('ko-KR',opt(d,1))+'조';else if(o.compact&&abs>=1e8)txt=(abs/1e8).toLocaleString('ko-KR',opt(d,1))+'억';else if(o.compact&&abs>=1e4)txt=(abs/1e4).toLocaleString('ko-KR',opt(d,1))+'만';else txt=abs.toLocaleString('ko-KR',opt(d,Number.isInteger(abs)?0:(abs<10?2:1)));
return(x<0?(o.sign?'−':'-'):(o.sign&&x>0?'+':''))+txt+(o.unit||'');};
A.pct=function(a,b,digits){var x=A.num(a),y=A.num(b);if(x===null||!y)return'-';return A.fmt(x/y*100,{digits:digits===undefined?1:digits})+'%';};
A.dd=function(s){s=String(s||'').replace(/[^0-9]/g,'');return s.length>=8?Number(s.slice(4,6))+'/'+Number(s.slice(6,8)):s;};
A.esc=function(s){return String(s===null||s===undefined?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
var cs=getComputedStyle(D.documentElement),cv=function(k,def){var v=cs.getPropertyValue(k).trim();return v||def;};
A.up=cv('--up','#f04452');A.down=cv('--down','#3182f6');
A.tone=function(n){var x=A.num(n);return x>0?A.up:(x<0?A.down:cv('--text2','#8b95a1'));};
A.colors=[cv('--accent','#3182f6'),'#f5a623','#2bc48a','#b084f5','#f26bb2','#4dc8e0'];
A.chart=function(target,config){var el=typeof target==='string'?D.getElementById(target):target;if(!el||!W.Chart)return null;var old=W.Chart.getChart?W.Chart.getChart(el):null;if(old)old.destroy();var c=new W.Chart(el,config);charts.push(c);return c;};
function run(fn){try{fn();}catch(e){post({type:'ds-error',message:String((e&&e.message)||e).slice(0,300)});}}
A.render=function(fn){if(typeof fn!=='function')return;renders.push(fn);if(ready)run(fn);};
W.DS=A;
if(W.Chart&&W.Chart.defaults){W.Chart.defaults.font.family='Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif';W.Chart.defaults.color=cv('--text2','#8b95a1');W.Chart.defaults.borderColor=cv('--border','#2a2e37');}
W.addEventListener('error',function(e){post({type:'ds-error',message:String((e&&e.message)||'error').slice(0,300)});});
W.addEventListener('unhandledrejection',function(e){post({type:'ds-error',message:String((e&&e.reason&&e.reason.message)||(e&&e.reason)||'error').slice(0,300)});});
D.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a,area,[href]'):null;if(!a)return;var v=String(a.getAttribute('href')||'');if(v.charAt(0)!=='#')e.preventDefault();},true);
function loadFonts(list){if(!W.FontFace||!D.fonts)return;var jobs=[];(list||[]).forEach(function(f){try{var face=new W.FontFace('Pretendard',f.data,{weight:String(f.weight||400),style:'normal'});D.fonts.add(face);jobs.push(face.load());}catch(e){}});Promise.all(jobs).then(function(){charts.forEach(function(c){try{c.update('none');}catch(e){}});},function(){});}
W.addEventListener('message',function(e){if(!inFrame||e.source!==W.parent)return;var m=e.data||{};if(m.type==='ds-fonts'){loadFonts(m.fonts);return;}if(m.type==='ds-data'){setData(m.data);if(!renders.length){post({type:'ds-norender'});return;}charts.forEach(function(c){try{c.destroy();}catch(err){}});charts=[];renders.forEach(run);post({type:'ds-rendered'});}});
D.addEventListener('DOMContentLoaded',function(){ready=true;renders.slice().forEach(run);post({type:'ds-ready',render:renders.length>0});});
})();`;

let chartText: Promise<string> | null = null;
/** Chart.js 글 (한 번만 받아 둠) */
export function loadChartJs(): Promise<string> {
  if (!chartText) {
    chartText = fetch("/vendor/chart.umd.min.js")
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .catch((e) => {
        chartText = null;
        throw e;
      });
  }
  return chartText;
}

/** 완성 문서 */
export function buildDoc(html: string, data: FrameData, theme: Theme, chartJs: string, embeddedFonts = ""): string {
  const chart = chartJs.replace(/\/\/# sourceMappingURL=\S*\s*$/, "").replace(/<\/script/gi, "<\\/script");
  return (
    '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="${CSP}">` +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    (embeddedFonts ? `<style>${embeddedFonts}</style>` : "") +
    `<style>${baseCss(theme)}</style>` +
    (chart ? `<script>${chart}</script>` : "") +
    `<script type="application/json" id="ds-data">${safeJson(data)}</script>` +
    `<script>${RUNTIME}</script>` +
    stripDoctype(html)
  );
}

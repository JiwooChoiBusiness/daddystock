// 리포트 HTML 다루기 (순수 함수 — 시험 대상). ai365 report_html.py 를 옮김:
// 모델 출력 해석(문서 전체 / SEARCH·REPLACE 블록), 블록 적용, 숫자 검사(데이터 숫자를 HTML 에 직접 쓰면 잡음), 안전 검사·정리, 데이터 설명.
// 실행 격리의 주된 벽은 화면 쪽(sandbox iframe, allow-same-origin 없음 + 맨 앞 CSP). 여기 정리는 보조.
import { DEFAULT_TITLE, type Source, type TraceEntry } from "./types";

// ───────── 모델 출력 해석 ─────────

const BLOCK_OPEN = /^[ \t]*<{5,9}[ \t]*SEARCH/;
const BLOCK_MID = /^[ \t]*={5,9}[ \t]*$/;
const BLOCK_CLOSE = /^[ \t]*>{5,9}[ \t]*REPLACE/;
const SUMMARY = /<!--[ \t\r\n]{0,40}summary[ \t\r\n]{0,40}:([^>]{0,600}?)-->/i;
const CHANGE = /<!--[ \t\r\n]{0,40}change[ \t\r\n]{0,40}:([^>]{0,600}?)-->/i;
const DOC_START = /<!doctype\s+html|<html[\s>]/i;

function stripFences(text: string): string {
  let t = (text ?? "").trim();
  const m = /^```[a-zA-Z]*[ \t]*\r?\n/.exec(t);
  if (m) t = t.slice(m[0].length);
  const tail = t.trimEnd();
  return tail.endsWith("```") ? tail.slice(0, -3) : t;
}

export function parseBlocks(t: string): [string, string][] {
  const lines = t.split("\n");
  const out: [string, string][] = [];
  let i = 0;
  while (i < lines.length) {
    if (!BLOCK_OPEN.test(lines[i])) {
      i++;
      continue;
    }
    let j = i + 1;
    while (j < lines.length && !BLOCK_MID.test(lines[j])) j++;
    let k = j + 1;
    while (k < lines.length && !BLOCK_CLOSE.test(lines[k])) k++;
    if (k >= lines.length) break;
    out.push([lines.slice(i + 1, j).map((x) => x + "\n").join(""), lines.slice(j + 1, k).map((x) => x + "\n").join("")]);
    i = k + 1;
  }
  return out;
}

/** 흘려 받는 글이 무엇이 되어 가는지: edit(블록) · doc(문서 전체) · ''(아직 모름) */
export function detect(text: string): "edit" | "doc" | "" {
  if (text.includes("<<<<<<<")) return "edit";
  if (DOC_START.test(text)) return "doc";
  return text.length > 800 && text.includes("<") ? "doc" : "";
}

const note = (rx: RegExp, t: string) => {
  const m = rx.exec(t);
  return m ? m[1].replace(/\s+/g, " ").trim().slice(0, 300) : "";
};

export type Parsed =
  | { kind: "doc"; html: string; summary: string; change: string }
  | { kind: "edit"; blocks: [string, string][]; summary: string; change: string }
  | { kind: "bad"; summary: string; change: string };

export function parseOutput(text: string): Parsed {
  const t = stripFences(text);
  const summary = note(SUMMARY, t);
  const change = note(CHANGE, t);
  const blocks = parseBlocks(t);
  if (blocks.length) return { kind: "edit", blocks, summary, change };
  const strip = (s: string) => s.replace(new RegExp(SUMMARY.source, "gi"), "").replace(new RegExp(CHANGE.source, "gi"), "");
  const start = DOC_START.exec(t);
  if (start) {
    let doc = t.slice(start.index);
    const end = doc.toLowerCase().lastIndexOf("</html>");
    if (end >= 0) doc = doc.slice(0, end + "</html>".length);
    return { kind: "doc", html: repairSeams(strip(doc).trim()), summary, change };
  }
  const body = strip(t).trim();
  if (/<(?:body|div|section|main|h1|table|canvas)\b/i.test(body)) {
    return {
      kind: "doc",
      html: `<!DOCTYPE html>\n<html lang="ko">\n<head><meta charset="utf-8"></head>\n<body>\n${body}\n</body>\n</html>`,
      summary,
      change,
    };
  }
  return { kind: "bad", summary, change };
}

/** 스트림 이어쓰기 이음매에 여는 태그가 겹치면(<script><script>) 하나로 */
export function repairSeams(page: string): string {
  return (page ?? "").replace(/(<(script|style)\b[^>]{0,300}>)\s*(?:<\2\b[^>]{0,300}>\s*){1,8}/gi, "$1");
}

const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** SEARCH/REPLACE 블록 차례로 적용 — 그대로 찾고, 없으면 공백 차이 무시(첫 곳만). 반환: [새 HTML, 못 찾은 SEARCH 앞부분들] */
export function applyEdits(page: string, blocks: [string, string][]): [string, string[]] {
  let out = page ?? "";
  const failed: string[] = [];
  for (const [search, replace] of blocks) {
    const s = search.replace(/\n+$/, "");
    const r = replace.replace(/\n+$/, "");
    if (!s.trim()) {
      failed.push("(빈 SEARCH)");
      continue;
    }
    const i = out.indexOf(s);
    if (i >= 0) {
      out = out.slice(0, i) + r + out.slice(i + s.length);
      continue;
    }
    const words = s.split(/\s+/).filter(Boolean);
    const m = words.length ? new RegExp(words.map(escapeRx).join("\\s+")).exec(out) : null;
    if (m) {
      out = out.slice(0, m.index) + r.trim() + out.slice(m.index + m[0].length);
      continue;
    }
    failed.push(s.trim().replace(/\s+/g, " ").slice(0, 80));
  }
  return [out, failed];
}

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const unescapeHtml = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    }
    return ENT[e.toLowerCase()] ?? m;
  });

export function titleOf(page: string): string {
  const m = /<title[^>]{0,200}>([\s\S]{0,400}?)<\/title\s*>/i.exec(page ?? "");
  return m ? unescapeHtml(m[1]).replace(/\s+/g, " ").trim().slice(0, 120) : "";
}

/** 지금 화면을 짧게 — 제목들 · 차트 수 · 표 수 (계획 모델이 edit/rewrite 를 고르는 재료) */
export function outline(page: string): string {
  if (!page) return "(아직 없다: write_html 로 처음 만든다)";
  const heads: string[] = [];
  for (const m of page.matchAll(/<h([1-3])[^>]{0,200}>([\s\S]{0,400}?)<\/h\1\s*>/gi)) {
    const text = m[2].replace(/<[^<>]{0,500}>/g, " ").replace(/\s+/g, " ").trim();
    if (text) heads.push(text.slice(0, 40));
  }
  const canvases = (page.match(/<canvas\b/gi) ?? []).length;
  const tables = (page.match(/<table\b/gi) ?? []).length;
  return `HTML ${page.length.toLocaleString("en-US")}자 · 제목: ${heads.slice(0, 16).join(" / ") || "(없음)"} · 차트 캔버스 ${canvases}개 · 표 ${tables}개`;
}

// ───────── 데이터 설명 (모델에게) ─────────

const isDateCol = (c: string) => /날짜|일자|기준일|date|basDd|^dd$/i.test(c);
const fmt = (n: number) => (Number.isInteger(n) ? n.toLocaleString("en-US") : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));

export function colProfile(s: Source, col: string): string {
  const ci = s.columns.indexOf(col);
  const vals = s.rows.map((r) => r[ci]).filter((v) => v !== null && v !== "");
  if (isDateCol(col)) {
    const keys = [...new Set(vals.map(String))].sort();
    return `${col}([기간] 일 ${keys.length}개: ${keys[0] ?? ""}~${keys.at(-1) ?? ""})`;
  }
  if (s.types[col] === "number") {
    const nums = vals.map(Number).filter(Number.isFinite);
    return nums.length ? `${col}(숫자 ${fmt(Math.min(...nums))}~${fmt(Math.max(...nums))})` : `${col}(숫자)`;
  }
  const distinct: string[] = [];
  for (const v of vals) {
    const k = String(v);
    if (!distinct.includes(k)) distinct.push(k);
    if (distinct.length > 200) break;
  }
  return `${col}(글자 ${distinct.length}종: ${distinct.slice(0, 8).join(", ")}${distinct.length > 8 ? " …" : ""})`;
}

export function dataBrief(sources: Source[], samples = 3): string {
  if (!sources.length) return "(아직 데이터가 없다: 필요하면 데이터 도구로 조회한다)";
  const lines: string[] = [];
  for (const s of sources) {
    const meta = [`행 ${s.rows.length}개`, `도구 ${s.tool}`];
    if (s.basDd) meta.push(`기준일 ${s.basDd}`);
    if (s.fetchedAt) meta.push(`조회 ${s.fetchedAt.replace("T", " ").slice(0, 16)}`);
    lines.push(`${s.id} "${s.label}" · ${meta.join(" · ")}`);
    lines.push("  컬럼: " + s.columns.map((c) => colProfile(s, c)).join("; "));
    for (const r of s.rows.slice(0, samples)) {
      lines.push("  예: " + JSON.stringify(Object.fromEntries(s.columns.map((c, i) => [c, r[i]]))).slice(0, 400));
    }
  }
  return lines.join("\n");
}

// ───────── 숫자 검사: 데이터 숫자가 HTML 에 그대로 적혔나 ─────────

const NUM_TOKEN = /(?<![0-9A-Za-z_#.,\-])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![0-9A-Za-z_])/g;
const MAX_HITS = 10;
const numKey = (v: number, d: number) => Math.abs(Number(v.toFixed(d))).toFixed(d);
const sigDigits = (ip: string, frac: string) => (ip + frac).replace(/^0+/, "").replace(/0+$/, "").length;
const isIdCol = (c: string) => /코드|code|id$|번호/i.test(c);

function dataValues(sources: Source[]) {
  const every: Record<number, Map<string, string>> = { 0: new Map(), 1: new Map(), 2: new Map() };
  const aggs: Record<number, Map<string, string>> = { 0: new Map(), 1: new Map(), 2: new Map() };
  const add = (v: number, desc: string, agg = false) => {
    if (!Number.isFinite(v) || Math.abs(v) >= 1e15) return;
    for (const d of [0, 1, 2]) {
      const k = numKey(v, d);
      if (!every[d].has(k)) every[d].set(k, desc);
      if (agg && !aggs[d].has(k)) aggs[d].set(k, desc);
    }
  };
  for (const s of sources) {
    const nums = s.columns.filter((c) => s.types[c] === "number" && !isDateCol(c) && !isIdCol(c)).slice(0, 16);
    const texts = s.columns.filter((c) => !nums.includes(c) && s.types[c] !== "number" && !isDateCol(c)).slice(0, 16);
    for (const c of nums) {
      const ci = s.columns.indexOf(c);
      const vals = s.rows.map((r) => (typeof r[ci] === "number" ? (r[ci] as number) : Number(r[ci]))).filter((x) => Number.isFinite(x));
      for (const v of vals) add(v, `${c} 값`);
      if (vals.length) {
        const sum = vals.reduce((a, b) => a + b, 0);
        add(sum, `${c} 합계`, true);
        add(sum / vals.length, `${c} 평균`, true);
        add(Math.max(...vals), `${c} 최댓값`, true);
        add(Math.min(...vals), `${c} 최솟값`, true);
      }
      for (const t of texts) {
        const ti = s.columns.indexOf(t);
        const groups = new Map<string, number>();
        for (const r of s.rows) {
          const x = Number(r[ci]);
          if (r[ci] !== null && Number.isFinite(x)) groups.set(String(r[ti]), (groups.get(String(r[ti])) ?? 0) + x);
        }
        if (groups.size > 1 && groups.size <= 50) for (const [k, v] of groups) add(v, `${t}=${k} 의 ${c} 합계`, true);
      }
    }
  }
  return { every, aggs };
}

const SCRIPT_RX = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi;

/** HTML 에 그대로 적힌 데이터 숫자 [(적힌 글자, 무엇과 같은가)] — 최대 10개 */
export function numberHits(page: string, sources: Source[]): [string, string][] {
  if (!page || !sources.length) return [];
  const { every, aggs } = dataValues(sources);
  const hits: [string, string][] = [];
  const seen = new Set<string>();
  const scan = (text: string, visible: boolean) => {
    for (const m of text.matchAll(NUM_TOKEN)) {
      const token = m[0];
      const ip = m[1].replace(/,/g, "");
      const frac = m[2] ?? "";
      if (seen.has(token) || frac.length > 2 || ip.length > 15) continue;
      const n = Number(ip);
      if (!frac && ip.length === 4 && n >= 1900 && n <= 2100) continue; // 연도
      const d = frac.length;
      const key = Number(ip + (frac ? "." + frac : "")).toFixed(d);
      let desc: string | undefined;
      if (frac) {
        if (sigDigits(ip, frac) < (visible ? 2 : 3)) continue;
        desc = every[d].get(key);
      } else if (n >= 1000) {
        if (!visible && ip.replace(/0+$/, "").length < 3) continue;
        desc = visible || sigDigits(ip, "") >= 3 ? every[0].get(key) : undefined;
      } else if (visible && n >= 100) {
        desc = aggs[0].get(key);
      } else continue;
      if (desc) {
        seen.add(token);
        hits.push([token, desc]);
        if (hits.length >= MAX_HITS) return;
      }
    }
  };
  const scripts = [...page.matchAll(SCRIPT_RX)].map((m) => m[1]);
  const visible = unescapeHtml(
    page
      .replace(SCRIPT_RX, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]*>/g, " ")
  );
  scan(visible, true);
  if (hits.length < MAX_HITS) scan(scripts.join("\n"), false);
  return hits;
}

// ───────── 안전 검사 · 정리 ─────────

export const NAV = "페이지 이동(location)";
export const NET = "네트워크 기능(fetch 등)";
export const SVG_SCRIPT = "svg · math 안의 스크립트";
const ISSUE_TAGS = "외부 문서를 부르는 태그(link · iframe · object 등)";
const ISSUE_META = "http-equiv meta(새로고침 등)";
const ISSUE_URL = "외부 주소(http · //) 또는 javascript: 주소";
/** 한 번 고친 뒤에도 남으면 그 화면을 쓰지 않는 것 */
export const HARD_ISSUES = [NAV, NET, SVG_SCRIPT];

const LOCAL_LOCATION = /(?:^|(?<=[;{}(]))[ \t]*(?:let|const)[ \t]+location\b/gm;
const JS_RULES: [RegExp, string][] = [
  [/\b(?:window|self|top|parent|document|globalThis|frames|opener|defaultView)\s*(?:\.\s*|\[\s*['"`])location\b/, NAV],
  [/(?<![\w$.])(?:this\s*\.\s*)?location\s*(?:\.\s*(?:href|assign|replace|reload)\b|\[\s*['"`]|=(?!=))/, NAV],
  [/\b(?:window|self|top|parent|globalThis|frames)\s*\.\s*open\s*\(|(?<![\w$.])(?<!function )open\((?!\s*\))(?![^(){};]{0,80}\)\s*\{)/, NAV],
  [/\bnavigation\s*\.\s*(?:navigate|reload|traverseTo|back|forward)\s*\(/, NAV],
  [/\bcreateElement(?:NS)?\s*\([^)]{0,200}?['"`](?:a|area)['"`]\s*\)/, NAV],
  [/\bhttpEquiv\b|http-equiv\s*=\s*(?:["']\s*)?refresh/i, NAV],
  [/\b(?:fetch|XMLHttpRequest|WebSocket|EventSource|RTCPeerConnection|webkitRTCPeerConnection|sendBeacon|importScripts|SharedWorker)\b|\bnew\s+Worker\b/, NET],
  [/\b(?:localStorage|sessionStorage|indexedDB)\b|\bdocument\s*\.\s*cookie\b/, "저장소(localStorage 등)"],
  [/\beval\s*\(|\bnew\s+Function\s*\(/, "eval · new Function"],
  [/\b(?:alert|confirm|prompt)\s*\(/, "alert · confirm · prompt"],
  [/\bdocument\s*\.\s*(?:write|writeln)\s*\(/, "document.write"],
];
const DROP_TAG = /<\/?(?:link|base|frame|frameset|object|embed|applet|portal|param)\b[^>]*>/gi;
const IFRAME = /<iframe\b[\s\S]*?<\/iframe\s*>|<\/?iframe\b[^>]*>/gi;
const META_EQUIV = /<meta\b[^>]*http-equiv[^>]*>/gi;
const URL_ATTR = /(\s)(src|href|action|formaction|poster|background|xlink:href|data|srcset|ping|cite)(\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/gi;
const BAD_SCHEME = /^(?:https?:|ftp:|[/\\]{2}|javascript:|vbscript:|data:text\/html|data:application|data:image\/svg)/i;
const CSS_URL = /url\([ \t\n\f\r]*(?:["'][ \t\n\f\r]*)?(?:https?:|ftp:|[/\\]{2})[^)]{0,2048}\)/gi;
const CSS_IMPORT = /@import\b[^;{}<]{0,1024};?/gi;
const SVG_BLOCK = /<(svg|math)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;

const badUrl = (raw: string) => BAD_SCHEME.test(unescapeHtml(raw.replace(/^["']|["']$/g, "")).replace(/[\x00-\x20\x7f]+/g, ""));

/** 막히거나 쓰면 안 되는 기능 목록 (고쳐 쓰게 할 때 알려 줌) */
export function safetyIssues(page: string): string[] {
  const found = new Set<string>();
  const scripts = [...(page ?? "").matchAll(SCRIPT_RX)].map((m) => m[1]);
  const handlers = [...(page ?? "").matchAll(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi)].map((m) => unescapeHtml(m[1].slice(1, -1)));
  const code = [...scripts, ...handlers].join("\n").replace(LOCAL_LOCATION, "");
  for (const [rx, label] of JS_RULES) if (rx.test(code)) found.add(label);
  if (DROP_TAG.test(page) || /<iframe\b/i.test(page)) found.add(ISSUE_TAGS);
  DROP_TAG.lastIndex = 0;
  if (/<meta\b[^>]*http-equiv/i.test(page)) found.add(ISSUE_META);
  for (const m of page.matchAll(URL_ATTR)) if (badUrl(m[4])) found.add(ISSUE_URL);
  for (const m of page.matchAll(SVG_BLOCK)) if (/<script\b/i.test(m[0])) found.add(SVG_SCRIPT);
  return [...found];
}

/** 밖을 부르는 마크업 걷어 내기 (고정점까지) */
export function sanitize(page: string): string {
  let cur = page ?? "";
  for (let i = 0; i < 4; i++) {
    const next = cur
      .replace(IFRAME, "")
      .replace(DROP_TAG, "")
      .replace(META_EQUIV, "")
      .replace(URL_ATTR, (all, sp: string, name: string, eq: string, val: string) => (badUrl(val) ? `${sp}data-blocked-${name.replace(":", "-")}${eq}${val}` : all))
      .replace(CSS_URL, "none")
      .replace(CSS_IMPORT, "")
      .replace(SVG_BLOCK, (blk) => blk.replace(/<script\b[\s\S]*?(?:<\/script\s*>|$)/gi, ""));
    if (next === cur) break;
    cur = next;
  }
  return cur;
}

// ───────── 실행 내역 · 버전 이름 ─────────

export const TOOL_LABEL: Record<string, string> = {
  query_data: "데이터 조회",
  write_html: "HTML 작성",
  edit_html: "HTML 수정",
  rewrite_html: "HTML 다시 쓰기",
  check_html: "숫자 · 안전 검사",
  fix_html: "검사 결과 고침",
  rename_report: "제목 변경",
};
const TOOL_GROUP: Record<string, string> = { query_data: "데이터", check_html: "검사", fix_html: "검사", rename_report: "정리" };
const VERSIONED = ["query_data", "write_html", "edit_html", "rewrite_html", "rename_report"];

export function entry(tool: string, ok: boolean, detail = "", say = ""): TraceEntry {
  return { tool, label: TOOL_LABEL[tool] ?? tool, group: TOOL_GROUP[tool] ?? "HTML", ok, detail: String(detail).slice(0, 300), say: String(say).slice(0, 200) };
}

/** 바꾼 턴의 버전 이름: 성공한 데이터 조회 · HTML 작성/수정 · 제목 변경 (검사 빼고), 없으면 '변경' */
export function versionLabel(trace: TraceEntry[]): string {
  const names: string[] = [];
  for (const t of trace) if (t.ok && VERSIONED.includes(t.tool) && !names.includes(t.label)) names.push(t.label);
  if (!names.length) return "변경";
  return names.slice(0, 2).join(" · ") + (names.length > 2 ? ` 외 ${names.length - 2}` : "");
}

export const isDefaultTitle = (t: string) => !t || t === DEFAULT_TITLE;

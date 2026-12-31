// 데이터 비서 도구 (서버 전용) — AI는 이 함수들이 돌려준 우리 데이터로만 답한다 (시세를 지어내지 않게).
// 원칙: 계산은 서버, AI에게는 '묶음 통계 + 과거 신호 성과 + 상위 종목 표(압축)'만 → 조회당 2천 토큰 안팎.
// 개인 정보(진입가·목표가 등)는 다루지 않는다.
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import { HISTORY_DAYS, isIndividualStock, selectMovers, type StreakRow } from "@/lib/krx/movers";
import { selectFlowStreaks, SUBJECT_LABEL, type FlowRow, type FlowSnapshot, type FlowStreakRow, type FlowSubject } from "@/lib/krx/flows";
import { recentDisclosures } from "@/lib/naver/disclosures";
import { applyFlows, applyHistory, buildSeries, historyDaysNeeded, needsFlows, needsHistory, type HistArgs, normSeq, normSeqPcts, oneDayOnly, adjustedCloses, flowSortValue } from "./historyConds";
import { applyColors, describeGaps, describePattern, encodePattern, matchAll, parsePattern, type PatternBar } from "./candleMatch";
import { selectReversals } from "@/lib/krx/patterns";
import {
  loadDerived,
  loadMlScores,
  loadRecentFlowSnapshots,
  loadRecentIndexSnapshots,
  loadRecentSnapshots,
  loadStockMeta,
  type DerivedSnapshot,
  type IndexSnapshot,
  type KrxSnapshot,
  type MlScoreSnapshot,
  type StockMetaSnapshot,
} from "@/lib/krx/snapshot";
import { alignedLeg, computeTurns, TURN_MIN_TRADE_VALUE, turnedWithin, type TurnLeg, type TurnRow, type TurnSnapshot } from "@/lib/krx/turns";
import { turnsFor } from "@/lib/krx/turnStore";
import { countKrxTradingDays, isKrxOpenDate, krxClosedReason, krxTradingDaysBefore } from "@/lib/market/krxCalendar";
import signalStats from "./signalStats.json";
import { STATE_LABEL } from "@/lib/ml/policy";
import { publishedGrades } from "@/lib/ml/orchestrator";

export interface Card {
  code: string;
  name: string;
  market: KrxMarket;
  sub: string; // 한 줄 설명 (예: "+3.2% · 누적 +8.1%")
  /** 둘째 줄 (지표 전환: 돌아선 날짜들) */
  sub2?: string;
  /** 화면 정렬용 숫자: 오늘 등락률(%), 오늘 거래대금(억), 기간 수익률(%) */
  chg?: number;
  tv?: number;
  per?: number;
  /** 종가 — 답 글에 AI가 적은 종가·거래대금·등락률을 이 값들과 대조 (gemini fixStockFacts) */
  close?: number;
  /** 차트 모양 찾기: 모양과 봉 사이 간격까지 닮음 (아니면 봉 색 순서만 같음) */
  near?: boolean;
  /** 미니 봉 차트를 이 봉들로 (0~100 시가·고가·저가·종가) — 차트 모양 찾기에서 맞춘 구간 */
  bars?: [number, number, number, number][];
}

export interface ToolResult {
  data: unknown; // AI에게 넘길 요약 JSON
  /** 화면에 보여줄 종목 목록 — 전체 결과(AI가 읽는 표는 상위 몇 개뿐). Gemini로는 보내지 않아 토큰과 무관 */
  cards?: { title: string; items: Card[]; pattern?: PatternBar[] };
}

export interface Ctx {
  days: KrxSnapshot[];
  flows: FlowSnapshot[];
  ml: MlScoreSnapshot | null;
  /** 긴 이력 — 최근 n거래일 (종목 깊이 보기·기간 수익률에서만 불러옴, 기본 30) */
  longDays?: (n?: number) => Promise<KrxSnapshot[]>;
  /** endDd(YYYYMMDD)까지의 n거래일 — "11월"처럼 달력 기간용 */
  daysUntil?: (n: number, endDd: string) => Promise<KrxSnapshot[]>;
  /** 매일 미리 계산한 종목 지표 (이평선·RSI·52주·기간 수익률·거래량 배수) */
  derived?: () => Promise<DerivedSnapshot | null>;
  /** OBV·MACD의 마지막 전환 (연속 화면 '지표 전환' 탭과 같은 자료) */
  turns?: () => Promise<TurnSnapshot | null>;
  /** 업종·PER·PBR·배당 (최신) */
  meta?: () => Promise<StockMetaSnapshot | null>;
  /** 지수 최근 n일 */
  indexDays?: (n: number) => Promise<IndexSnapshot[]>;
  /** 수급 endDd까지 n일 (기간 누적용) */
  flowsUntil?: (n: number, endDd?: string) => Promise<FlowSnapshot[]>;
}

let cached: { at: number; ctx: Ctx } | null = null;
let longCache: { at: number; n: number; days: KrxSnapshot[] } | null = null;
const rangeCache = new Map<string, { at: number; days: KrxSnapshot[] }>();
/** 10분 캐시 (같은 서버 인스턴스 안에서 저장소를 반복해서 읽지 않게) */
const memoStore = new Map<string, { at: number; v: unknown }>();
async function memo<T>(key: string, fn: () => Promise<T>, ttl = 600_000): Promise<T> {
  const hit = memoStore.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.v as T;
  const v = await fn();
  memoStore.set(key, { at: Date.now(), v });
  if (memoStore.size > 40) memoStore.delete(memoStore.keys().next().value!);
  return v;
}

/** 요청마다 저장소를 여러 번 읽지 않도록 1분 캐시. 긴 이력은 필요할 때만, 가장 길게 불러온 것을 10분 캐시 */
export async function loadCtx(): Promise<Ctx> {
  if (cached && Date.now() - cached.at < 60_000) return cached.ctx;
  const [days, flows, ml] = await Promise.all([loadRecentSnapshots(HISTORY_DAYS), loadRecentFlowSnapshots(HISTORY_DAYS), loadMlScores()]);
  const ctx: Ctx = {
    days,
    flows,
    ml,
    daysUntil: async (n, endDd) => {
      const k = `${n}:${endDd}`;
      const hit = rangeCache.get(k);
      if (hit && Date.now() - hit.at < 600_000) return hit.days;
      const d = await loadRecentSnapshots(n, endDd);
      rangeCache.set(k, { at: Date.now(), days: d });
      if (rangeCache.size > 20) rangeCache.delete(rangeCache.keys().next().value!);
      return d;
    },
    derived: () => memo("derived", () => loadDerived()),
    turns: async () => {
      const dd = days.at(-1)?.basDd;
      return dd ? memo(`turns:${dd}`, () => turnsFor(dd)) : null;
    },
    meta: () => memo("meta", () => loadStockMeta()),
    indexDays: (n) => memo(`index:${n}`, () => loadRecentIndexSnapshots(n)),
    flowsUntil: (n, endDd) => memo(`flows:${n}:${endDd ?? ""}`, () => loadRecentFlowSnapshots(n, endDd)),
    longDays: async (n = 30) => {
      if (longCache && longCache.n >= n && Date.now() - longCache.at < 600_000) return longCache.days.slice(-n);
      const d = await loadRecentSnapshots(n);
      longCache = { at: Date.now(), n, days: d };
      return d;
    },
  };
  cached = { at: Date.now(), ctx };
  return ctx;
}

// ───────── 공통 ─────────
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const pct = (v: number, d = 1) => `${v > 0 ? "+" : ""}${v.toFixed(d)}%`;
const eokNum = (won: number) => Math.round(won / 1e8); // 억원 정수
const eok = (won: number) => `${won > 0 ? "+" : won < 0 ? "-" : ""}${Math.abs(eokNum(won)).toLocaleString("ko-KR")}억`;
const inMarket = (m: KrxMarket, want?: unknown) => !want || want === "ALL" || m === want;
const clampDays = (n: unknown) => Math.min(5, Math.max(2, Math.round(Number(n) || 2)));
const clampLimit = (n: unknown, def = 10) => Math.min(20, Math.max(1, Math.round(Number(n) || def)));
const latest = (ctx: Ctx) => ctx.days.at(-1)?.basDd;

/**
 * 기준일에 처음 거래된 종목 (전 거래일 시세에 없던 종목) — 등락률이 전날 종가가 아니라 공모가(기준가) 대비라
 * '고가에서 -5% 하락 후 15% 오른' 답 4번이 모두 상장 첫날 종목을 맨 위로 보여 줌 (2026-12-18~23 다비오 180%·인터엑스·데스틴파워·엠디에스코리아).
 * 전날 자료가 빠졌거나 덜 받은 날이면 (한꺼번에 20종목 넘게 새로 나오면) 표시하지 않음
 */
export function firstDayCodes(days: { basDd: string; rows: { code: string }[] }[]): Set<string> {
  const [prev, last] = days.slice(-2);
  if (!prev?.rows.length || !last || krxTradingDaysBefore(iso(last.basDd), 1).replace(/-/g, "") !== prev.basDd) return new Set();
  const had = new Set(prev.rows.map((r) => r.code));
  const fresh = last.rows.filter((r) => !had.has(r.code)).map((r) => r.code);
  return new Set(fresh.length <= 20 ? fresh : []);
}
const FIRST_DAY = "상장 첫날";
const firstDayNote = (names: string[]) => `${names.slice(0, 5).join("·")}${names.length > 5 ? ` 외 ${names.length - 5}종목` : ""}: ${FIRST_DAY}이라 등락률이 공모가 대비예요`;

type PublicGrade = "상위" | "주의" | "보류" | "보통";
const gradeCache = new WeakMap<MlScoreSnapshot, Map<string, PublicGrade>>();
function gradeOf(ctx: Ctx, code: string): PublicGrade | null {
  if (!ctx.ml || ctx.ml.basDd !== latest(ctx)) return null;
  let grades = gradeCache.get(ctx.ml);
  if (!grades) {
    const active = publishedGrades(ctx.ml);
    grades = new Map();
    for (const row of ctx.ml.rows) {
      const v = active?.get(row.code);
      grades.set(row.code, v ? STATE_LABEL[v.state]
        : row.g === 1 ? "상위" : row.g === -1 ? "주의" : "보통");
    }
    gradeCache.set(ctx.ml, grades);
  }
  const value = grades.get(code);
  return value === "보통" ? null : value ?? null;
}
const mlOk = (ctx: Ctx, code: string, ml?: unknown) =>
  !ml || ml === "any" || (ml === "top" && gradeOf(ctx, code) === "상위") || (ml === "caution" && gradeOf(ctx, code) === "주의");

/** 반복되는 키를 빼서 토큰 절약: { columns, rows } */
const table = (columns: string[], rows: (string | number | null)[][]) => ({ columns, rows });

/** 결과 묶음 통계: 시장별 개수, 오늘 등락 평균·하락 비중, 거래대금 합, ML 분포 */
function groupStats(ctx: Ctx, list: { code: string; market: KrxMarket; changePct?: number; tradeValue?: number }[]) {
  const n = list.length || 1;
  const chg = list.map((r) => r.changePct ?? 0);
  return {
    count: list.length,
    byMarket: { 코스피: list.filter((r) => r.market === "KOSPI").length, 코스닥: list.filter((r) => r.market === "KOSDAQ").length },
    // 시장 평균이 아니라 찾은 종목들의 평균 (2026-12-26 아버지: '전체 시장은 평균 1.32% 올랐어요' — 실제 시장은 -0.12%)
    찾은종목_평균등락pct: r2(chg.reduce((a, b) => a + b, 0) / n),
    찾은종목_하락비율: `${Math.round((chg.filter((c) => c < 0).length / n) * 100)}%`,
    찾은종목_거래대금합_억: eokNum(list.reduce((a, r) => a + (r.tradeValue ?? 0), 0)),
    ml: { 상위: list.filter((r) => gradeOf(ctx, r.code) === "상위").length, 주의: list.filter((r) => gradeOf(ctx, r.code) === "주의").length },
  };
}

/** 과거 3년 연구(봉인 구간 제외)에서 같은 신호 뒤 성과 — 참고용 */
function history(key: string) {
  const s = (signalStats.stats as Record<string, unknown>)[key];
  return s ? { ...(s as object), note: signalStats.meta.note } : null;
}

// ───────── 도구 ─────────
function movers(ctx: Ctx, a: Record<string, unknown>): ToolResult {
  const n = clampDays(a.days);
  const dir = a.direction === "down" ? "down" : "up";
  const res = selectMovers(ctx.days.map((d) => d.rows), { enabled: true, streakDays: n, markets: { KOSPI: true, KOSDAQ: true } });
  const list = res
    .filter((m) => inMarket(m.market, a.market))
    .flatMap((m) => (dir === "up" ? m.up : m.down))
    .filter((r) => mlOk(ctx, r.code, a.ml))
    .sort((x, y) => (dir === "up" ? y.changePct - x.changePct : x.changePct - y.changePct));
  const top = list.slice(0, clampLimit(a.limit));
  const word = dir === "up" ? "상승" : "하락";
  return {
    data: {
      basDd: latest(ctx),
      condition: `정확히 ${n}거래일 연속 ${word} (종가 기준)${a.ml && a.ml !== "any" ? `, ML ${a.ml === "top" ? "상위" : "주의"}` : ""}`,
      stats: { ...groupStats(ctx, list), avgStreakPct: r1(list.reduce((s, r) => s + r.streakPct, 0) / (list.length || 1)) },
      history: history(`price_${dir}_${n}`),
      top: table(
        ["종목", "시장", "종가", "오늘%", "누적%", "거래대금억", "ML"],
        top.map((r: StreakRow) => [r.name, r.market, r.close, r.changePct, r1(r.streakPct), eokNum(r.tradeValue ?? 0), gradeOf(ctx, r.code)])
      ),
    },
    cards: {
      title: `${n}일 연속 ${word} (${list.length}종목)`,
      items: list.map((r) => ({
        code: r.code,
        name: r.name,
        market: r.market,
        sub: `${pct(r.changePct, 2)} · 누적 ${pct(r.streakPct)}${gradeOf(ctx, r.code) ? ` · ML ${gradeOf(ctx, r.code)}` : ""}`,
        chg: r.changePct,
        tv: eokNum(r.tradeValue ?? 0),
        close: r.close,
      })),
    },
  };
}

function flows(ctx: Ctx, a: Record<string, unknown>): ToolResult {
  const n = clampDays(a.days);
  const subject = (["individual", "foreign", "institution", "foreignInst"].includes(a.investor as string) ? a.investor : "foreign") as FlowSubject;
  const side = a.side === "sell" ? "sell" : "buy";
  const prices = ctx.days.at(-1)?.rows;
  const priceMap = new Map((prices ?? []).map((p) => [p.code, p]));
  const list = selectFlowStreaks(ctx.flows, subject, n, prices)
    .filter((m) => inMarket(m.market, a.market))
    .flatMap((m) => (side === "buy" ? m.buy : m.sell))
    .filter((r) => mlOk(ctx, r.code, a.ml))
    .sort((x, y) => (side === "buy" ? y.lastValue - x.lastValue : x.lastValue - y.lastValue));
  const top = list.slice(0, clampLimit(a.limit));
  const word = side === "buy" ? "순매수" : "순매도";
  const withValue = list.map((r) => ({ ...r, tradeValue: priceMap.get(r.code)?.tradeValue }));
  return {
    data: {
      basDd: ctx.flows.at(-1)?.basDd,
      condition: `${SUBJECT_LABEL[subject]} 정확히 ${n}거래일 연속 ${word} (금액 기준)`,
      stats: { ...groupStats(ctx, withValue), sumNetEok: eokNum(list.reduce((s, r) => s + r.sumValue, 0)) },
      history: subject === "foreignInst" || ![3, 5].includes(n) ? null : history(`flow_${subject}_${side}_${n}`),
      top: table(
        ["종목", "시장", "종가", "오늘%", "거래대금억", "전일순매수억", "누적순매수억", "ML"],
        top.map((r: FlowStreakRow) => [r.name, r.market, r.close ?? null, r.changePct ?? null, eokNum(priceMap.get(r.code)?.tradeValue ?? 0), eokNum(r.lastValue), eokNum(r.sumValue), gradeOf(ctx, r.code)])
      ),
    },
    cards: {
      title: `${SUBJECT_LABEL[subject]} ${n}일 연속 ${word} (${list.length}종목)`,
      items: list.map((r) => ({
        code: r.code,
        name: r.name,
        market: r.market,
        sub: `전일 ${eok(r.lastValue)} · 누적 ${eok(r.sumValue)}${gradeOf(ctx, r.code) ? ` · ML ${gradeOf(ctx, r.code)}` : ""}`,
        chg: priceMap.get(r.code)?.changePct,
        tv: eokNum(priceMap.get(r.code)?.tradeValue ?? 0),
        close: priceMap.get(r.code)?.close,
      })),
    },
  };
}

function patterns(ctx: Ctx, a: Record<string, unknown>): ToolResult {
  const drop = [3, 5, 7].includes(Number(a.minDrop)) ? Number(a.minDrop) : 5;
  const todayMap = new Map((ctx.days.at(-1)?.rows ?? []).map((x) => [x.code, x]));
  const list = selectReversals(ctx.days, drop)
    .filter((m) => inMarket(m.market, a.market))
    .flatMap((m) => m.rows)
    .filter((r) => mlOk(ctx, r.code, a.ml));
  const top = list.slice(0, clampLimit(a.limit));
  return {
    data: {
      basDd: latest(ctx),
      condition: `반등 패턴(종가선): ① 전일 대비 -${drop}% 이상 하락 → ② 더 작은 하락 → ③ 상승하며 ①의 종가 위 마감`,
      stats: groupStats(ctx, list),
      history: null, // 종가선 정의의 과거 성과는 아직 미측정 (연구는 이전 정의로 20일 뒤 약세였음 — 단정 금지)
      top: table(
        // 종가·거래대금도 같이 — 없으면 AI가 지어냄 (2026-12-26: 1,425원인 종목을 14,200원, 37억을 342억이라 함)
        ["종목", "시장", "종가", "거래대금억", "①%", "②%", "③오늘%", "①종가대비%", "ML"],
        top.map((r) => [r.name, r.market, todayMap.get(r.code)?.close ?? null, eokNum(todayMap.get(r.code)?.tradeValue ?? 0), r.candles[0].changePct, r.candles[1].changePct, r.candles[2].changePct, r1(r.recoverPct), gradeOf(ctx, r.code)])
      ),
    },
    cards: {
      title: `반등 패턴 -${drop}% (${list.length}종목)`,
      items: list.map((r) => ({
        code: r.code,
        name: r.name,
        market: r.market,
        sub: r.candles.map((c) => pct(c.changePct)).join(" → "),
        chg: r.candles[2]?.changePct,
        tv: eokNum(todayMap.get(r.code)?.tradeValue ?? 0),
        close: todayMap.get(r.code)?.close,
      })),
    },
  };
}

export function findRow(rows: KrxDailyRow[], query: string): KrxDailyRow | null {
  const q = query.replace(/\s+/g, "").toUpperCase();
  if (!q) return null;
  const norm = (s: string) => s.replace(/\s+/g, "").toUpperCase();
  return (
    rows.find((r) => r.code === q) ??
    rows.find((r) => norm(r.name) === q) ??
    rows.filter((r) => isIndividualStock(r) && norm(r.name).includes(q)).sort((x, y) => (y.tradeValue ?? 0) - (x.tradeValue ?? 0))[0] ??
    null
  );
}

const signStreak = (vals: number[]) => {
  const s = Math.sign(vals.at(-1) ?? 0);
  if (!s) return 0;
  let n = 0;
  for (let i = vals.length - 1; i >= 0 && Math.sign(vals[i]) === s; i--) n++;
  return s * n;
};

async function stock(ctx: Ctx, a: Record<string, unknown>, compact?: boolean): Promise<ToolResult> {
  const row = findRow(ctx.days.at(-1)?.rows ?? [], String(a.query ?? ""));
  if (!row) return { data: { error: "종목을 찾지 못했어요 (이름이나 6자리 코드로 다시)" } };
  const cards = { title: row.name, items: [{ code: row.code, name: row.name, market: row.market, sub: `${row.close.toLocaleString("ko-KR")}원 ${pct(row.changePct, 2)}` }] };
  // 종합 분석의 일봉·수급·ML 계산은 선택된 에이전트가 기준일을 검증한 뒤 담당한다.
  if (compact) return { cards, data: {
    basDd: latest(ctx), name: row.name, market: row.market,
    today: { close: row.close, changePct: row.changePct, tradeValueEok: row.tradeValue == null ? null : eokNum(row.tradeValue) },
  } };
  const long = ctx.longDays ? await ctx.longDays() : ctx.days;
  const series = long.map((d) => ({ dd: d.basDd, r: d.rows.find((x) => x.code === row.code) })).filter((e) => e.r) as { dd: string; r: KrxDailyRow }[];
  const rets = series.map((e) => e.r.changePct);
  // 수정 종가(등락률을 이어 곱함) — 액면분할이 있어도 기간 수익률 순위와 같은 값 (2026-12-12 검토: 분할 종목이 −80%로 나오던 것)
  const closes = adjustedCloses(series.map((e) => e.r.close), rets);
  const last20 = rets.slice(-20);
  const mean = last20.reduce((s, v) => s + v, 0) / (last20.length || 1);
  const vol20 = Math.sqrt(last20.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, last20.length - 1));
  const values = series.map((e) => e.r.tradeValue ?? 0);
  const prevVals = values.slice(-21, -1).sort((x, y) => x - y);
  const medVal = prevVals.length ? prevVals[Math.floor(prevVals.length / 2)] : 0;
  const ma = (k: number) => (closes.length >= k ? closes.slice(-k).reduce((s, v) => s + v, 0) / k : null);
  const flowOf = (key: "individual" | "foreign" | "institution") =>
    ctx.flows.map((f) => f.rows.find((x) => x.code === row.code)?.[key]?.[0] ?? 0);
  const inv = { 개인: flowOf("individual"), 외국인: flowOf("foreign"), 기관: flowOf("institution") };
  const reversal = selectReversals(ctx.days, 3).some((m) => m.rows.some((r) => r.code === row.code));
  const { map: dmap } = await derivedMapOf(ctx);
  const d = dmap.get(row.code);
  const m = (await metaOf(ctx))?.rows[row.code];
  const turn = ctx.turns ? (await ctx.turns())?.rows.find((x) => x.code === row.code) : undefined;
  const both = turn && alignedLeg(turn);
  // 최근 N거래일 장중 최고가·최저가와 그날 (2026-12-14 '20거래일 중 최저가'에 답을 못 하던 것) — 분할이 있어도 지금 가격 단위로
  const rangeOf = (n: number) => {
    if (series.length < n) return null;
    let hi = -Infinity, lo = Infinity, hiDd = "", loDd = "";
    for (let i = series.length - n; i < series.length; i++) {
      const f = closes[i] / series[i].r.close;
      const h = (series[i].r.high || series[i].r.close) * f;
      const l = (series[i].r.low || series[i].r.close) * f;
      if (h >= hi) [hi, hiDd] = [h, series[i].dd];
      if (l <= lo) [lo, loDd] = [l, series[i].dd];
    }
    return { 최고가: Math.round(hi), 최고가날: hiDd, 최저가: Math.round(lo), 최저가날: loDd, 최저가대비지금: `${r1((row.close / lo - 1) * 100)}%`, 최고가대비지금: `${r1((row.close / hi - 1) * 100)}%` };
  };
  const flows20 = ctx.flowsUntil ? await ctx.flowsUntil(20) : ctx.flows;
  const sum20 = (k: "individual" | "foreign" | "institution") => eokNum(flows20.reduce((acc, f) => acc + (f.rows.find((x) => x.code === row.code)?.[k]?.[0] ?? 0), 0));
  return {
    data: {
      name: row.name,
      market: row.market,
      industry: m?.ind ?? null,
      valuation: m ? { PER: m.per ?? null, PBR: m.pbr ?? null, EPS: m.eps ?? null, 배당수익률: m.dy ?? null } : null,
      longTerm: d
        ? {
            "60일%": d.ret60 ?? null,
            "120일%": d.ret120 ?? null,
            "1년%": d.ret250 ?? null,
            "60일선대비%": d.ma60 ? r1((row.close / d.ma60 - 1) * 100) : null,
            "120일선대비%": d.ma120 ? r1((row.close / d.ma120 - 1) * 100) : null,
            RSI14: d.rsi14 ?? null,
            "52주고점": d.hi52 ?? null,
            "52주고점대비%": d.hi52 ? r1((row.close / d.hi52 - 1) * 100) : null,
            "52주저점": d.lo52 ?? null,
            "52주신고가": d.newHigh52 ?? false,
            이력거래일: d.days,
          }
        : null,
      investorNet20dEok: { 개인: sum20("individual"), 외국인: sum20("foreign"), 기관: sum20("institution"), 일수: flows20.length },
      basDd: latest(ctx),
      today: { close: row.close, changePct: row.changePct, tradeValueEok: eokNum(row.tradeValue ?? 0), vsAvgTradeValue: medVal ? `${r1((row.tradeValue ?? 0) / medVal)}배 (직전 20일 중앙값 대비)` : null },
      priceStreak: signStreak(rets), // +면 연속 상승 일수, −면 연속 하락 일수
      returns: { "5일%": closes.length > 5 ? r1((row.close / closes.at(-6)! - 1) * 100) : null, "20일%": closes.length > 20 ? r1((row.close / closes.at(-21)! - 1) * 100) : null },
      vsMovingAvg: { "5일선%": ma(5) ? r1((row.close / ma(5)! - 1) * 100) : null, "20일선%": ma(20) ? r1((row.close / ma(20)! - 1) * 100) : null },
      volatility20dPct: r2(vol20),
      recentHighLow: { "5거래일": rangeOf(5), "20거래일": rangeOf(20) }, // 장중 최고가·최저가와 그날 (오늘 포함)
      recentDays: table(["날짜", "시가", "고가", "저가", "종가", "등락%"], series.slice(-6).map((e) => [e.dd, e.r.open ?? null, e.r.high ?? null, e.r.low ?? null, e.r.close, e.r.changePct])),
      investorNetBuyEok: table(["날짜", "개인", "외국인", "기관"], ctx.flows.map((f, i) => [f.basDd, eokNum(inv.개인[i]), eokNum(inv.외국인[i]), eokNum(inv.기관[i])])),
      investorStreak: { 개인: signStreak(inv.개인), 외국인: signStreak(inv.외국인), 기관: signStreak(inv.기관) }, // +순매수/−순매도 연속 일수 (최근 6일 안)
      reversalPattern3: reversal,
      ...(turn ? { indicatorTurns: { // OBV·MACD 마지막 신호 (차트의 화살표, ▲ 상승 전환 ▼ 하락 전환)
        OBV: turnText(turn.obv), MACD: turnText(turn.macd),
        둘다상승: both ? { 맞춰진날: mdOf(both.dd), "그날%": both.pct, "그뒤%": both.since } : "아님",
      } } : {}),
      mlGrade: gradeOf(ctx, row.code) ?? "등급 없음(보통이거나 거래대금 10억 미만)",
    },
    cards,
  };
}

function summary(ctx: Ctx): ToolResult {
  const rows = ctx.days.map((d) => d.rows);
  const last = (ctx.days.at(-1)?.rows ?? []).filter(isIndividualStock);
  const byMarket = (m: KrxMarket) => {
    const xs = last.filter((r) => r.market === m);
    return {
      상승: xs.filter((r) => r.changePct > 0).length,
      하락: xs.filter((r) => r.changePct < 0).length,
      평균등락: r2(xs.reduce((s, r) => s + r.changePct, 0) / (xs.length || 1)),
      거래대금합억: eokNum(xs.reduce((s, r) => s + (r.tradeValue ?? 0), 0)),
    };
  };
  const streaks: Record<string, unknown> = {};
  for (const n of [2, 3, 4, 5]) {
    const r = selectMovers(rows, { enabled: true, streakDays: n, markets: { KOSPI: true, KOSDAQ: true } });
    streaks[`${n}일`] = Object.fromEntries(r.map((m) => [m.market === "KOSPI" ? "코스피" : "코스닥", { 상승: m.up.length, 하락: m.down.length }]));
  }
  const flowCount = (s: FlowSubject) =>
    Object.fromEntries(selectFlowStreaks(ctx.flows, s, 3, ctx.days.at(-1)?.rows).map((m) => [m.market === "KOSPI" ? "코스피" : "코스닥", { 순매수: m.buy.length, 순매도: m.sell.length }]));
  const topValue = [...last].sort((a, b) => (b.tradeValue ?? 0) - (a.tradeValue ?? 0)).slice(0, 5);
  const gainers = [...last].filter((r) => (r.tradeValue ?? 0) >= 1e9).sort((a, b) => b.changePct - a.changePct).slice(0, 5);
  const losers = [...last].filter((r) => (r.tradeValue ?? 0) >= 1e9).sort((a, b) => a.changePct - b.changePct).slice(0, 5);
  const firstDay = firstDayCodes(ctx.days);
  const fresh = [...new Map([...topValue, ...gainers, ...losers].filter((r) => firstDay.has(r.code)).map((r) => [r.code, r.name])).values()];
  return {
    data: {
      basDd: latest(ctx),
      ...(fresh.length ? { dataNotes: [firstDayNote(fresh)] } : {}),
      market: { 코스피: byMarket("KOSPI"), 코스닥: byMarket("KOSDAQ") },
      tradeValueTop5: table(["종목", "등락%", "거래대금억"], topValue.map((r) => [r.name, r.changePct, eokNum(r.tradeValue ?? 0)])),
      gainersTop5_value10억이상: table(["종목", "등락%"], gainers.map((r) => [r.name, r.changePct])),
      losersTop5_value10억이상: table(["종목", "등락%"], losers.map((r) => [r.name, r.changePct])),
      priceStreaks: streaks,
      investorStreaks3days: { 외국인: flowCount("foreign"), 기관: flowCount("institution"), 외국인기관동시: flowCount("foreignInst") },
      reversalPattern5: Object.fromEntries(selectReversals(ctx.days, 5).map((m) => [m.market === "KOSPI" ? "코스피" : "코스닥", m.rows.length])),
      ml: ctx.ml?.basDd === latest(ctx) && ctx.ml ? { basDd: ctx.ml.basDd,
        상위: ctx.ml.rows.filter(r => gradeOf(ctx, r.code) === "상위").length,
        주의: ctx.ml.rows.filter(r => gradeOf(ctx, r.code) === "주의").length } : null,
    },
  };
}

/** AI가 서로 모순된 조건을 줄 때 바로잡기 — '3일 연속 떨어지다가 오늘 5% 넘게 오른' 을 '정확히 3일 연속 하락 중(오늘 포함)' + '오늘 상승' 으로 보내
 *  늘 0개가 나오던 것 (2026-12-10 기록). 오늘 방향이 반대면 '어제까지 N일 연속'으로 읽는다. */
export function fixScreenArgs(input: Record<string, unknown>): Record<string, unknown> {
  const a = withPriorEnd(investorToday(input));
  const n = Number(a.priceDays);
  if (!a.priceDirection || !Number.isFinite(n) || n < 1) return a;
  const min = Number(a.minTodayChangePct);
  const max = Number(a.maxTodayChangePct);
  const todayUp = a.todayChange === "up" || (Number.isFinite(min) && min > 0);
  const todayDown = a.todayChange === "down" || (Number.isFinite(max) && max < 0);
  const key = a.priceDirection === "down" && todayUp ? "priorDownStreak" : a.priceDirection === "up" && todayDown ? "priorUpStreak" : null;
  if (!key) return a;
  const { priceDirection: _d, priceDays: _n, ...rest } = a;
  void _d;
  void _n;
  return { ...rest, [key]: a[key] ?? n };
}

/**
 * 며칠 연속인지 말하지 않은 '외국인이 산'은 그날 하루 순매수 (netDays 를 주면 그 기간 합).
 * 예전엔 '정확히 2일 연속'으로 찾았음 (2026-12-26 아버지 '외국인 기관이 순매수 하고 오른종목': 56종목 — 그날 산 종목은 226)
 */
export function investorToday(a: Record<string, unknown>): Record<string, unknown> {
  if (!a.investor || Number(a.investorDays) >= 2) return a;
  const { investor, investorSide, investorDays: _n, ...rest } = a;
  void _n;
  const who = investor === "foreignInst" ? ["Foreign", "Inst"] : investor === "institution" ? ["Inst"] : investor === "individual" ? ["Individual"] : ["Foreign"];
  const side = investorSide === "sell" ? "max" : "min";
  return { ...Object.fromEntries(who.map((w) => [`${side}${w}NetEok`, 0])), ...rest };
}

/** 'N일 하락 후 M일 연속 상승'인데 앞 구간 끝(priorEndDaysAgo)을 안 줬으면, 뒤의 연속 상승 M일(2일 이상)과 겹치지 않게 채움 (2026-12-14 기록) */
export function withPriorEnd(a: Record<string, unknown>): Record<string, unknown> {
  const seq = typeof a.changeSeq === "string" ? a.changeSeq.replace(/\s/g, "") : "";
  // 'N일 이상 하락 후 양봉 양봉': 연속 하락은 뒤에 말한 봉들 바로 앞에서 끝남 (AI가 기본값 1을 적어 보내기도 함)
  if ((a.priorDownStreak != null || a.priorUpStreak != null) && !(Number(a.priorEndDaysAgo) > 1)) {
    const down = a.priorDownStreak != null;
    const bars = normSeq(a.candleSeq, "양음도*") ?? "";
    const m = Math.max((down ? /^양{2,}$/ : /^음{2,}$/).test(bars) ? bars.length : 0, (down ? /^상{2,}$/ : /^하{2,}$/).test(seq) ? seq.length : 0,
      a.priceDirection === (down ? "up" : "down") && Number(a.priceDays) >= 2 ? Math.round(Number(a.priceDays)) : 0);
    return m >= 2 ? { ...a, priorEndDaysAgo: Math.min(20, m) } : a;
  }
  if (a.priorDays == null || a.priorEndDaysAgo != null) return a;
  const m = a.priceDirection === "up" && Number(a.priceDays) >= 2 ? Math.round(Number(a.priceDays)) : /^상{2,}$/.test(seq) ? seq.length : 0;
  return m >= 2 ? { ...a, priorEndDaysAgo: Math.min(20, m) } : a;
}

/** 지난 거래일 기준에선 못 쓰는 조건 (매일 최신 날짜로만 미리 계산해 두는 지표·ML 등급) */
const LATEST_ONLY: [string, string][] = [
  ["aboveMa", "이평선"], ["belowMa", "이평선"], ["minRsi", "RSI"], ["maxRsi", "RSI"], ["minVolumeRatio", "거래량 배수"],
  ["near52wHighPct", "52주 최고가"], ["newHigh52w", "52주 신고가"], ["newLow52w", "52주 신저가"], ["ml", "ML 등급"],
];

/**
 * 만능 검색을 지난 거래일(asOf, 휴장이면 그 전 거래일)을 '오늘'로 놓고 다시 실행. 시세·수급·긴 이력을 그날까지로 자른 문맥에서 같은 검색.
 * 그날 기준으로 못 구하는 조건(이평선·RSI·52주·ML)이 있으면 지어내지 않고 오류로 알림
 */
async function screenAsOf(ctx: Ctx, input: Record<string, unknown>, asOf: string): Promise<ToolResult> {
  const { asOfDate: _drop, ...rest } = input;
  void _drop;
  const blocked = [...new Set(LATEST_ONLY.filter(([k]) => rest[k] != null && rest[k] !== false && rest[k] !== "any").map(([, label]) => label))];
  if (blocked.length) return { data: { error: `지난 날짜 기준으로는 ${blocked.join("·")} 조건을 쓸 수 없어요 (최신 마감일 기준으로만 계산해 둬요)` } };
  const need = Math.max(ctx.days.length, 2);
  const days = ctx.daysUntil ? await ctx.daysUntil(need, asOf) : ctx.days.filter((d) => d.basDd <= asOf);
  const target = days.at(-1)?.basDd;
  if (!target) return { data: { error: `${Number(asOf.slice(4, 6))}/${Number(asOf.slice(6))} 이전 시세 자료가 없어요` } };
  const flows = ctx.flowsUntil ? await ctx.flowsUntil(ctx.flows.length, target) : ctx.flows.filter((f) => f.basDd <= target);
  const until = (end?: string) => (end && end < target ? end : target);
  const shifted: Ctx = {
    ...ctx,
    days,
    flows,
    ml: null,
    derived: undefined,
    turns: ctx.daysUntil ? async () => computeTurns(await ctx.daysUntil!(260, target)) : undefined,
    longDays: ctx.daysUntil ? (n = 30) => ctx.daysUntil!(n, target) : undefined,
    daysUntil: ctx.daysUntil ? (n, end) => ctx.daysUntil!(n, until(end)) : undefined,
    flowsUntil: ctx.flowsUntil ? (n, end) => ctx.flowsUntil!(n, until(end)) : undefined,
  };
  const r = await screen(shifted, rest);
  const data = r.data as Record<string, unknown>;
  if (data?.error) return r;
  const label = `${Number(target.slice(4, 6))}/${Number(target.slice(6))}`;
  const conds = Array.isArray(data.conditions) ? (data.conditions as string[]).filter((c) => c !== "조건 없음 (전체)") : [];
  const closed = closedDayNote(asOf, target);
  return {
    ...r,
    data: {
      ...data,
      ...(closed ? { closed } : {}),
      basDd: target,
      asOf: target,
      conditions: [`${label} 장 기준 (지난 거래일)`, ...conds],
      note: [typeof data.note === "string" ? data.note : "", `표·카드의 '오늘'은 ${label} 장이에요`].filter(Boolean).join(". "),
    },
  };
}

/**
 * 물은 날이 장이 안 열린 날이면 답 맨 앞에 붙일 안내 (2026-12-20 아버지 요청: '12월12일'(토)에 12/11 결과만 말없이 나옴)
 * "12/12(토)는 휴장일(주말)이라 바로 전 거래일 12/11 장 기준으로 찾았어요." 개장일인데 자료가 없으면 그렇다고
 */
export function closedDayNote(asked: string, used: string): string | null {
  if (!/^\d{8}$/.test(asked) || asked === used) return null;
  const iso = `${asked.slice(0, 4)}-${asked.slice(4, 6)}-${asked.slice(6)}`;
  const md = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6))}`;
  const wd = "일월화수목금토"[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  const reason = isKrxOpenDate(iso) ? null : krxClosedReason(iso);
  return reason
    ? `${md(asked)}(${wd})는 휴장일(${reason})이라 바로 전 거래일 ${md(used)} 장 기준으로 찾았어요.`
    : `${md(asked)}(${wd}) 시세 자료가 없어서 바로 전 거래일 ${md(used)} 장 기준으로 찾았어요.`;
}

const mdOf = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6))}`;
const turnText = (leg?: TurnLeg) => (leg ? `${mdOf(leg.dd)} ${leg.up ? "▲" : "▼"}` : null);
// 과거 성과는 두 지표를 함께 본 연구라 하나만 찾을 땐 붙이지 않음 (2026-12-26: MACD만 찾은 답에도 -1.4%가 붙음)
const TURN_NOTE = "지표의 마지막 신호가 ▲인 종목을 모은 목록이고 사라는 신호는 아니라고 답에 한 번 짧게 밝혀.";
const TURN_NOTE_BOTH = `${TURN_NOTE} 지난 3년, 두 지표가 맞춰진 날 5% 넘게 오른 종목은 10거래일 뒤 시장 평균보다 1.4% 낮았음`;

/** 여러 조건을 겹쳐 거르는 만능 검색 (모든 조건 AND) */
/** 만능 검색: 모든 조건을 AND로 겹치고, 어떤 지표로든 정렬 (AI는 조건만 정하고 계산은 여기서) */
async function screen(ctx: Ctx, input: Record<string, unknown>): Promise<ToolResult> {
  // 지난 거래일 기준 ("어제 5% 갭상승한 종목" — 2026-12-17 아버지: 도구에 날짜가 없어 오늘 기준으로 대신 찾음)
  const asOf = toDd(input.asOfDate);
  const lastDd = latest(ctx);
  if (asOf && lastDd && asOf < lastDd) return screenAsOf(ctx, input, asOf);
  const a = fixScreenArgs(input);
  const last = (ctx.days.at(-1)?.rows ?? []).filter(isIndividualStock);
  let codes = new Set(last.filter((r) => inMarket(r.market, a.market) && mlOk(ctx, r.code, a.ml)).map((r) => r.code));
  const conds: string[] = [];
  const dataNotes: string[] = []; // 데이터가 모자라 계산에서 빠진 것 (결과 0개와 구분)
  const keep = (set: Set<string>) => (codes = new Set([...codes].filter((c) => set.has(c))));
  const num = (v: unknown) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

  if (a.market && a.market !== "ALL") conds.push(a.market === "KOSPI" ? "코스피" : "코스닥");
  if (a.ml && a.ml !== "any") conds.push(`ML ${a.ml === "top" ? "상위" : "주의"}`);

  if (a.priceDirection && a.priceDays) {
    const n = clampDays(a.priceDays);
    const dir = a.priceDirection === "down" ? "down" : "up";
    const r = selectMovers(ctx.days.map((d) => d.rows), { enabled: true, streakDays: n, markets: { KOSPI: true, KOSDAQ: true } });
    keep(new Set(r.flatMap((m) => (dir === "up" ? m.up : m.down)).map((x) => x.code)));
    conds.push(`가격 정확히 ${n}일 연속 ${dir === "up" ? "상승" : "하락"}`);
  }

  // 투자자 수급: 누적 순매수(억)를 표·정렬에 쓴다
  let invSum: Map<string, number> | null = null;
  let invLabel = "";
  let invFromFlows = false; // 수급 금액 조건에서 온 정렬값 (표에는 이미 외국인·기관 칸이 있어 따로 안 붙임)
  // 방향·일수가 빠져도 조건을 버리지 않음 — 기본 순매수·2일 (설명대로). 예전엔 조용히 빠져 답 글만 '순매수'라 함
  // (2026-12-15: 가벼운 모델이 investorSide를 빼 '2일 연속 상승 + 외국인·기관 2일 연속 순매수'가 6개 → 600개)
  if (a.investor) {
    const lastF = ctx.flows.at(-1)?.basDd;
    if (lastF !== latest(ctx)) return { data: { basDd: latest(ctx), error: `수급 자료가 ${lastF ? `${Number(lastF.slice(4, 6))}/${Number(lastF.slice(6, 8))}까지만 있어서` : "없어서"} 오늘 기준 연속 순매수를 계산할 수 없어요 (보통 그날 밤에 들어와요)` } };
    const n = clampDays(a.investorDays);
    const subject = (["individual", "foreign", "institution", "foreignInst"].includes(a.investor as string) ? a.investor : "foreign") as FlowSubject;
    const side = a.investorSide === "sell" ? "sell" : "buy";
    const rows = selectFlowStreaks(ctx.flows, subject, n, ctx.days.at(-1)?.rows).flatMap((m) => (side === "buy" ? m.buy : m.sell));
    invSum = new Map(rows.map((x) => [x.code, x.sumValue]));
    keep(new Set(invSum.keys()));
    invLabel = `${SUBJECT_LABEL[subject] ?? subject}${n}일누적억`;
    conds.push(`${SUBJECT_LABEL[subject] ?? subject} 정확히 ${n}일 연속 ${side === "buy" ? "순매수" : "순매도"}`);
  }

  if (a.reversalMinDrop) {
    const drop = [3, 5, 7].includes(Number(a.reversalMinDrop)) ? Number(a.reversalMinDrop) : 5;
    const r = selectReversals(ctx.days, drop);
    keep(new Set(r.flatMap((m) => m.rows).map((x) => x.code)));
    conds.push(`반등 패턴 -${drop}%`);
  }

  // 기간 수익률·기간 평균 거래대금
  const minP = num(a.minPeriodReturnPct);
  const maxP = num(a.maxPeriodReturnPct);
  const minAvgEok = num(a.minAvgTradeValueEok);
  const wantPeriod = a.periodDays != null || toDd(a.periodFrom) != null || minP != null || maxP != null || minAvgEok != null || a.sortBy === "periodDesc" || a.sortBy === "periodAsc" || a.sortBy === "avgTradeValue";
  let pc: PeriodCalc | null = null;
  let note: string | undefined;
  if (wantPeriod) {
    const asked = clampPeriod(a.periodDays, minP != null || maxP != null ? 63 : 20);
    pc = await periodCalc(ctx, { days: asked, from: a.periodFrom, to: a.periodTo });
    if (!pc) return { data: { error: "기간 데이터가 부족해요" } };
    const byCode = new Map([...pc.byKey].map(([k, v]) => [k.slice(k.indexOf(":") + 1), v]));
    keep(
      new Set(
        [...byCode]
          .filter(([, v]) => (minP == null || v.periodPct >= minP) && (maxP == null || v.periodPct <= maxP) && (minAvgEok == null || v.avgTradeValue >= minAvgEok * 1e8))
          .map(([c]) => c)
      )
    );
    const range = minP != null && maxP != null ? `${minP}%~${maxP}%` : minP != null ? `${minP}% 이상` : maxP != null ? `${maxP}% 이하` : null;
    conds.push(`${periodLabel(pc)} 수익률${range ? ` ${range}` : " 계산"}`);
    if (minAvgEok != null) conds.push(`그 기간 평균 거래대금 ${minAvgEok}억 이상`);
    note = periodNote(pc, asked);
  }

  // 업종·밸류·기술적 조건 (매일 계산해 둔 지표 사용)
  const meta = a.industry || a.minPer != null || a.maxPer != null || a.minPbr != null || a.maxPbr != null || a.minDividendYield != null ? await metaOf(ctx) : null;
  if (typeof a.industry === "string" && a.industry.trim()) {
    const q = norm(a.industry);
    keep(new Set(last.filter((r) => meta?.rows[r.code]?.ind && norm(meta.rows[r.code].ind!).includes(q)).map((r) => r.code)));
    conds.push(`업종 '${a.industry}'`);
  }
  const vRange = (label: string, key: "per" | "pbr" | "dy", lo: number | null, hi: number | null) => {
    if (lo == null && hi == null) return;
    keep(new Set(last.filter((r) => {
      const v = meta?.rows[r.code]?.[key];
      return v != null && v > 0 && (lo == null || v >= lo) && (hi == null || v <= hi);
    }).map((r) => r.code)));
    conds.push(`${label} ${lo ?? ""}${lo != null && hi != null ? "~" : lo != null ? " 이상" : ""}${hi != null ? `${hi}${lo == null ? " 이하" : ""}` : ""}`);
  };
  vRange("PER", "per", num(a.minPer), num(a.maxPer));
  vRange("PBR", "pbr", num(a.minPbr), num(a.maxPbr));
  vRange("배당수익률%", "dy", num(a.minDividendYield), null);
  const needD = a.aboveMa != null || a.belowMa != null || a.minRsi != null || a.maxRsi != null || a.minVolumeRatio != null || a.near52wHighPct != null || a.newHigh52w === true || a.newLow52w === true;
  const dmapS = needD ? (await derivedMapOf(ctx)).map : new Map();
  const dk = (f: (d: NonNullable<ReturnType<typeof dmapS.get>>, r: KrxDailyRow) => boolean) =>
    keep(new Set(last.filter((r) => {
      const d = dmapS.get(r.code);
      return d ? f(d, r) : false;
    }).map((r) => r.code)));
  const maKey = (v: unknown) => (Number(v) === 60 ? "ma60" : Number(v) === 120 ? "ma120" : "ma20") as "ma20" | "ma60" | "ma120";
  if (a.aboveMa != null) {
    const k = maKey(a.aboveMa);
    dk((d, r) => !!d[k] && r.close > d[k]!);
    conds.push(`${k.slice(2)}일선 위`);
  }
  if (a.belowMa != null) {
    const k = maKey(a.belowMa);
    dk((d, r) => !!d[k] && r.close < d[k]!);
    conds.push(`${k.slice(2)}일선 아래`);
  }
  if (a.minRsi != null || a.maxRsi != null) {
    const lo = num(a.minRsi);
    const hi = num(a.maxRsi);
    dk((d) => d.rsi14 != null && (lo == null || d.rsi14 >= lo) && (hi == null || d.rsi14 <= hi));
    conds.push(`RSI ${lo ?? ""}${lo != null && hi != null ? "~" : lo != null ? " 이상" : ""}${hi != null ? `${hi}${lo == null ? " 이하" : ""}` : ""}`);
  }
  if (a.minVolumeRatio != null) {
    const x = num(a.minVolumeRatio) ?? 2;
    dk((d) => (d.tvRatio ?? 0) >= x);
    conds.push(`거래대금 평소(20일 평균)의 ${x}배 이상`);
  }
  if (a.near52wHighPct != null) {
    const x = num(a.near52wHighPct) ?? 5;
    dk((d, r) => !!d.hi52 && d.days >= 120 && r.close >= d.hi52 * (1 - x / 100));
    conds.push(`52주 고점 ${x}% 이내`);
  }
  if (a.newHigh52w === true) {
    dk((d) => !!d.newHigh52);
    conds.push("52주 신고가");
  }
  if (a.newLow52w === true) {
    dk((d) => !!d.newLow52);
    conds.push("52주 신저가");
  }

  // OBV·MACD 상승 전환 — 마지막 화살표가 ▲ (두 지표의 날짜는 달라도 됨, 나중에 돌아선 날이 '맞춰진 날')
  const turnKind = a.turnUp === "both" || a.turnUp === "macd" || a.turnUp === "obv" ? a.turnUp : null;
  const turnOf = new Map<string, { row: TurnRow; leg: TurnLeg }>();
  if (turnKind) {
    const snap = ctx.turns ? await ctx.turns() : null;
    if (!snap || snap.basDd !== latest(ctx)) return { data: { basDd: latest(ctx), error: "그날의 OBV·MACD 전환 자료가 없어서 찾을 수 없어요 (지표 계산에 100거래일이 필요해요)", conditions: conds } };
    // 맞춰진 지 며칠째 (오늘 = 1일째): from만 오면 '그날째 이상'
    const from = Math.max(1, Math.round(num(a.turnMinDays) ?? 1));
    const asked = Math.max(0, Math.round(num(a.turnWithinDays) ?? (from > 1 ? 0 : 1)));
    const within = asked < from ? 0 : asked;
    const lo = num(a.minTurnDayPct);
    const hi = num(a.maxTurnDayPct);
    for (const row of snap.rows) {
      const leg = turnKind === "both" ? alignedLeg(row) : row[turnKind];
      if (turnedWithin(leg, within, from) && (lo == null || leg.pct >= lo) && (hi == null || leg.pct <= hi)) turnOf.set(row.code, { row, leg });
    }
    keep(new Set(turnOf.keys()));
    const [what, done] = turnKind === "both" ? ["OBV·MACD 둘 다 ▲", "맞춰짐"] : [`${turnKind.toUpperCase()} ▲`, "전환"];
    const since = done === "맞춰짐" ? "맞춰진" : "전환한";
    if (from > 1) conds.push(`${what} (${since} 지 ${within === 0 ? `${from}일째 이상` : within === from ? `${from}일째` : `${from}~${within}일째`})`);
    else conds.push(within === 0 ? what : `${what} (${within === 1 ? "오늘" : `최근 ${within}거래일 안에`} ${done})`);
    if (lo != null || hi != null) conds.push(`${since} 날 등락 ${lo != null && hi != null ? `${lo}% ~ ${hi}%` : lo != null ? `${lo}% 이상` : `${hi}% 이하`}`);
  }

  // 이력 조건 (이평선 교차·방향 전환, N일 하락 후 반등, N일 최저·최고, 봉 모양, 거래량 배수 범위·연속, 투자자 순매수 금액)
  // '최근 5거래일 고가·저가 폭이 작은': 몇 %인지 말이 없으면 기간에 맞춘 기본 폭 (5일 4% 이하, 20일 8% 이하 / 큰 쪽은 5일 20% 이상)
  const rangeN = num(a.rangeDays) ?? (/^range/.test(String(a.sortBy ?? "")) ? 5 : null);
  const noRange = rangeN != null && a.minRangePct == null && a.maxRangePct == null;
  const wide = a.sortBy === "rangeDesc";
  const h: HistArgs = {
    maCross: a.maCross === "golden" || a.maCross === "dead" ? a.maCross : undefined,
    maFast: num(a.maFast) ?? undefined,
    maSlow: num(a.maSlow) ?? undefined,
    crossWithinDays: num(a.crossWithinDays) ?? undefined,
    maTurn: a.maTurn === "up" || a.maTurn === "down" ? a.maTurn : undefined,
    maTurnPeriod: num(a.maTurnPeriod) ?? undefined,
    priorDays: num(a.priorDays) ?? undefined,
    minPriorReturnPct: num(a.minPriorReturnPct) ?? undefined,
    maxPriorReturnPct: num(a.maxPriorReturnPct) ?? undefined,
    priorDownStreak: num(a.priorDownStreak) ?? undefined,
    priorUpStreak: num(a.priorUpStreak) ?? undefined,
    lowestInDays: num(a.lowestInDays) ?? undefined,
    highestInDays: num(a.highestInDays) ?? undefined,
    candle: a.candle === "bullish" || a.candle === "bearish" ? a.candle : undefined,
    prevCandle: a.prevCandle === "bullish" || a.prevCandle === "bearish" ? a.prevCandle : undefined,
    minBodyPct: num(a.minBodyPct) ?? undefined,
    minUpperWickPct: num(a.minUpperWickPct) ?? undefined,
    minLowerWickPct: num(a.minLowerWickPct) ?? undefined,
    maxUpperWickPct: num(a.maxUpperWickPct) ?? undefined,
    maxLowerWickPct: num(a.maxLowerWickPct) ?? undefined,
    maxLowVsOpenPct: num(a.maxLowVsOpenPct) ?? undefined,
    maxCloseVsHighPct: num(a.maxCloseVsHighPct) ?? undefined,
    minCloseVsHighPct: num(a.minCloseVsHighPct) ?? undefined,
    rangeDays: rangeN ?? undefined,
    minRangePct: num(a.minRangePct) ?? (noRange && wide ? Math.round(9 * Math.sqrt(rangeN)) : undefined),
    maxRangePct: num(a.maxRangePct) ?? (noRange && !wide ? Math.max(2, Math.round(1.8 * Math.sqrt(rangeN))) : undefined),
    minCloseVsLowPct: num(a.minCloseVsLowPct) ?? undefined,
    maxCloseVsLowPct: num(a.maxCloseVsLowPct) ?? undefined,
    minLowerWickToBody: num(a.minLowerWickToBody) ?? undefined,
    minUpperWickToBody: num(a.minUpperWickToBody) ?? undefined,
    maxUpperWickToBody: num(a.maxUpperWickToBody) ?? undefined,
    maxLowerWickToBody: num(a.maxLowerWickToBody) ?? undefined,
    maxLowVsPrevPct: num(a.maxLowVsPrevPct) ?? undefined,
    minHighVsPrevPct: num(a.minHighVsPrevPct) ?? undefined,
    minGapPct: num(a.minGapPct) ?? undefined,
    maxGapPct: num(a.maxGapPct) ?? undefined,
    volumeBasis: a.volumeBasis === "volume" ? "volume" : "value",
    minVolRatio: num(a.minVolRatio) ?? undefined,
    maxVolRatio: num(a.maxVolRatio) ?? undefined,
    volumeDownDays: num(a.volumeDownDays) ?? undefined,
    volumeUpDays: num(a.volumeUpDays) ?? undefined,
    netDays: num(a.netDays) ?? undefined,
    minForeignNetEok: num(a.minForeignNetEok) ?? undefined,
    minInstNetEok: num(a.minInstNetEok) ?? undefined,
    minIndividualNetEok: num(a.minIndividualNetEok) ?? undefined,
    minForeignInstNetEok: num(a.minForeignInstNetEok) ?? undefined,
    maxForeignNetEok: num(a.maxForeignNetEok) ?? undefined,
    maxInstNetEok: num(a.maxInstNetEok) ?? undefined,
    maxIndividualNetEok: num(a.maxIndividualNetEok) ?? undefined,
    lowDays: num(a.lowDays) ?? undefined,
    minFromLowPct: num(a.minFromLowPct) ?? undefined,
    maxFromLowPct: num(a.maxFromLowPct) ?? undefined,
    minLowDaysAgo: num(a.minLowDaysAgo) ?? undefined,
    maxLowDaysAgo: num(a.maxLowDaysAgo) ?? undefined,
    highDays: num(a.highDays) ?? undefined,
    minFromHighPct: num(a.minFromHighPct) ?? undefined,
    maxFromHighPct: num(a.maxFromHighPct) ?? undefined,
    candleSeq: normSeq(a.candleSeq, "양음도*") ?? undefined,
    seqPcts: normSeqPcts(a.seqPcts, normSeq(a.candleSeq, "양음도*")?.length ?? 0) ?? undefined,
    seqBreaksFirst: a.seqBreaksFirst === true || undefined,
    changeSeq: normSeq(a.changeSeq, "상하*") ?? undefined,
    seqUpMinPct: num(a.seqUpMinPct) ?? undefined,
    seqUpMaxPct: num(a.seqUpMaxPct) ?? undefined,
    seqDownMinPct: num(a.seqDownMinPct) ?? undefined,
    engulfing: a.engulfing === "bullish" || a.engulfing === "bearish" ? a.engulfing : undefined,
    trend: a.trend === "up" || a.trend === "down" ? a.trend : undefined,
    trendDays: num(a.trendDays) ?? undefined,
    minTrendFit: num(a.minTrendFit) ?? undefined,
    maxDrawdownPct: num(a.maxDrawdownPct) ?? undefined,
    maAligned: a.maAligned === "bull" || a.maAligned === "bear" ? a.maAligned : undefined,
    priorEndDaysAgo: num(a.priorEndDaysAgo) ?? undefined,
    maCrossList: Array.isArray(a.maCrossList) ? (a.maCrossList as unknown[]).map(Number) : undefined,
    maGapFast: num(a.maGapFast) ?? undefined,
    maGapSlow: num(a.maGapSlow) ?? undefined,
    minMaGapPct: num(a.minMaGapPct) ?? undefined,
    maxMaGapPct: num(a.maxMaGapPct) ?? undefined,
    prevMinLowerWickToBody: num(a.prevMinLowerWickToBody) ?? undefined,
    prevMinUpperWickToBody: num(a.prevMinUpperWickToBody) ?? undefined,
    prevMaxUpperWickToBody: num(a.prevMaxUpperWickToBody) ?? undefined,
    prevMaxLowerWickToBody: num(a.prevMaxLowerWickToBody) ?? undefined,
    fvg: a.fvg === "bullish" || a.fvg === "bearish" ? a.fvg : undefined,
    fvgDays: num(a.fvgDays) ?? undefined,
    fvgFilledOk: a.fvgFilledOk === true || undefined,
    minFvgPct: num(a.minFvgPct) ?? undefined,
    lowRiseDays: num(a.lowRiseDays) ?? undefined,
    lowRiseRecent: num(a.lowRiseRecent) ?? undefined,
    minLowRisePct: num(a.minLowRisePct) ?? undefined,
    maxLowRisePct: num(a.maxLowRisePct) ?? undefined,
  };
  const extraCols = new Map<string, Map<string, number>>();
  if (needsHistory(h)) {
    const need = historyDaysNeeded(h);
    const hist = ctx.longDays ? await ctx.longDays(need) : ctx.days;
    const series = buildSeries(hist, codes);
    // 최근 상장 등으로 필요한 날수만큼 자료가 없는 종목 — 조건에 '안 맞음'이 아니라 '계산 못 함' (2026-12-12 검토)
    const short = [...codes].filter((c) => (series.get(c)?.A.length ?? 0) < Math.min(need, hist.length)).length;
    if (short > 0 && !oneDayOnly(h)) dataNotes.push(`최근 상장 등으로 ${short}종목은 필요한 ${Math.min(need, hist.length)}거래일 자료가 모자라 계산에서 빠졌어요`);
    const res = applyHistory(series, h);
    keep(res.keep);
    conds.push(...res.conds);
    for (const [k, v] of res.extra) extraCols.set(k, v);
  }
  if (needsFlows(h)) {
    const n = Math.min(60, Math.max(1, Math.round(h.netDays ?? 1)));
    const fl = n > ctx.flows.length && ctx.flowsUntil ? await ctx.flowsUntil(n) : ctx.flows;
    const priceDates = (n > ctx.days.length && ctx.longDays ? await ctx.longDays(n) : ctx.days).map((d) => d.basDd);
    const res = applyFlows(fl, h, priceDates);
    if (res.problem) return { data: { basDd: latest(ctx), error: res.problem, conditions: conds } };
    keep(res.keep);
    conds.push(...res.conds);
    for (const [k, v] of res.extra) extraCols.set(k, v);
    // '순매수 금액 큰 순' 정렬: 연속 순매수 조건이 없으면 이 금액으로 (2026-12-12 검토: 정렬값이 모두 0이던 것)
    if (!invSum) {
      invSum = new Map([...res.keep].map((c) => [c, flowSortValue(h, res.sums.get(c) ?? { f: 0, i: 0, p: 0 })]));
      invFromFlows = true;
    }
  }

  // 지표 전환은 '지표 전환' 탭과 같은 종목 수가 나오게 거래대금 10억 이상이 기본 (0을 주면 전체)
  const askedTv = num(a.minTradeValueEok);
  const maxTv = num(a.maxTradeValueEok); // 2026-12-29 아버지 "거래대금이 500억~1000억": 위쪽을 걸 수 없어 13종목 (실제 6)
  const tvDefault = !!turnKind && askedTv == null && maxTv == null && minAvgEok == null;
  const minTv = tvDefault ? TURN_MIN_TRADE_VALUE / 1e8 : askedTv;
  const lowTv = minTv != null && minTv > 0 ? minTv : null;
  if (lowTv != null || (maxTv != null && maxTv > 0)) {
    keep(new Set(last.filter((r) => (r.tradeValue ?? 0) >= (lowTv ?? 0) * 1e8 && (!maxTv || (r.tradeValue ?? 0) <= maxTv * 1e8)).map((r) => r.code)));
    conds.push(`오늘 거래대금 ${lowTv != null && maxTv ? `${lowTv}억 ~ ${maxTv}억` : lowTv != null ? `${lowTv}억 이상` : `${maxTv}억 이하`}${tvDefault ? " (기본 조건)" : ""}`);
  }
  // 시가총액 (2026-12-17 아버지 "20일동안 -20%이고 시가총액 1천억" — 조건이 없어 말없이 빠졌음)
  const minCap = num(a.minMktcapEok);
  const maxCap = num(a.maxMktcapEok);
  if (minCap != null || maxCap != null) {
    const withCap = last.filter((r) => (r.mktcap ?? 0) > 0);
    const capText = (v: number) => (v >= 10000 ? `${Math.round((v / 10000) * 10) / 10}조` : `${v.toLocaleString("ko-KR")}억`);
    if (!withCap.length) dataNotes.push("시가총액 자료가 없어 시가총액 조건은 걸지 못했어요");
    else {
      keep(new Set(withCap.filter((r) => (minCap == null || r.mktcap! >= minCap * 1e8) && (maxCap == null || r.mktcap! <= maxCap * 1e8)).map((r) => r.code)));
      conds.push(`시가총액 ${minCap != null && maxCap != null ? `${capText(minCap)} ~ ${capText(maxCap)}` : minCap != null ? `${capText(minCap)} 이상` : `${capText(maxCap!)} 이하`}`);
    }
  }
  if (a.todayChange === "up" || a.todayChange === "down") {
    keep(new Set(last.filter((r) => (a.todayChange === "up" ? r.changePct > 0 : r.changePct < 0)).map((r) => r.code)));
    conds.push(`오늘 ${a.todayChange === "up" ? "상승" : "하락"}`);
  }
  const minT = num(a.minTodayChangePct);
  const maxT = num(a.maxTodayChangePct);
  if (minT != null || maxT != null) {
    keep(new Set(last.filter((r) => (minT == null || r.changePct >= minT) && (maxT == null || r.changePct <= maxT)).map((r) => r.code)));
    conds.push(`오늘 등락 ${minT != null && maxT != null ? `${minT}% ~ ${maxT}%` : minT != null ? `${minT}% 이상` : `${maxT}% 이하`}`);
  }

  const per = (code: string, market: KrxMarket) => pc?.byKey.get(`${market}:${code}`);
  const rangeOf = [...extraCols].find(([k]) => k.endsWith("고저폭%"))?.[1];
  const sortBy = String(a.sortBy ?? (turnKind ? "tradeValue" : rangeOf ? "rangeAsc" : ""));
  const metric = (r: KrxDailyRow): number => {
    switch (sortBy) {
      case "changeAsc":
        return -r.changePct;
      case "tradeValue":
        return r.tradeValue ?? 0;
      case "periodDesc":
        return per(r.code, r.market)?.periodPct ?? -Infinity;
      case "periodAsc":
        return -(per(r.code, r.market)?.periodPct ?? Infinity);
      case "avgTradeValue":
        return per(r.code, r.market)?.avgTradeValue ?? 0;
      case "investorNet":
        return Math.abs(invSum?.get(r.code) ?? 0);
      case "rangeAsc":
      case "rangeDesc":
        return (sortBy === "rangeAsc" ? -1 : 1) * (rangeOf?.get(r.code) ?? 0);
      default:
        return r.changePct; // changeDesc
    }
  };
  const list = last.filter((r) => codes.has(r.code)).sort((x, y) => metric(y) - metric(x));
  const top = list.slice(0, clampLimit(a.limit));

  const columns = ["종목", "시장", "종가", "오늘%", "거래대금억"];
  if (pc) columns.push("기간수익률%", "기간평균거래대금억");
  if (invSum && !invFromFlows) columns.push(invLabel);
  const extraNames = [...extraCols.keys()].slice(0, 3);
  const firstDay = firstDayCodes(ctx.days);
  columns.push(...extraNames);
  if (turnKind) columns.push("OBV전환", "MACD전환", "전환날%", "전환뒤%");
  columns.push("ML");
  const rowOf = (r: KrxDailyRow) => {
    const out: (string | number | null)[] = [r.name, r.market, r.close, r.changePct, eokNum(r.tradeValue ?? 0)];
    if (pc) {
      const p = per(r.code, r.market);
      out.push(p ? r1(p.periodPct) : null, p ? eokNum(p.avgTradeValue) : null);
    }
    if (invSum && !invFromFlows) out.push(eokNum(invSum.get(r.code) ?? 0));
    for (const k of extraNames) out.push(extraCols.get(k)?.get(r.code) ?? null);
    if (turnKind) {
      const t = turnOf.get(r.code);
      out.push(turnText(t?.row.obv), turnText(t?.row.macd), t?.leg.pct ?? null, t && t.leg.ago > 0 ? t.leg.since : null);
    }
    out.push(gradeOf(ctx, r.code));
    return out;
  };
  const subOf = (r: KrxDailyRow) => {
    const bits = [`오늘 ${pct(r.changePct, 2)}`];
    const p = pc ? per(r.code, r.market) : undefined;
    if (p) bits.push(`기간 ${pct(p.periodPct)}`);
    if (invSum && !invFromFlows) bits.push(`누적 ${eok(invSum.get(r.code) ?? 0)}`);
    // 조건을 통과한 수치 (저점 대비·꾸준함·외국인 순매수 등, 최대 3개) — 카드에서 왜 나왔는지 보이게 (2026-12-12)
    for (const k of extraNames.slice(0, 3)) {
      const v = extraCols.get(k)?.get(r.code);
      if (v == null) continue;
      const label = k.replace(/[%억]$/, "").replace(/(\d+)일/, "$1일 ");
      bits.push(k.endsWith("고저폭%") ? `${label} ${v}%` : k.endsWith("%") ? `${label} ${pct(v)}` : k.endsWith("억") ? `${label} ${v > 0 ? "+" : ""}${v}억` : `${label} ${v}`);
    }
    const g = gradeOf(ctx, r.code);
    if (g) bits.push(`ML ${g}`);
    if (firstDay.has(r.code)) bits.unshift(FIRST_DAY);
    return bits.join(" · ");
  };
  // 지표 전환: 각 지표가 돌아선 날과 맞춰진 뒤 등락 (좁은 폰에서 날짜가 잘리지 않게 둘째 줄로)
  const turnLine = (r: KrxDailyRow) => {
    const t = turnOf.get(r.code);
    if (!t) return undefined;
    return [
      turnKind !== "macd" && t.row.obv ? `OBV ${mdOf(t.row.obv.dd)}` : "",
      turnKind !== "obv" && t.row.macd ? `MACD ${mdOf(t.row.macd.dd)}` : "",
      t.leg.ago > 0 ? `그 뒤 ${pct(t.leg.since)}` : "",
    ].filter(Boolean).join(" · ");
  };
  const newNames = list.filter((r) => firstDay.has(r.code)).map((r) => r.name);
  if (newNames.length) dataNotes.push(firstDayNote(newNames));
  const periods = pc ? list.map((r) => per(r.code, r.market)?.periodPct).filter((v): v is number => v != null) : [];
  return {
    data: {
      basDd: pc && toDd(a.periodTo) ? pc.last : latest(ctx),
      conditions: conds.length ? conds : ["조건 없음 (전체)"],
      ...(note ? { note } : {}),
      ...(dataNotes.length ? { dataNotes } : {}),
      ...(turnKind ? { turnNote: turnKind === "both" ? TURN_NOTE_BOTH : TURN_NOTE } : {}),
      stats: { ...groupStats(ctx, list), ...(pc ? { 찾은종목_기간수익률중간값pct: r1(median(periods)) } : {}), ...(invSum ? { investorSumEok: eokNum(list.reduce((t, r) => t + (invSum!.get(r.code) ?? 0), 0)) } : {}) },
      top: table(columns, top.map(rowOf)),
    },
    cards: {
      title: `${conds.join(" + ") || "전체"} (${list.length}종목)`,
      items: list.map((r) => ({
        code: r.code,
        name: r.name,
        market: r.market,
        sub: subOf(r),
        ...(turnKind ? { sub2: turnLine(r) } : {}),
        chg: r.changePct,
        tv: eokNum(r.tradeValue ?? 0),
        close: r.close,
        ...(pc ? { per: per(r.code, r.market) ? r1(per(r.code, r.market)!.periodPct) : undefined } : {}),
      })),
    },
  };
}

// ───────── 확장 도구 (업종·지수·투자자 기간 누적·종목 비교·공시) ─────────

const derivedMapOf = async (ctx: Ctx) => {
  const d = ctx.derived ? await ctx.derived() : null;
  return { snap: d, map: new Map((d?.rows ?? []).map((r) => [r.code, r])) };
};
const metaOf = async (ctx: Ctx) => (ctx.meta ? await ctx.meta() : null);
const norm = (s: string) => s.replace(/[\s·.,()]/g, "").toUpperCase();

/** 업종 요약: 업종 이름을 주면 그 업종, 안 주면 업종별 순위 */
async function sectorSummary(ctx: Ctx, a: Record<string, unknown>): Promise<ToolResult> {
  const meta = await metaOf(ctx);
  if (!meta) return { data: { error: "업종 데이터가 아직 없어요" } };
  const { map: dmap } = await derivedMapOf(ctx);
  const rows = (ctx.days.at(-1)?.rows ?? []).filter((r) => isIndividualStock(r) && inMarket(r.market, a.market) && meta.rows[r.code]?.ind);
  const lastFlow = new Map((ctx.flows.at(-1)?.rows ?? []).map((f) => [f.code, f]));
  const industries = [...new Set(rows.map((r) => meta.rows[r.code].ind!))];
  const q = typeof a.industry === "string" ? norm(a.industry) : "";
  const pick = q ? industries.filter((i) => norm(i).includes(q) || q.includes(norm(i))) : [];

  const statsOf = (list: KrxDailyRow[]) => {
    const n = list.length || 1;
    const sum = (f: (r: KrxDailyRow) => number) => list.reduce((s, r) => s + f(r), 0);
    const ret20 = list.map((r) => dmap.get(r.code)?.ret20).filter((v): v is number => v != null);
    return {
      count: list.length,
      avgChangePct: r2(sum((r) => r.changePct) / n),
      upShare: `${Math.round((list.filter((r) => r.changePct > 0).length / n) * 100)}%`,
      tradeValueEok: eokNum(sum((r) => r.tradeValue ?? 0)),
      foreignNetEok: eokNum(sum((r) => lastFlow.get(r.code)?.foreign?.[0] ?? 0)),
      institutionNetEok: eokNum(sum((r) => lastFlow.get(r.code)?.institution?.[0] ?? 0)),
      median20dPct: ret20.length ? r1(median(ret20)) : null,
    };
  };

  if (q && pick.length === 0) {
    return { data: { error: `'${a.industry}' 업종을 찾지 못했어요`, availableIndustries: industries.sort(), note: "KRX 업종 분류 기준. 대형 반도체주(삼성전자·SK하이닉스)는 코스피 '전기·전자', 코스닥은 '반도체' 업종" } };
  }
  if (pick.length) {
    const list = rows.filter((r) => pick.includes(meta.rows[r.code].ind!)).sort((x, y) => (y.tradeValue ?? 0) - (x.tradeValue ?? 0));
    const top = list.slice(0, clampLimit(a.limit));
    return {
      data: {
        basDd: latest(ctx),
        industries: pick,
        note: "KRX 업종 분류 기준. 수급은 마지막 거래일 순매수",
        stats: statsOf(list),
        top: table(["종목", "시장", "종가", "오늘%", "거래대금억", "20일%", "ML"], top.map((r) => [r.name, r.market, r.close, r.changePct, eokNum(r.tradeValue ?? 0), dmap.get(r.code)?.ret20 ?? null, gradeOf(ctx, r.code)])),
      },
      cards: {
        title: `${pick.join("·")} 업종 (${list.length}종목)`,
        items: list.map((r) => ({ code: r.code, name: r.name, market: r.market, sub: `오늘 ${pct(r.changePct, 2)}${dmap.get(r.code)?.ret20 != null ? ` · 20일 ${pct(dmap.get(r.code)!.ret20!)}` : ""}`, chg: r.changePct, tv: eokNum(r.tradeValue ?? 0), per: dmap.get(r.code)?.ret20 })),
      },
    };
  }
  const sortBy = a.sortBy === "changeAsc" ? "changeAsc" : a.sortBy === "tradeValue" ? "tradeValue" : a.sortBy === "ret20" ? "ret20" : "changeDesc";
  const bySector = industries.map((ind) => ({ ind, ...statsOf(rows.filter((r) => meta.rows[r.code].ind === ind)) })).filter((s) => s.count >= 3);
  bySector.sort((x, y) =>
    sortBy === "tradeValue" ? y.tradeValueEok - x.tradeValueEok : sortBy === "changeAsc" ? x.avgChangePct - y.avgChangePct : sortBy === "ret20" ? (y.median20dPct ?? -999) - (x.median20dPct ?? -999) : y.avgChangePct - x.avgChangePct
  );
  return {
    data: {
      basDd: latest(ctx),
      note: "KRX 업종 분류 기준(3종목 이상 업종만). 평균 등락은 종목 단순 평균, 20일%는 업종 내 중앙값, 수급은 마지막 거래일 순매수",
      top: table(["업종", "종목수", "오늘평균%", "상승비율", "거래대금억", "외국인억", "기관억", "20일중앙%"], bySector.slice(0, clampLimit(a.limit, 15)).map((s) => [s.ind, s.count, s.avgChangePct, s.upShare, s.tradeValueEok, s.foreignNetEok, s.institutionNetEok, s.median20dPct])),
    },
  };
}

/** 지수: 코스피·코스닥 등 최근 흐름 */
async function indexStatus(ctx: Ctx, a: Record<string, unknown>): Promise<ToolResult> {
  const hist = ctx.indexDays ? await ctx.indexDays(Math.min(260, Math.max(2, Math.round(Number(a.days) || 0) + 1, 61))) : [];
  const last = hist.at(-1);
  if (!last) return { data: { error: "지수 데이터가 아직 없어요" } };
  const q = typeof a.names === "string" && a.names.trim() ? a.names.split(/[,\s]+/).map(norm).filter(Boolean) : [];
  const MAIN = ["코스피", "코스닥", "코스피200", "코스닥150"];
  const chosen = last.rows.filter((r) => (q.length ? q.some((x) => norm(r.name).includes(x)) : MAIN.includes(norm(r.name)))).slice(0, 12);
  if (!chosen.length) return { data: { error: "그 이름의 지수를 찾지 못했어요", available: last.rows.map((r) => r.name) } };
  const retOver = (name: string, k: number) => {
    const s = hist.map((h) => h.rows.find((r) => r.name === name)?.close).filter((v): v is number => !!v);
    return s.length > k ? r2((s[s.length - 1] / s[s.length - 1 - k] - 1) * 100) : null;
  };
  const days = Math.round(Number(a.days) || 0);
  const cols = ["지수", "종가", "오늘%", "5일%", "20일%", "60일%"];
  if (days && ![5, 20, 60].includes(days)) cols.push(`${days}일%`);
  return {
    data: {
      basDd: last.basDd,
      top: table(
        cols,
        chosen.map((r) => {
          const row: (string | number | null)[] = [r.name, r.close, r.changePct, retOver(r.name, 5), retOver(r.name, 20), retOver(r.name, 60)];
          if (days && ![5, 20, 60].includes(days)) row.push(retOver(r.name, days));
          return row;
        })
      ),
      recent: table(["날짜", ...chosen.slice(0, 2).map((r) => r.name)], hist.slice(-6).map((h) => [h.basDd, ...chosen.slice(0, 2).map((c) => h.rows.find((x) => x.name === c.name)?.close ?? null)])),
    },
  };
}

/** 투자자 기간 누적 순매수(도) 순위 — 연속 여부와 상관없이 기간 합계 */
async function investorNet(ctx: Ctx, a: Record<string, unknown>): Promise<ToolResult> {
  const subject = (["individual", "foreign", "institution", "foreignInst"].includes(a.investor as string) ? a.investor : "foreign") as FlowSubject;
  const side = a.side === "sell" ? "sell" : "buy";
  const from = toDd(a.fromDate);
  const latestDd = ctx.flows.at(-1)?.basDd ?? latest(ctx) ?? "";
  const to = toDd(a.toDate) && toDd(a.toDate)! < latestDd ? toDd(a.toDate)! : latestDd;
  const n = from ? countKrxTradingDays(iso(from), iso(to)) + 2 : Math.min(250, Math.max(1, Math.round(Number(a.days) || 20)));
  const pool = ctx.flowsUntil ? await ctx.flowsUntil(Math.min(260, n), to) : ctx.flows;
  const win = from ? pool.filter((f) => f.basDd >= from && f.basDd <= to) : pool.slice(-n);
  if (!win.length) return { data: { error: "그 기간의 수급 데이터가 없어요" } };
  const sums = new Map<string, { row: FlowRow; v: number }>();
  for (const f of win)
    for (const r of f.rows) {
      const v = subject === "foreignInst" ? (r.foreign?.[0] ?? 0) + (r.institution?.[0] ?? 0) : (r[subject]?.[0] ?? 0);
      const cur = sums.get(r.code);
      sums.set(r.code, { row: cur?.row ?? r, v: (cur?.v ?? 0) + v });
    }
  const priceMap = new Map((ctx.days.at(-1)?.rows ?? []).map((p) => [p.code, p]));
  const list = [...sums.values()]
    .filter(({ row }) => inMarket(row.market, a.market) && mlOk(ctx, row.code, a.ml) && (!priceMap.get(row.code) || isIndividualStock(priceMap.get(row.code)!)))
    .filter(({ v }) => (side === "buy" ? v > 0 : v < 0))
    .sort((x, y) => (side === "buy" ? y.v - x.v : x.v - y.v));
  const top = list.slice(0, clampLimit(a.limit));
  const label = `${SUBJECT_LABEL[subject]} ${iso(win[0].basDd)}~${iso(win.at(-1)!.basDd)} (${win.length}거래일) 누적 ${side === "buy" ? "순매수" : "순매도"}`;
  return {
    data: {
      basDd: win.at(-1)!.basDd,
      condition: label,
      stats: { count: list.length, sumEok: eokNum(list.reduce((s, x) => s + x.v, 0)) },
      top: table(["종목", "시장", "누적억", "종가", "오늘%", "ML"], top.map(({ row, v }) => [row.name, row.market, eokNum(v), priceMap.get(row.code)?.close ?? null, priceMap.get(row.code)?.changePct ?? null, gradeOf(ctx, row.code)])),
    },
    cards: {
      title: `${label} (${list.length}종목)`,
      items: list.map(({ row, v }) => ({ code: row.code, name: row.name, market: row.market, sub: `누적 ${eok(v)}${priceMap.get(row.code) ? ` · 오늘 ${pct(priceMap.get(row.code)!.changePct, 2)}` : ""}`, chg: priceMap.get(row.code)?.changePct, tv: eokNum(Math.abs(v)) })),
    },
  };
}

/** 종목 비교 (2~5개) */
async function compareStocks(ctx: Ctx, a: Record<string, unknown>): Promise<ToolResult> {
  const qs = (Array.isArray(a.queries) ? a.queries : String(a.queries ?? "").split(/[,，/]| 와 | 과 | 랑 /)).map((x) => String(x).trim()).filter(Boolean).slice(0, 5);
  const last = ctx.days.at(-1)?.rows ?? [];
  const found = qs.map((q) => ({ q, row: findRow(last, q) }));
  const rows = found.filter((f) => f.row).map((f) => f.row!);
  if (rows.length < 2) return { data: { error: "비교할 종목을 2개 이상 찾지 못했어요", notFound: found.filter((f) => !f.row).map((f) => f.q) } };
  const { map: dmap } = await derivedMapOf(ctx);
  const meta = await metaOf(ctx);
  const flows20 = ctx.flowsUntil ? await ctx.flowsUntil(20) : ctx.flows;
  const net20 = (code: string, k: "foreign" | "institution" | "individual") => eokNum(flows20.reduce((s, f) => s + (f.rows.find((r) => r.code === code)?.[k]?.[0] ?? 0), 0));
  return {
    data: {
      basDd: latest(ctx),
      notFound: found.filter((f) => !f.row).map((f) => f.q),
      top: table(
        ["종목", "업종", "종가", "오늘%", "20일%", "60일%", "1년%", "52주고점대비%", "PER", "PBR", "외국인20일억", "기관20일억", "변동성%", "ML"],
        rows.map((r) => {
          const d = dmap.get(r.code);
          const m = meta?.rows[r.code];
          return [r.name, m?.ind ?? null, r.close, r.changePct, d?.ret20 ?? null, d?.ret60 ?? null, d?.ret250 ?? null, d?.hi52 ? r1((r.close / d.hi52 - 1) * 100) : null, m?.per ?? null, m?.pbr ?? null, net20(r.code, "foreign"), net20(r.code, "institution"), d?.vol20 ?? null, gradeOf(ctx, r.code)];
        })
      ),
    },
    cards: { title: `비교 (${rows.length}종목)`, items: rows.map((r) => ({ code: r.code, name: r.name, market: r.market, sub: `${r.close.toLocaleString("ko-KR")}원 ${pct(r.changePct, 2)}`, chg: r.changePct, tv: eokNum(r.tradeValue ?? 0) })) },
  };
}

/** 공시 제목 (네이버 증권 — 원천은 금융감독원·거래소 공시) */
async function disclosures(ctx: Ctx, a: Record<string, unknown>): Promise<ToolResult> {
  const row = findRow(ctx.days.at(-1)?.rows ?? [], String(a.query ?? ""));
  if (!row) return { data: { error: "종목을 찾지 못했어요" } };
  const days = Math.min(90, Math.max(1, Math.round(Number(a.days) || 30)));
  try {
    const list = await recentDisclosures(row.code, days);
    return {
      data: {
        name: row.name,
        period: `최근 ${days}일`,
        count: list.length,
        top: table(["날짜", "제목", "제출인"], list.slice(0, 15).map((d) => [d.date, d.title, d.filer])),
        note: "공시 제목 (금융감독원·거래소 공시, 네이버 증권 경유). 내용 해석·전망은 하지 말고 제목·날짜만 전해",
      },
    };
  } catch (e) {
    return { data: { error: `공시를 가져오지 못했어요 (${(e as Error).message.slice(0, 60)})` } };
  }
}

const MAX_PERIOD = 250; // 약 1년 (저장은 260거래일)
const iso = (dd: string) => `${dd.slice(0, 4)}-${dd.slice(4, 6)}-${dd.slice(6, 8)}`;
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** 기간(거래일) 1~250 — 2026-12-12 전엔 최소 5일이라 '2일 동안'이 5일로 계산됐음 */
export const clampPeriod = (v: unknown, def = 63) => Math.min(MAX_PERIOD, Math.max(1, Math.round(Number(v) || def)));
/** "2026-11-01" / "20261101" → "20261101" (아니면 null) */
const toDd = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const d = v.replace(/[^0-9]/g, "").slice(0, 8);
  return /^20\d{6}$/.test(d) ? d : null;
};

interface PeriodCalc {
  realN: number; // 실제 계산한 거래일 수
  first: string; // 기준일 (이날 종가 대비)
  last: string;
  missingDays: number; // 휴장일 달력 대비 빠진 날
  /** 요청한 시작일보다 데이터가 늦게 시작함 (저장 범위 밖) */
  truncated?: boolean;
  /** 기간 마지막 날의 시세 (종가·그날 등락) */
  lastRows: KrxDailyRow[];
  /** "시장:코드" → 기간 수익률·기간 평균 거래대금 (기간 내내 상장돼 있던 개별주만) */
  byKey: Map<string, { periodPct: number; avgTradeValue: number }>;
}

export interface PeriodSpec {
  days?: unknown; // 최근 n거래일
  from?: unknown; // 달력 기간 시작 (YYYY-MM-DD) — 있으면 days보다 우선
  to?: unknown; // 달력 기간 끝 (없으면 최신)
}

/** 기간 수익률 — 매일 등락률(FLUC_RT)을 이어 곱해 액면분할·무상증자 영향 없이. 최근 n거래일 또는 달력 기간 */
async function periodCalc(ctx: Ctx, spec: PeriodSpec): Promise<PeriodCalc | null> {
  const from = toDd(spec.from);
  let win: KrxSnapshot[];
  let truncated = false;
  if (from) {
    const latestDd = latest(ctx) ?? from;
    const end = (toDd(spec.to) ?? latestDd) > latestDd ? latestDd : (toDd(spec.to) ?? latestDd);
    if (end < from) return null;
    const need = countKrxTradingDays(iso(from), iso(end)) + 2; // 시작 전날(기준 종가) 포함 여유
    const pool = ctx.daysUntil
      ? await ctx.daysUntil(Math.min(MAX_PERIOD + 10, need), end)
      : (ctx.longDays ? await ctx.longDays(MAX_PERIOD + 10) : ctx.days).filter((d) => d.basDd <= end);
    const inRange = pool.filter((d) => d.basDd >= from && d.basDd <= end);
    const base = [...pool].reverse().find((d) => d.basDd < from);
    if (!inRange.length) return null;
    if (base) win = [base, ...inRange];
    else {
      win = inRange; // 시작일 이전 데이터가 없음 → 첫날 종가 기준
      truncated = true;
    }
  } else {
    const n = clampPeriod(spec.days);
    const all = ctx.longDays ? await ctx.longDays(n + 1) : ctx.days;
    win = all.slice(-(n + 1)); // [기준일 종가, 그 뒤 n거래일]
  }
  const realN = win.length - 1;
  if (realN < 1) return null;
  const first = win[0].basDd;
  const last = win[realN].basDd;
  const maps = win.map((d) => new Map(d.rows.map((r) => [`${r.market}:${r.code}`, r])));
  const byKey: PeriodCalc["byKey"] = new Map();
  for (const r of win[realN].rows) {
    if (!isIndividualStock(r)) continue;
    const key = `${r.market}:${r.code}`;
    if (!maps[0].has(key)) continue; // 기간 중 상장 → 제외
    const series = maps.slice(1).map((m) => m.get(key));
    if (series.some((x) => !x)) continue;
    const growth = series.reduce((g, x) => g * (1 + x!.changePct / 100), 1);
    const tvs = series.map((x) => x!.tradeValue).filter((v): v is number => typeof v === "number");
    byKey.set(key, { periodPct: (growth - 1) * 100, avgTradeValue: tvs.length ? tvs.reduce((s2, v) => s2 + v, 0) / tvs.length : 0 });
  }
  return { realN, first, last, truncated, lastRows: win[realN].rows, missingDays: Math.max(0, countKrxTradingDays(iso(first), iso(last)) - win.length), byKey };
}

/** 조건 설명용: "2026-10-31 종가 → 2026-11-30 종가 (20거래일)" */
const periodLabel = (pc: PeriodCalc) => `${iso(pc.first)} 종가 → ${iso(pc.last)} 종가 (${pc.realN}거래일)`;

const periodNote = (pc: PeriodCalc, asked: number) =>
  `등락률을 이어 곱한 수익률(액면분할 등 영향 없음). 기간 중 상장 종목 제외.${asked > pc.realN || pc.truncated ? ` 저장된 데이터 범위 때문에 ${iso(pc.first)}부터만 계산.` : ""}${
    pc.missingDays ? ` 기간 중 ${pc.missingDays}거래일 데이터가 빠져 있어 오차가 있을 수 있음.` : ""
  }`;

/** 기간 수익률 순위 */
async function periodReturns(ctx: Ctx, a: Record<string, unknown>): Promise<ToolResult> {
  const pc = await periodCalc(ctx, { days: a.days, from: a.fromDate, to: a.toDate });
  if (!pc) return { data: { error: "그 기간의 데이터가 없어요 (저장 범위 밖이거나 날짜가 잘못됨)" } };
  const dir = a.direction === "down" ? "down" : "up";
  type Row = KrxDailyRow & { periodPct: number; avgTradeValue: number };
  const lastRows = pc.lastRows;
  const universe: Row[] = [];
  for (const r of lastRows) {
    const p = pc.byKey.get(`${r.market}:${r.code}`);
    if (p && inMarket(r.market, a.market)) universe.push({ ...r, ...p });
  }
  // 기본 조건: 기간 평균 거래대금 10억 이상 (거래가 거의 없는 종목이 순위를 채우지 않게). 0을 주면 전체
  const minAvgEok = a.minAvgTradeValueEok === undefined || a.minAvgTradeValueEok === null || a.minAvgTradeValueEok === "" ? 10 : Number(a.minAvgTradeValueEok) || 0;
  const minAvg = minAvgEok > 0 ? minAvgEok * 1e8 : 0;
  const list = universe
    .filter((r) => r.avgTradeValue >= minAvg && mlOk(ctx, r.code, a.ml))
    .sort((x, y) => (dir === "up" ? y.periodPct - x.periodPct : x.periodPct - y.periodPct));
  const top = list.slice(0, clampLimit(a.limit));
  const word = dir === "up" ? "상승률 높은 순" : "하락률 큰 순";
  const conds = [`${periodLabel(pc)} ${word}`];
  if (minAvg) conds.push(`기간 평균 거래대금 ${minAvgEok}억 이상${a.minAvgTradeValueEok === undefined ? " (기본 조건)" : ""}`);
  if (a.market && a.market !== "ALL") conds.push(a.market === "KOSPI" ? "코스피" : "코스닥");
  if (a.ml && a.ml !== "any") conds.push(`ML ${a.ml === "top" ? "상위" : "주의"}`);
  return {
    data: {
      basDd: pc.last,
      conditions: conds,
      note: periodNote(pc, toDd(a.fromDate) ? 0 : clampPeriod(a.days)),
      stats: {
        count: list.length,
        byMarket: { 코스피: list.filter((r) => r.market === "KOSPI").length, 코스닥: list.filter((r) => r.market === "KOSDAQ").length },
        medianPeriodPct: r1(median(list.map((r) => r.periodPct))),
        upShare: `${Math.round((list.filter((r) => r.periodPct > 0).length / (list.length || 1)) * 100)}%`,
        allStocksMedianPeriodPct: r1(median(universe.map((r) => r.periodPct))), // 비교 기준: 같은 시장 전체 중앙값
      },
      top: table(
        ["종목", "시장", "종가", "기간%", "기간평균거래대금억", "오늘%", "ML"],
        top.map((r) => [r.name, r.market, r.close, r1(r.periodPct), eokNum(r.avgTradeValue), r.changePct, gradeOf(ctx, r.code)])
      ),
    },
    cards: {
      title: `${toDd(a.fromDate) ? `${iso(pc.first).slice(5)}~${iso(pc.last).slice(5)}` : `${pc.realN}거래일`} 수익률 ${dir === "up" ? "상위" : "하위"}${minAvg ? ` · 평균 거래대금 ${minAvgEok}억+` : ""} (${list.length}종목)`,
      items: list.map((r) => ({
        code: r.code,
        name: r.name,
        market: r.market,
        sub: `${pct(r.periodPct)} · 평균 ${eokNum(r.avgTradeValue).toLocaleString("ko-KR")}억${gradeOf(ctx, r.code) ? ` · ML ${gradeOf(ctx, r.code)}` : ""}`,
        chg: r.changePct,
        tv: eokNum(r.tradeValue ?? 0),
        per: r1(r.periodPct),
      })),
    },
  };
}

type Impl = (ctx: Ctx, args: Record<string, unknown>, compact?: boolean) => ToolResult | Promise<ToolResult>;
/** ML 조건을 걸었는데 오늘 ML 등급이 아직 없으면(보통 저녁 8시쯤 계산) 0개라고 하지 않고 그렇게 알림 (2026-12-12 검토: 데이터 부족을 0개로 말하던 것) */
export function mlNotReady(ctx: Ctx, ml: unknown): string | null {
  if (ml !== "top" && ml !== "caution") return null;
  const d = latest(ctx);
  if (ctx.ml && ctx.ml.basDd === d) return null;
  const md = (x?: string) => (x ? `${Number(x.slice(4, 6))}/${Number(x.slice(6, 8))}` : "");
  return `${md(d)} ML 등급이 아직 계산되지 않아서 ML 조건으로 찾을 수 없어요 (보통 저녁 8시쯤 계산돼요${ctx.ml ? `, 지금 있는 건 ${md(ctx.ml.basDd)} 등급` : ""})`;
}

const withMlCheck = (impl: Impl): Impl => async (ctx, a) => {
  const err = mlNotReady(ctx, a.ml);
  return err ? { data: { basDd: latest(ctx), error: err } } : impl(ctx, a);
};

/** 차트 모양 찾기 (2026-12-14): 사진에서 읽은 봉 모양(또는 대화로 고친 모양)과 오늘까지 마지막 N봉이 닮은 종목 — 같은 색 순서 중 모양이 닮은 순.
 *  색이 딱 맞는 종목이 없으면 1개(8봉 이상은 2개)까지 다른 것으로 넓힘 */
async function matchCandles(ctx: Ctx, a: Record<string, unknown>): Promise<ToolResult> {
  const num = (v: unknown) => (v === undefined || v === null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const basDd = latest(ctx);
  const fail = (error: string) => ({ data: { basDd, error } });
  let pattern = parsePattern(a.pattern);
  if (!pattern) return { data: { basDd: latest(ctx), error: "봉 모양이 없어요 — 차트 사진을 올리거나 '음봉 음봉 양봉'처럼 말해 주세요" } };
  const last = num(a.last);
  if (last != null) {
    if (last < 2 || !Number.isInteger(last)) return fail("비교할 봉 수를 2개 이상의 정수로 알려 주세요.");
    if (last > pattern.length) return fail(`지금 읽은 봉은 ${pattern.length}개예요. 더 길게 보려면 사진을 다시 올려 주세요.`);
    pattern = pattern.slice(-last);
  }
  pattern = applyColors(pattern, a.colors);
  const n = pattern.length;
  const need = a.minVolRatio != null ? Math.max(n, 21) : n;
  const hist = (ctx.longDays ? await ctx.longDays(need) : ctx.days).slice(-need);
  if (hist.length < need) return fail(`비교에 필요한 ${need}거래일 중 ${hist.length}일치 시세만 있어요.`);
  if (!basDd || hist.at(-1)?.basDd !== basDd || hist.some((d, i) => i && d.basDd <= hist[i - 1].basDd) ||
      countKrxTradingDays(iso(hist[0].basDd), iso(basDd)) !== need) {
    return fail("시세 날짜가 이어지지 않아 마지막 봉을 정확하게 비교할 수 없어요.");
  }
  const lastRows = (ctx.days.at(-1)?.rows ?? []).filter(isIndividualStock);
  const byCode = new Map(lastRows.map((r) => [r.code, r]));
  if (!lastRows.length) return fail("기준일에 비교할 종목 시세가 없어요.");
  const minTv = num(a.minTradeValueEok);
  const minSim = num(a.minSimilarity);
  const explicit = num(a.allowMiss);
  if (explicit != null && (!Number.isInteger(explicit) || explicit < 0 || explicit > 3)) return fail("색 차이는 0~3개까지 허용할 수 있어요.");
  if (minSim != null && (minSim < 0 || minSim > 100)) return fail("닮음은 0~100%로 지정해 주세요.");

  // 첫 사진 질문의 추가 조건도 기존 종목 검색과 같은 방식으로 적용한다.
  const extraKeys = ["todayChange", "minTodayChangePct", "maxTodayChangePct", "aboveMa", "belowMa", "minVolRatio", "volumeBasis",
    "investor", "investorSide", "investorDays"];
  const extra = Object.fromEntries(extraKeys.filter(k => a[k] != null).map(k => [k, a[k]]));
  const notes: string[] = [];
  let extraConds: string[] = [];
  let eligible: Set<string> | undefined;
  if (Object.keys(extra).length) {
    if ((a.aboveMa != null || a.belowMa != null) && (await ctx.derived?.())?.basDd !== basDd) return fail("기준일의 이동평균선 자료가 없어요.");
    if (a.investorDays != null) {
      const k = Number(a.investorDays);
      if (ctx.flows.length < k || ctx.flows.slice(-k).some((f, i) => f.basDd !== ctx.days.at(i - k)?.basDd)) {
        return fail(`시세와 같은 날짜의 수급 ${k}일치가 필요해요.`);
      }
    }
    if (a.minVolRatio != null && hist.some(d => !d.rows.some(r => (r.volume ?? 0) > 0))) return fail("거래량을 비교할 21거래일치 자료가 부족해요.");
    const result = await screen(ctx, extra);
    const data = result.data as { error?: string; conditions?: string[]; dataNotes?: string[] };
    if (data.error || !result.cards) return fail(data.error ?? "추가 조건에 필요한 자료가 부족해요.");
    extraConds = data.conditions ?? [];
    notes.push(...(data.dataNotes ?? []));
    eligible = new Set(result.cards.items.map(r => r.code));
  }
  const buyer = a.buyer;
  if (buyer === "foreign" || buyer === "institution") {
    const flow = ctx.flows.at(-1);
    if (flow?.basDd !== basDd || !flow.rows.length) return fail("기준일의 수급 자료가 없어 순매수를 확인할 수 없어요.");
    const buyers = flow.rows.filter(r => (r[buyer]?.[0] ?? 0) > 0);
    eligible = new Set(buyers.filter(r => !eligible || eligible.has(r.code)).map(r => r.code));
    extraConds.push(buyer === "foreign" ? "오늘 외국인 순매수" : "오늘 기관 순매수");
  }
  const codes = new Set(lastRows.filter(r => inMarket(r.market, a.market) && mlOk(ctx, r.code, a.ml) &&
    (minTv == null || (r.tradeValue ?? 0) >= minTv * 1e8) && (!eligible || eligible.has(r.code))).map(r => r.code));
  const win = hist.slice(-n);
  const series = buildSeries(win, codes);
  // 보정 시 누락된 시가·고가·저가를 종가로 채우기 전에 원본을 확인한다.
  for (const d of win) for (const r of d.rows) {
    if (!r.open || !r.high || !r.low || (!r.tradeValue && r.high === r.low)) series.delete(r.code);
  }
  for (const [code, s] of series) if (s.A.length < n || Math.max(...s.h) <= Math.min(...s.l)) series.delete(code);
  if (codes.size && !series.size) return fail(`조건에 맞는 종목 중 최근 ${n}거래일의 봉을 모두 비교할 수 있는 종목이 없어요.`);
  if (codes.size > series.size) notes.push(`시세 부족·거래 정지 등으로 ${codes.size - series.size}종목은 비교에서 제외했어요`);

  // 두 판독 경로에 같은 모양 점수를 쓴다. 사진에만 있는 가격 눈금은 설명용이다.
  let allow = explicit ?? 0;
  const matches = () => matchAll(series, pattern, { allowMiss: allow }).filter(r => minSim == null || r.sim >= minSim);
  let rows = matches();
  while (explicit == null && !rows.length && series.size && allow < (n >= 8 ? 2 : 1) && n >= 3) {
    allow++;
    rows = matches();
  }
  const widened = explicit == null && allow > 0 && rows.length > 0;
  if (widened) notes.push(`색이 딱 맞는 종목이 없어 봉 색이 ${allow}개까지 다른 것도 넣었어요`);
  if (!rows.length && explicit == null) allow = 0;
  const near = rows.filter((r) => r.near);
  const gapAll = n - 1;
  const gapBest = near[0]?.gapHit ?? 0;
  const requested = num(a.limit);
  const shown = requested == null ? rows : rows.slice(0, Math.max(1, Math.round(requested)));
  const conds = [
    `봉 ${n}개 모양 (${describePattern(pattern)}, 마지막이 오늘)`,
    `봉 사이 ${describeGaps(pattern)}`,
    ...(allow ? [`봉 색 ${allow}개까지 달라도${widened ? " (딱 맞는 종목이 없어 넓힘)" : ""}`] : explicit === 0 ? ["봉 색 모두 일치"] : []),
    ...(a.market && a.market !== "ALL" ? [a.market === "KOSPI" ? "코스피" : "코스닥"] : []),
    ...(a.ml === "top" || a.ml === "caution" ? [a.ml === "top" ? "ML 상위" : "ML 주의"] : []),
    ...(minTv != null ? [`오늘 거래대금 ${minTv}억 이상`] : []),
    ...(minSim != null ? [`닮음 ${minSim}% 이상`] : []),
    ...extraConds,
    ...(requested != null ? [`상위 ${requested}종목`] : []),
  ];
  return {
    data: {
      basDd: latest(ctx),
      conditions: conds,
      pattern: encodePattern(pattern),
      count: rows.length,
      near: near.length, // 모양과 봉 사이 간격까지 닮은 종목 (나머지 count − near 개는 봉 색 순서만 같음)
      nearGaps: near.length ? `${gapBest}/${gapAll}` : null,
      compared: series.size,
      ...(notes.length ? { note: notes.join(". ") } : {}),
      top: table(
        ["종목", "닮음%", "색다름", "오늘%", "거래대금억", "구간변동%", "맞은간격", "간격까지닮음"],
        shown.slice(0, 20).map((r) => {
          const row = byCode.get(r.code)!;
          return [row.name, r.sim, r.miss, Math.round(row.changePct * 100) / 100, eokNum(row.tradeValue ?? 0), r.rangePct, `${r.gapHit}/${gapAll}`, r.near ? "예" : "아니오"];
        }),
      ),
    },
    cards: {
      title: `닮은 모양 (봉 ${n}개, 오늘까지) ${near.length && near.length < rows.length ? `${near.length.toLocaleString("ko-KR")}종목 · 색 순서만 같은 것까지 ` : ""}${rows.length.toLocaleString("ko-KR")}종목${shown.length < rows.length ? ` 중 상위 ${shown.length}개` : ""}`,
      pattern,
      items: shown.map((r) => {
        const row = byCode.get(r.code)!;
        return {
          code: r.code,
          name: row.name,
          market: row.market,
          sub: `닮음 ${r.sim}% · 오늘 ${pct(row.changePct, 2)}${r.miss ? ` · 색 ${r.miss}개 다름` : ""}${r.gapHit === gapAll ? " · 간격 맞음" : ` · 간격 ${gapAll}곳 중 ${r.gapHit}곳`}`,
          near: r.near,
          chg: row.changePct,
          tv: eokNum(row.tradeValue ?? 0),
          bars: r.bars.map((b) => [b.o, b.h, b.l, b.c] as [number, number, number, number]),
        };
      }),
    },
  };
}

export const TOOL_IMPL: Record<string, Impl> = {
  match_candles: withMlCheck(matchCandles),
  find_streak_movers: withMlCheck(movers),
  find_investor_streaks: withMlCheck(flows),
  find_reversal_patterns: withMlCheck(patterns),
  screen_stocks: withMlCheck(screen),
  get_stock: stock,
  market_summary: (ctx) => summary(ctx),
  rank_period_returns: withMlCheck(periodReturns),
  sector_summary: sectorSummary,
  index_status: indexStatus,
  rank_investor_net: withMlCheck(investorNet),
  compare_stocks: compareStocks,
  get_disclosures: disclosures,
};

// ───────── Gemini function declarations ─────────
const S = (type: string, description: string, extra: Record<string, unknown> = {}) => ({ type, description, ...extra });
const MARKET = S("STRING", "시장 (기본 ALL)", { enum: ["KOSPI", "KOSDAQ", "ALL"] });
const ML = S("STRING", "ML 공개 등급 (top 상위, caution 주의, any 전체=기본). 보류는 상위·주의에서 제외", { enum: ["top", "caution", "any"] });
const DAYS = S("INTEGER", "정확히 며칠 연속 (2~5)");
const LIMIT = S("INTEGER", "표 종목 수 (기본 10, 최대 20; 통계는 전체)");
const INVESTOR = S("STRING", "individual 개인, foreign 외국인, institution 기관, foreignInst 외국인+기관 동시", {
  enum: ["individual", "foreign", "institution", "foreignInst"],
});
const SIDE = S("STRING", "buy 순매수(기본), sell 순매도", { enum: ["buy", "sell"] });
const PERIOD = S("INTEGER", "최근 N거래일 (1주≈5, 1달≈21, 3달≈63, 6달≈125, 1년≈250)");
const STOCK = S("STRING", "종목명 또는 6자리 코드");
// 이름만으로 뜻이 분명한 조건은 설명 없이 (보내는 글자 수 줄이기)
const N = { type: "NUMBER" };
const I = { type: "INTEGER" };
const B = { type: "BOOLEAN" };
const T = { type: "STRING" };

export const TOOL_DECLS = [
  {
    name: "find_streak_movers",
    description: "정확히 N거래일 연속 상승/하락 종목 + 묶음 통계·과거 성과",
    parameters: { type: "OBJECT", properties: { direction: S("STRING", "up 상승, down 하락", { enum: ["up", "down"] }), days: DAYS, market: MARKET, ml: ML, limit: LIMIT }, required: ["direction", "days"] },
  },
  {
    name: "find_investor_streaks",
    description: "투자자별 정확히 N거래일 연속 순매수/순매도 종목(금액 기준) + 누적액·과거 성과",
    parameters: { type: "OBJECT", properties: { investor: INVESTOR, side: SIDE, days: DAYS, market: MARKET, ml: ML, limit: LIMIT }, required: ["investor", "side", "days"] },
  },
  {
    name: "find_reversal_patterns",
    description: "최근 3일 반등 패턴: ① -N% 이상 하락 → ② 더 작은 하락 → ③ 상승해 ①의 종가 위 마감",
    parameters: { type: "OBJECT", properties: { minDrop: S("INTEGER", "①의 최소 하락폭 % (3, 5, 7)"), market: MARKET, ml: ML, limit: LIMIT }, required: [] },
  },
  {
    name: "screen_stocks",
    description: "만능 검색: 여러 조건을 모두(AND) 만족하는 종목을 찾아 정렬. 조건이 2개 이상이면 이 도구 한 번으로. 안 쓰는 조건은 비워 둬",
    parameters: {
      type: "OBJECT",
      properties: {
        priceDirection: S("STRING", "가격 연속 방향", { enum: ["up", "down"] }),
        priceDays: S("INTEGER", "가격 정확히 N일 연속 (2~5)"),
        investor: INVESTOR,
        investorSide: SIDE,
        investorDays: S("INTEGER", "수급 정확히 N일 연속 (2~5). 'N일 연속'이라고 말할 때만 — 비우면 오늘 하루 순매수·순매도"),
        reversalMinDrop: S("INTEGER", "반등 패턴 ① 최소 하락폭 (3, 5, 7)"),
        periodDays: PERIOD,
        periodFrom: S("STRING", "기간 달력 시작 YYYY-MM-DD (periodDays 대신)"),
        periodTo: T,
        minPeriodReturnPct: N,
        maxPeriodReturnPct: N,
        minAvgTradeValueEok: S("INTEGER", "기간 평균 일 거래대금 최소 (억)"),
        minTradeValueEok: I,
        maxTradeValueEok: S("INTEGER", "그날 거래대금 최대 (억; '500억~1000억' → min 500, max 1000)"),
        minMktcapEok: S("INTEGER", "시가총액 최소 (억; 1천억=1000, 1조=10000)"),
        asOfDate: S("STRING", "지난 거래일 기준으로 찾기 YYYY-MM-DD ('어제 5% 갭상승한 종목'처럼 조건 전체를 그날 기준으로, 휴장이면 그 전 거래일). '어제 음봉 오늘 양봉'처럼 날짜별 모양엔 쓰지 마"),
        maxMktcapEok: S("INTEGER", "시가총액 최대 (억)"),
        todayChange: S("STRING", "오늘 상승/하락만", { enum: ["up", "down"] }),
        minTodayChangePct: N,
        maxTodayChangePct: N,
        industry: S("STRING", "KRX 업종 (일부만 써도 됨, 예: 전기·전자, 반도체, 제약)"),
        minPer: N,
        maxPer: S("NUMBER", "PER 최대 (적자 제외)"),
        minPbr: N,
        maxPbr: N,
        minDividendYield: N,
        aboveMa: S("INTEGER", "종가가 이 이평선 위 (20, 60, 120)"),
        belowMa: S("INTEGER", "종가가 이 이평선 아래 (20, 60, 120)"),
        minRsi: N,
        maxRsi: N,
        near52wHighPct: S("NUMBER", "52주 최고가 대비 몇 % 이내"),
        newHigh52w: B,
        newLow52w: B,
        maCross: S("STRING", "이평선 교차: golden 골든크로스, dead 데드크로스", { enum: ["golden", "dead"] }),
        maFast: S("INTEGER", "교차 단기선 (2~120일 아무 기간, 예: 3·5·10·20; 기본 5)"),
        maSlow: S("INTEGER", "교차 장기선 (2~120일, 단기선보다 길게, 예: 5·10·20·60·120; 기본 20)"),
        crossWithinDays: S("INTEGER", "교차가 오늘 포함 최근 며칠 안 (기본 1)"),
        turnUp: S("STRING", "OBV·MACD 상승 전환(마지막 신호 ▲): both 두 지표 모두(날짜는 달라도 됨), macd·obv 하나만", { enum: ["both", "macd", "obv"] }),
        turnWithinDays: S("INTEGER", "그 전환이 오늘 포함 최근 며칠 안 (기본 1 = 오늘, 0 = 며칠 됐든 지금 ▲면 전부)"),
        turnMinDays: S("INTEGER", "전환된 지 며칠째부터 (오늘 = 1일째). 2~3일째 → 2와 turnWithinDays 3, 5일 이상 → 5와 turnWithinDays 0"),
        minTurnDayPct: S("NUMBER", "전환된(맞춰진) 날 등락 최소 %"),
        maxTurnDayPct: N,
        maTurn: S("STRING", "이평선 방향 전환: up 내리다 고개 듦, down 오르다 꺾임", { enum: ["up", "down"] }),
        maTurnPeriod: S("INTEGER", "방향 전환 이평선 (2~120일; 기본 20)"),
        priorDays: S("INTEGER", "어제까지 N거래일 (오늘 제외) — 'N일 동안 X% 하락 후 오늘…'"),
        priorEndDaysAgo: S("INTEGER", "priorDays·priorDownStreak·priorUpStreak 구간이 끝나는 날: 1 어제(기본), M = M거래일 전 — 'N일 하락 후 M일 (연속) 상승'이면 M (뒤의 M일과 겹치지 않게)"),
        minPriorReturnPct: S("NUMBER", "어제까지 N거래일 등락 최소 %"),
        maxPriorReturnPct: N,
        priorDownStreak: S("INTEGER", "어제까지 N일 이상 연속 하락 (전날보다 내린 날. 'N연속 음봉'은 candleSeq)"),
        priorUpStreak: I,
        lowestInDays: S("INTEGER", "오늘 장중 저가가 최근 N거래일 최저"),
        highestInDays: I,
        candle: S("STRING", "오늘 봉 (bullish 양봉, bearish 음봉)", { enum: ["bullish", "bearish"] }),
        prevCandle: S("STRING", "어제 봉", { enum: ["bullish", "bearish"] }),
        minBodyPct: S("NUMBER", "오늘 몸통 크기 최소 % (장대봉)"),
        minUpperWickPct: S("NUMBER", "윗꼬리 최소 % (올랐다 밀린 폭)"),
        minLowerWickPct: S("NUMBER", "아랫꼬리 최소 % (빠졌다 회복한 폭)"),
        maxUpperWickPct: S("NUMBER", "윗꼬리 최대 % ('윗꼬리 3% 이내' → 3)"),
        maxLowerWickPct: N,
        maxLowVsOpenPct: S("NUMBER", "장중 저가가 시가 대비 % 이하 (음수, '시가대비 5% 하락한 저가' → -5)"),
        maxCloseVsHighPct: S("NUMBER", "종가가 장중 고가보다 그만큼 이상 낮음 (음수, '고가에서 5% 하락' → -5)"),
        minCloseVsHighPct: S("NUMBER", "종가가 장중 고가에서 그만큼 안쪽 (음수, '고가에서 3% 이내' → -3, '1~3% 하락' → min -3·max -1)"),
        rangeDays: S("INTEGER", "최근 N거래일 최고가와 최저가의 차이를 볼 기간 ('5거래일 고가·저가 폭이 작은' → 5)"),
        minRangePct: N,
        maxRangePct: S("NUMBER", "그 차이 최대 % (안 말하면 비워 둠: 기간에 맞춘 기본값)"),
        minCloseVsLowPct: S("NUMBER", "종가가 그날 장중 저가보다 % 이상 높음 ('오늘 저가보다 5% 이상 위 종가'·'오늘 저점에서 10% 오른' → 10)"),
        maxCloseVsLowPct: N,
        maxLowVsPrevPct: S("NUMBER", "장중 저가가 전일 종가 대비 % 이하 (음수, '전일 종가보다 5% 빠졌다가' → -5)"),
        minHighVsPrevPct: S("NUMBER", "장중 고가가 전일 종가 대비 % 이상 ('장중 10% 넘게 올랐던' → 10)"),
        minLowerWickToBody: S("NUMBER", "아랫꼬리가 몸통의 N배 이상 (망치형 2)"),
        minUpperWickToBody: S("NUMBER", "윗꼬리가 몸통의 N배 이상 (역망치형 2)"),
        maxUpperWickToBody: S("NUMBER", "윗꼬리가 몸통의 N배 이하 (망치형 0.5)"),
        maxLowerWickToBody: S("NUMBER", "아랫꼬리가 몸통의 N배 이하 (역망치형 0.5)"),
        minGapPct: S("NUMBER", "시가 갭 최소 %"),
        maxGapPct: N,
        volumeBasis: S("STRING", "배수 기준 (volume 거래량, value 거래대금=기본)", { enum: ["volume", "value"] }),
        minVolRatio: S("NUMBER", "오늘 / 직전 20일 평균 배수 최소 (거래량 급증)"),
        maxVolRatio: N,
        volumeDownDays: S("INTEGER", "거래량 오늘까지 N일 연속 감소"),
        volumeUpDays: I,
        netDays: S("INTEGER", "순매수 금액 기간: 1 오늘(기본), N 최근 N일 합"),
        minForeignNetEok: S("NUMBER", "외국인 순매수 최소 (억)"),
        minInstNetEok: N,
        minIndividualNetEok: N,
        minForeignInstNetEok: S("NUMBER", "외국인+기관 합 최소 (억)"),
        maxForeignNetEok: S("NUMBER", "외국인 순매수 최대 (억, 순매도는 음수)"),
        maxInstNetEok: N,
        lowDays: S("INTEGER", "저점 기간: 오늘 포함 최근 N거래일 최저가 (기본 20)"),
        minFromLowPct: S("NUMBER", "오늘 종가가 그 기간 최저가보다 N% 이상 위 ('저점에서 10% 상승' → 10)"),
        maxFromLowPct: N,
        minLowDaysAgo: S("INTEGER", "그 최저가가 며칠 전 이상 (0 오늘, 1 어제)"),
        maxLowDaysAgo: S("INTEGER", "그 최저가가 며칠 전 이하 ('저점에서 5일째' → min 5·max 5, '저점 찍고 이틀 안' → max 2)"),
        highDays: S("INTEGER", "고점 기간: 오늘 포함 최근 N거래일 최고가 (기본 20)"),
        minFromHighPct: N,
        maxFromHighPct: S("NUMBER", "오늘 종가가 기간 최고가 대비 % 이하 ('고점에서 20% 빠진' → -20)"),
        candleSeq: S("STRING", "봉 순서 (오래된→오늘, 오늘로 끝남): 양 양봉, 음 음봉, 도 도지(몸통 아주 작음), * 아무거나. 예 '음음양', '음음음도'"),
        seqPcts: S("STRING", "candleSeq 봉마다 그날 등락 폭 % (쉼표로 봉 수만큼, 안 말한 봉은 *): '15%양봉 음봉 음봉' → candleSeq 양음음 + seqPcts '15,*,*'"),
        seqBreaksFirst: S("BOOLEAN", "candleSeq 마지막 봉 종가가 첫 봉 몸통 위를 넘음 ('마지막 양봉이 첫 음봉을 넘어서는')"),
        changeSeq: S("STRING", "전날 대비 등락 순서 (오래된→오늘): 상 오름, 하 내림, * 아무거나. 예 '하하상상'"),
        seqUpMinPct: S("NUMBER", "changeSeq '상' 날마다 최소 % ('2일 연속 5~10% 상승' → 5)"),
        seqUpMaxPct: N,
        seqDownMinPct: S("NUMBER", "changeSeq '하' 날마다 최소 하락폭 % (양수)"),
        engulfing: S("STRING", "장악형 (오늘 몸통이 어제 몸통을 완전히 덮음): bullish 상승, bearish 하락", { enum: ["bullish", "bearish"] }),
        trend: S("STRING", "꾸준한 추세: up 우상향(꾸준히 오름), down 우하향 — 수익률만이 아니라 추세선에 붙어 움직였는지", { enum: ["up", "down"] }),
        trendDays: S("INTEGER", "추세·최대 낙폭 기간: 오늘 포함 최근 N거래일 (10~125, 기본 60; 6개월 = 125)"),
        minTrendFit: S("NUMBER", "꾸준함 최소 0~100 (기본 70, '아주 꾸준히' → 85)"),
        maxDrawdownPct: S("NUMBER", "그 기간 고점 대비 최대 하락폭 % 이하 (양수, '큰 하락 없이' → 15)"),
        maAligned: S("STRING", "이평선 정배열 bull(종가>5>20>60>120일) / 역배열 bear", { enum: ["bull", "bear"] }),
        maCrossList: S("ARRAY", "이평선 3개 이상 차례로 교차 (예 [5,20,60] → 오늘 5>20>60일선 차례로 놓였고 그 교차 중 마지막이 crossWithinDays(기본 5) 안; maCross dead면 반대)", { items: { type: "INTEGER" } }),
        maGapFast: S("INTEGER", "이평선 간격의 빠른 선: 1 종가(이격도), 2~120 이평선"),
        maGapSlow: S("INTEGER", "이평선 간격의 느린 선 (2~120; 기본 20)"),
        minMaGapPct: S("NUMBER", "(빠른 선 ÷ 느린 선 − 1) × 100 최소"),
        maxMaGapPct: S("NUMBER", "같은 값 최대 ('5일선이 9일선보다 20% 아래' → -20)"),
        prevMinLowerWickToBody: S("NUMBER", "어제 아랫꼬리가 몸통의 N배 이상 (어제 망치형)"),
        prevMinUpperWickToBody: S("NUMBER", "어제 윗꼬리가 몸통의 N배 이상"),
        prevMaxUpperWickToBody: S("NUMBER", "어제 윗꼬리가 몸통의 N배 이하 (어제 망치형 0.5)"),
        prevMaxLowerWickToBody: N,
        fvg: S("STRING", "FVG(봉 3개 사이 빈 구간): bullish 상승(첫 봉 고가 < 셋째 봉 저가), bearish 하락", { enum: ["bullish", "bearish"] }),
        fvgDays: S("INTEGER", "FVG 셋째 봉이 오늘 포함 최근 N거래일 안 (기본 3)"),
        fvgFilledOk: S("BOOLEAN", "true면 그 뒤에 빈 구간을 메운 것도 포함 (기본은 아직 안 메운 것만)"),
        minFvgPct: S("NUMBER", "FVG 빈 구간 크기 최소 %"),
        lowRiseDays: S("INTEGER", "저점 상승 비교 전체 기간: 오늘 포함 최근 N거래일 (30~125, 기본 105 ≈ 5개월; 1개월 ≈ 21)"),
        lowRiseRecent: S("INTEGER", "그중 '최근 저점' 기간 (5~60, 기본 20) — 앞 나머지 기간의 저점과 비교"),
        minLowRisePct: S("NUMBER", "최근 저점이 앞 기간 저점보다 N% 이상 높음 ('5개월 동안 저점이 10~50% 상승' → 10)"),
        maxLowRisePct: N,
        market: MARKET,
        ml: ML,
        sortBy: S("STRING", "정렬 (기본 changeDesc 오늘 상승률)", {
          enum: ["changeDesc", "changeAsc", "tradeValue", "periodDesc", "periodAsc", "avgTradeValue", "investorNet", "rangeAsc", "rangeDesc"],
        }),
        limit: LIMIT,
      },
      required: [],
    },
  },
  {
    name: "match_candles",
    description:
      "차트 모양 찾기: 봉 모양(오래된→최근, 마지막이 오늘)과 오늘까지 마지막 N봉이 닮은 종목을 닮은 순으로. 차트 사진에서 읽은 모양이나 [직전 조회]의 pattern을 그대로 쓰고, 고치라는 말만 바꿔",
    parameters: {
      type: "OBJECT",
      properties: {
        pattern: S("STRING", "봉 모양 문자열 그대로 (예 '음:62,95,40,45 양:45,70,44,68' — 색:시가,고가,저가,종가 0~100). [직전 조회]에서 복사"),
        last: S("INTEGER", "마지막 N개만 쓰기 ('마지막 5개로')"),
        colors: S("STRING", "봉 색만 고치기: 봉 수만큼 양·음·도 ('세 번째는 음봉' → 그 자리만 바꾼 전체, 예 '음음음양')"),
        allowMiss: S("INTEGER", "봉 색이 몇 개까지 달라도 되나 (기본 0)"),
        minSimilarity: S("NUMBER", "닮음 % 최소 ('90% 이상만')"),
        rangePct: S("NUMBER", "사진의 구간 변동 폭 % ([직전 조회]에 있으면 그대로)"),
        minTradeValueEok: I,
        market: MARKET,
        ml: ML,
        limit: LIMIT,
      },
      required: ["pattern"],
    },
  },
  {
    name: "get_stock",
    description: "한 종목 자세히: 업종·밸류, 시세·거래대금, 기간 수익률·이평선·RSI·52주, 최근 5·20거래일 최고가·최저가와 그날, 최근 6일 시가·고가·저가, 투자자별 수급, ML 등급",
    parameters: { type: "OBJECT", properties: { query: STOCK }, required: ["query"] },
  },
  {
    name: "rank_period_returns",
    description: "기간 수익률 순위 (최근 N거래일 또는 달력 기간). 기본으로 기간 평균 거래대금 10억 미만 제외",
    parameters: {
      type: "OBJECT",
      properties: {
        days: PERIOD,
        fromDate: S("STRING", "달력 기간 시작 YYYY-MM-DD (days보다 우선)"),
        toDate: S("STRING", "달력 기간 끝 YYYY-MM-DD"),
        direction: S("STRING", "up 상승률 순(기본), down 하락률 순", { enum: ["up", "down"] }),
        minAvgTradeValueEok: S("INTEGER", "기간 평균 일 거래대금 최소 (억; 기본 10, 0이면 전체)"),
        market: MARKET,
        ml: ML,
        limit: LIMIT,
      },
      required: [],
    },
  },
  {
    name: "sector_summary",
    description: "업종(KRX 분류) 요약. industry를 주면 그 업종 통계·종목, 비우면 업종 순위",
    parameters: {
      type: "OBJECT",
      properties: {
        industry: S("STRING", "업종 이름 일부"),
        market: MARKET,
        sortBy: S("STRING", "업종 순위 정렬 (기본 changeDesc)", { enum: ["changeDesc", "changeAsc", "tradeValue", "ret20"] }),
        limit: LIMIT,
      },
      required: [],
    },
  },
  {
    name: "index_status",
    description: "지수(코스피·코스닥 등) 종가·등락·5/20/60일 수익률·최근 흐름",
    parameters: {
      type: "OBJECT",
      properties: {
        names: S("STRING", "지수 이름 (쉼표로 여러 개, 비우면 대표 4개)"),
        days: S("INTEGER", "추가로 볼 기간 수익률 (거래일)"),
      },
      required: [],
    },
  },
  {
    name: "rank_investor_net",
    description: "투자자 기간 누적 순매수(도) 금액 순위 — 연속 여부와 무관한 기간 합계",
    parameters: {
      type: "OBJECT",
      properties: {
        investor: INVESTOR,
        side: SIDE,
        days: S("INTEGER", "최근 N거래일 (기본 20)"),
        fromDate: S("STRING", "달력 기간 시작 YYYY-MM-DD"),
        toDate: S("STRING", "달력 기간 끝 YYYY-MM-DD"),
        market: MARKET,
        ml: ML,
        limit: LIMIT,
      },
      required: ["investor"],
    },
  },
  {
    name: "compare_stocks",
    description: "종목 2~5개 나란히 비교 (수익률·52주·밸류·수급·변동성·ML)",
    parameters: {
      type: "OBJECT",
      properties: { queries: { type: "ARRAY", items: { type: "STRING" }, description: "종목명 또는 코드 2~5개" } },
      required: ["queries"],
    },
  },
  {
    name: "get_disclosures",
    description: "종목 최근 공시 제목·날짜 (내용 해석·전망은 하지 마)",
    parameters: {
      type: "OBJECT",
      properties: { query: STOCK, days: S("INTEGER", "최근 며칠 (기본 30, 최대 90)") },
      required: ["query"],
    },
  },
  {
    name: "market_summary",
    description: "오늘 장 요약: 시장별 상승·하락 수, 거래대금·등락 상위, 연속·수급·반등·ML 개수",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
];

// ───────── 생각 과정 표시용: 도구 호출을 사람이 읽는 한 줄로 ─────────
export const TOOL_TITLE: Record<string, string> = {
  find_streak_movers: "연속 상승·하락 종목 찾기",
  find_investor_streaks: "투자자 연속 수급 찾기",
  find_reversal_patterns: "반등 패턴 찾기",
  screen_stocks: "여러 조건 겹쳐 찾기",
  get_stock: "종목 자세히 보기",
  market_summary: "오늘 장 전체 보기",
  rank_period_returns: "기간 수익률 순위 보기",
  match_candles: "닮은 봉 모양 찾기",
  sector_summary: "업종별 요약",
  index_status: "지수 흐름",
  rank_investor_net: "누적 순매수·순매도 순위",
  compare_stocks: "종목 비교",
  get_disclosures: "공시 조회",
};

export interface ToolStep {
  title: string; // 무엇을 했는지
  detail: string; // 어떤 조건으로
  result: string; // 무엇을 얻었는지
}

export function describeToolStep(name: string, args: Record<string, unknown>, data: unknown): ToolStep {
  const d = (data ?? {}) as Record<string, unknown>;
  const title = TOOL_TITLE[name] ?? name;
  let detail: string;
  if (typeof d.condition === "string") detail = d.condition;
  else if (Array.isArray(d.conditions)) detail = d.conditions.join(" · ");
  else if (name === "get_stock") detail = `"${String(args.query ?? "")}" 검색`;
  else if (name === "market_summary") detail = "코스피·코스닥 전 종목";
  else detail = "";
  if (d.basDd && typeof d.basDd === "string") detail += `${detail ? " · " : ""}${d.basDd.slice(4, 6)}월 ${Number(d.basDd.slice(6, 8))}일 마감 기준`;

  let result: string;
  if (typeof d.error === "string") result = `못 찾음 — ${d.error}`;
  else if (name === "get_stock" && typeof d.name === "string") {
    const t = d.today as { close?: number; changePct?: number } | undefined;
    result = `${d.name} 찾음${t?.close ? ` · 종가 ${t.close.toLocaleString("ko-KR")}원 (${pct(t.changePct ?? 0, 2)})` : ""} · 30일 시세·수급·ML 등급 확인`;
  } else if (d.stats && typeof d.stats === "object" && "count" in (d.stats as object)) {
    const s = d.stats as { count: number; byMarket?: Record<string, number> };
    const parts = [`${s.count.toLocaleString("ko-KR")}종목`];
    if (s.byMarket) parts.push(`코스피 ${s.byMarket.코스피 ?? 0} · 코스닥 ${s.byMarket.코스닥 ?? 0}`);
    const top = d.top as { rows?: (string | number | null)[][] } | undefined;
    if (top?.rows?.[0]?.[0]) parts.push(`맨 위 ${top.rows[0][0]}`);
    if (d.history) parts.push("과거 같은 신호 뒤 성과 통계 포함");
    result = parts.join(" · ");
  } else if (name === "market_summary") result = "상승·하락 수, 거래대금 상위, 연속·수급·반등 패턴·ML 개수 확인";
  else result = "확인";
  return { title, detail, result };
}

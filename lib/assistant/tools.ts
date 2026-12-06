// 데이터 비서 도구 (서버 전용) — AI는 이 함수들이 돌려준 우리 데이터로만 답한다 (시세를 지어내지 않게).
// 원칙: 계산은 서버, AI에게는 '묶음 통계 + 과거 신호 성과 + 상위 종목 표(압축)'만 → 조회당 2천 토큰 안팎.
// 개인 정보(진입가·목표가 등)는 다루지 않는다.
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import { HISTORY_DAYS, isIndividualStock, selectMovers, type StreakRow } from "@/lib/krx/movers";
import { selectFlowStreaks, SUBJECT_LABEL, type FlowSnapshot, type FlowStreakRow, type FlowSubject } from "@/lib/krx/flows";
import { selectReversals } from "@/lib/krx/patterns";
import { loadMlScores, loadRecentFlowSnapshots, loadRecentSnapshots, type KrxSnapshot, type MlScoreSnapshot } from "@/lib/krx/snapshot";
import { countKrxTradingDays } from "@/lib/market/krxCalendar";
import signalStats from "./signalStats.json";

export interface Card {
  code: string;
  name: string;
  market: KrxMarket;
  sub: string; // 한 줄 설명 (예: "+3.2% · 누적 +8.1%")
  /** 화면 정렬용 숫자: 오늘 등락률(%), 오늘 거래대금(억), 기간 수익률(%) */
  chg?: number;
  tv?: number;
  per?: number;
}

export interface ToolResult {
  data: unknown; // AI에게 넘길 요약 JSON
  /** 화면에 보여줄 종목 목록 — 전체 결과(AI가 읽는 표는 상위 몇 개뿐). Gemini로는 보내지 않아 토큰과 무관 */
  cards?: { title: string; items: Card[] };
}

export interface Ctx {
  days: KrxSnapshot[];
  flows: FlowSnapshot[];
  ml: MlScoreSnapshot | null;
  /** 긴 이력 — 최근 n거래일 (종목 깊이 보기·기간 수익률에서만 불러옴, 기본 30) */
  longDays?: (n?: number) => Promise<KrxSnapshot[]>;
  /** endDd(YYYYMMDD)까지의 n거래일 — "11월"처럼 달력 기간용 */
  daysUntil?: (n: number, endDd: string) => Promise<KrxSnapshot[]>;
}

let cached: { at: number; ctx: Ctx } | null = null;
let longCache: { at: number; n: number; days: KrxSnapshot[] } | null = null;
const rangeCache = new Map<string, { at: number; days: KrxSnapshot[] }>();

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

function gradeOf(ctx: Ctx, code: string): "상위" | "주의" | null {
  if (!ctx.ml || ctx.ml.basDd !== latest(ctx)) return null;
  const g = ctx.ml.rows.find((r) => r.code === code)?.g;
  return g === 1 ? "상위" : g === -1 ? "주의" : null;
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
    todayAvgChangePct: r2(chg.reduce((a, b) => a + b, 0) / n),
    todayDownShare: `${Math.round((chg.filter((c) => c < 0).length / n) * 100)}%`,
    tradeValueSumEok: eokNum(list.reduce((a, r) => a + (r.tradeValue ?? 0), 0)),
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
        ["종목", "시장", "종가", "오늘%", "전일순매수억", "누적순매수억", "ML"],
        top.map((r: FlowStreakRow) => [r.name, r.market, r.close ?? null, r.changePct ?? null, eokNum(r.lastValue), eokNum(r.sumValue), gradeOf(ctx, r.code)])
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
        ["종목", "시장", "①%", "②%", "③%", "①종가대비%", "ML"],
        top.map((r) => [r.name, r.market, r.candles[0].changePct, r.candles[1].changePct, r.candles[2].changePct, r1(r.recoverPct), gradeOf(ctx, r.code)])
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
      })),
    },
  };
}

function findRow(rows: KrxDailyRow[], query: string): KrxDailyRow | null {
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

async function stock(ctx: Ctx, a: Record<string, unknown>): Promise<ToolResult> {
  const row = findRow(ctx.days.at(-1)?.rows ?? [], String(a.query ?? ""));
  if (!row) return { data: { error: "종목을 찾지 못했어요 (이름이나 6자리 코드로 다시)" } };
  const long = ctx.longDays ? await ctx.longDays() : ctx.days;
  const series = long.map((d) => ({ dd: d.basDd, r: d.rows.find((x) => x.code === row.code) })).filter((e) => e.r) as { dd: string; r: KrxDailyRow }[];
  const rets = series.map((e) => e.r.changePct);
  const closes = series.map((e) => e.r.close);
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
  return {
    data: {
      name: row.name,
      market: row.market,
      basDd: latest(ctx),
      today: { close: row.close, changePct: row.changePct, tradeValueEok: eokNum(row.tradeValue ?? 0), vsAvgTradeValue: medVal ? `${r1((row.tradeValue ?? 0) / medVal)}배 (직전 20일 중앙값 대비)` : null },
      priceStreak: signStreak(rets), // +면 연속 상승 일수, −면 연속 하락 일수
      returns: { "5일%": closes.length > 5 ? r1((row.close / closes.at(-6)! - 1) * 100) : null, "20일%": closes.length > 20 ? r1((row.close / closes.at(-21)! - 1) * 100) : null },
      vsMovingAvg: { "5일선%": ma(5) ? r1((row.close / ma(5)! - 1) * 100) : null, "20일선%": ma(20) ? r1((row.close / ma(20)! - 1) * 100) : null },
      volatility20dPct: r2(vol20),
      recentDays: table(["날짜", "종가", "등락%"], series.slice(-6).map((e) => [e.dd, e.r.close, e.r.changePct])),
      investorNetBuyEok: table(["날짜", "개인", "외국인", "기관"], ctx.flows.map((f, i) => [f.basDd, eokNum(inv.개인[i]), eokNum(inv.외국인[i]), eokNum(inv.기관[i])])),
      investorStreak: { 개인: signStreak(inv.개인), 외국인: signStreak(inv.외국인), 기관: signStreak(inv.기관) }, // +순매수/−순매도 연속 일수 (최근 6일 안)
      reversalPattern3: reversal,
      mlGrade: gradeOf(ctx, row.code) ?? "등급 없음(보통이거나 거래대금 10억 미만)",
    },
    cards: { title: row.name, items: [{ code: row.code, name: row.name, market: row.market, sub: `${row.close.toLocaleString("ko-KR")}원 ${pct(row.changePct, 2)}` }] },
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
  return {
    data: {
      basDd: latest(ctx),
      market: { 코스피: byMarket("KOSPI"), 코스닥: byMarket("KOSDAQ") },
      tradeValueTop5: table(["종목", "등락%", "거래대금억"], topValue.map((r) => [r.name, r.changePct, eokNum(r.tradeValue ?? 0)])),
      gainersTop5_value10억이상: table(["종목", "등락%"], gainers.map((r) => [r.name, r.changePct])),
      losersTop5_value10억이상: table(["종목", "등락%"], losers.map((r) => [r.name, r.changePct])),
      priceStreaks: streaks,
      investorStreaks3days: { 외국인: flowCount("foreign"), 기관: flowCount("institution"), 외국인기관동시: flowCount("foreignInst") },
      reversalPattern5: Object.fromEntries(selectReversals(ctx.days, 5).map((m) => [m.market === "KOSPI" ? "코스피" : "코스닥", m.rows.length])),
      ml: ctx.ml ? { basDd: ctx.ml.basDd, 상위: ctx.ml.rows.filter((r) => r.g === 1).length, 주의: ctx.ml.rows.filter((r) => r.g === -1).length } : null,
    },
  };
}

/** 여러 조건을 겹쳐 거르는 만능 검색 (모든 조건 AND) */
/** 만능 검색: 모든 조건을 AND로 겹치고, 어떤 지표로든 정렬 (AI는 조건만 정하고 계산은 여기서) */
async function screen(ctx: Ctx, a: Record<string, unknown>): Promise<ToolResult> {
  const last = (ctx.days.at(-1)?.rows ?? []).filter(isIndividualStock);
  let codes = new Set(last.filter((r) => inMarket(r.market, a.market) && mlOk(ctx, r.code, a.ml)).map((r) => r.code));
  const conds: string[] = [];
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
  if (a.investor && a.investorSide && a.investorDays) {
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

  const minTv = num(a.minTradeValueEok);
  if (minTv != null) {
    keep(new Set(last.filter((r) => (r.tradeValue ?? 0) >= minTv * 1e8).map((r) => r.code)));
    conds.push(`오늘 거래대금 ${minTv}억 이상`);
  }
  if (a.todayChange === "up" || a.todayChange === "down") {
    keep(new Set(last.filter((r) => (a.todayChange === "up" ? r.changePct > 0 : r.changePct < 0)).map((r) => r.code)));
    conds.push(`오늘 ${a.todayChange === "up" ? "상승" : "하락"}`);
  }
  const minT = num(a.minTodayChangePct);
  const maxT = num(a.maxTodayChangePct);
  if (minT != null || maxT != null) {
    keep(new Set(last.filter((r) => (minT == null || r.changePct >= minT) && (maxT == null || r.changePct <= maxT)).map((r) => r.code)));
    conds.push(`오늘 등락 ${minT ?? "…"}% ~ ${maxT ?? "…"}%`);
  }

  const per = (code: string, market: KrxMarket) => pc?.byKey.get(`${market}:${code}`);
  const sortBy = String(a.sortBy ?? "");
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
      default:
        return r.changePct; // changeDesc
    }
  };
  const list = last.filter((r) => codes.has(r.code)).sort((x, y) => metric(y) - metric(x));
  const top = list.slice(0, clampLimit(a.limit));

  const columns = ["종목", "시장", "종가", "오늘%", "거래대금억"];
  if (pc) columns.push("기간수익률%", "기간평균거래대금억");
  if (invSum) columns.push(invLabel);
  columns.push("ML");
  const rowOf = (r: KrxDailyRow) => {
    const out: (string | number | null)[] = [r.name, r.market, r.close, r.changePct, eokNum(r.tradeValue ?? 0)];
    if (pc) {
      const p = per(r.code, r.market);
      out.push(p ? r1(p.periodPct) : null, p ? eokNum(p.avgTradeValue) : null);
    }
    if (invSum) out.push(eokNum(invSum.get(r.code) ?? 0));
    out.push(gradeOf(ctx, r.code));
    return out;
  };
  const subOf = (r: KrxDailyRow) => {
    const bits = [`오늘 ${pct(r.changePct, 2)}`];
    const p = pc ? per(r.code, r.market) : undefined;
    if (p) bits.push(`기간 ${pct(p.periodPct)}`);
    if (invSum) bits.push(`누적 ${eok(invSum.get(r.code) ?? 0)}`);
    const g = gradeOf(ctx, r.code);
    if (g) bits.push(`ML ${g}`);
    return bits.join(" · ");
  };
  const periods = pc ? list.map((r) => per(r.code, r.market)?.periodPct).filter((v): v is number => v != null) : [];
  return {
    data: {
      basDd: latest(ctx),
      conditions: conds.length ? conds : ["조건 없음 (전체)"],
      ...(note ? { note } : {}),
      stats: { ...groupStats(ctx, list), ...(pc ? { medianPeriodPct: r1(median(periods)) } : {}), ...(invSum ? { investorSumEok: eokNum(list.reduce((t, r) => t + (invSum!.get(r.code) ?? 0), 0)) } : {}) },
      top: table(columns, top.map(rowOf)),
    },
    cards: {
      title: `${conds.join(" + ") || "전체"} (${list.length}종목)`,
      items: list.map((r) => ({
        code: r.code,
        name: r.name,
        market: r.market,
        sub: subOf(r),
        chg: r.changePct,
        tv: eokNum(r.tradeValue ?? 0),
        ...(pc ? { per: per(r.code, r.market) ? r1(per(r.code, r.market)!.periodPct) : undefined } : {}),
      })),
    },
  };
}

const MAX_PERIOD = 250; // 약 1년 (저장은 260거래일)
const iso = (dd: string) => `${dd.slice(0, 4)}-${dd.slice(4, 6)}-${dd.slice(6, 8)}`;
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

const clampPeriod = (v: unknown, def = 63) => Math.min(MAX_PERIOD, Math.max(5, Math.round(Number(v) || def)));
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

type Impl = (ctx: Ctx, args: Record<string, unknown>) => ToolResult | Promise<ToolResult>;
export const TOOL_IMPL: Record<string, Impl> = {
  find_streak_movers: movers,
  find_investor_streaks: flows,
  find_reversal_patterns: patterns,
  screen_stocks: screen,
  get_stock: stock,
  market_summary: (ctx) => summary(ctx),
  rank_period_returns: periodReturns,
};

// ───────── Gemini function declarations ─────────
const S = (type: string, description: string, extra: Record<string, unknown> = {}) => ({ type, description, ...extra });
const MARKET = S("STRING", "시장 (기본 ALL)", { enum: ["KOSPI", "KOSDAQ", "ALL"] });
const ML = S("STRING", "ML 등급 필터: top=ML 상위 10%, caution=ML 주의 하위 10%, any=전체 (기본)", { enum: ["top", "caution", "any"] });
const DAYS = S("INTEGER", "정확히 며칠 연속인지 (2~5)");
const LIMIT = S("INTEGER", "표에 담을 최대 종목 수 (기본 10, 최대 20). 통계는 전체 기준");
const INVESTOR = S("STRING", "individual=개인, foreign=외국인, institution=기관, foreignInst=외국인+기관 동시", {
  enum: ["individual", "foreign", "institution", "foreignInst"],
});

export const TOOL_DECLS = [
  {
    name: "find_streak_movers",
    description: "국장 개별주 중 '정확히 N거래일 연속' 상승/하락 종목. 묶음 통계(시장별 수, 오늘 평균 등락, 하락 비중, ML 분포)와 과거 같은 신호 뒤 성과(history) 포함",
    parameters: { type: "OBJECT", properties: { direction: S("STRING", "up=연속 상승, down=연속 하락", { enum: ["up", "down"] }), days: DAYS, market: MARKET, ml: ML, limit: LIMIT }, required: ["direction", "days"] },
  },
  {
    name: "find_investor_streaks",
    description: "투자자별 '정확히 N거래일 연속' 순매수/순매도 종목 (금액 기준). 묶음 통계·누적 순매수 합·과거 성과(3·5일, 개별 투자자만) 포함",
    parameters: { type: "OBJECT", properties: { investor: INVESTOR, side: S("STRING", "buy=순매수, sell=순매도", { enum: ["buy", "sell"] }), days: DAYS, market: MARKET, ml: ML, limit: LIMIT }, required: ["investor", "side", "days"] },
  },
  {
    name: "find_reversal_patterns",
    description: "최근 3거래일 반등 패턴(종가선): ① -N% 이상 하락 → ② 더 작은 하락 → ③ 상승하며 ①의 종가 위 마감",
    parameters: { type: "OBJECT", properties: { minDrop: S("INTEGER", "①의 최소 하락폭 % (3, 5, 7 중)"), market: MARKET, ml: ML, limit: LIMIT }, required: [] },
  },
  {
    name: "screen_stocks",
    description:
      "만능 검색: 여러 조건을 동시에(AND) 만족하는 종목을 한 번에 찾고 원하는 지표로 정렬. 조건이 2개 이상 섞인 질문은 반드시 이 도구 한 번으로. 예: 외국인 3일 연속 순매수 + 최근 3개월(63거래일) 수익률 20% 이상 + 기간 평균 거래대금 100억 이상, 3개월 수익률 순. 쓰지 않는 조건은 비워 둬",
    parameters: {
      type: "OBJECT",
      properties: {
        priceDirection: S("STRING", "가격 연속 방향", { enum: ["up", "down"] }),
        priceDays: S("INTEGER", "가격 정확히 N일 연속 (2~5)"),
        investor: INVESTOR,
        investorSide: S("STRING", "buy=순매수, sell=순매도", { enum: ["buy", "sell"] }),
        investorDays: S("INTEGER", "수급 정확히 N일 연속 (2~5)"),
        reversalMinDrop: S("INTEGER", "반등 패턴 ① 최소 하락폭 (3, 5, 7)"),
        periodDays: S("INTEGER", "기간 수익률 계산 기간 (최근 거래일 5~250; 1주≈5, 1개월≈21, 3개월≈63, 6개월≈125, 1년≈250)"),
        periodFrom: S("STRING", "기간 수익률 달력 시작일 YYYY-MM-DD ('11월' 같은 달력 기간일 때, periodDays 대신)"),
        periodTo: S("STRING", "기간 수익률 달력 끝 YYYY-MM-DD"),
        minPeriodReturnPct: S("NUMBER", "기간 수익률 최소 % (예: 20 = +20% 이상, -10 = -10% 이상)"),
        maxPeriodReturnPct: S("NUMBER", "기간 수익률 최대 % (예: -20 = 20% 넘게 하락한 것만)"),
        minAvgTradeValueEok: S("INTEGER", "기간(periodDays, 없으면 20거래일) 평균 일 거래대금 최소 (억원)"),
        minTradeValueEok: S("INTEGER", "오늘 거래대금 최소 (억원)"),
        todayChange: S("STRING", "오늘 상승/하락만", { enum: ["up", "down"] }),
        minTodayChangePct: S("NUMBER", "오늘 등락률 최소 %"),
        maxTodayChangePct: S("NUMBER", "오늘 등락률 최대 %"),
        market: MARKET,
        ml: ML,
        sortBy: S("STRING", "정렬: changeDesc=오늘 상승률(기본), changeAsc=오늘 하락률, tradeValue=오늘 거래대금, periodDesc=기간 수익률 높은 순, periodAsc=기간 수익률 낮은 순, avgTradeValue=기간 평균 거래대금, investorNet=투자자 누적 순매수(도) 금액 큰 순", {
          enum: ["changeDesc", "changeAsc", "tradeValue", "periodDesc", "periodAsc", "avgTradeValue", "investorNet"],
        }),
        limit: LIMIT,
      },
      required: [],
    },
  },
  {
    name: "get_stock",
    description: "한 종목 깊이 보기: 오늘 시세·평소 대비 거래대금, 가격 연속일수, 5·20일 수익률, 5·20일선 이격, 20일 변동성, 최근 6일 종가·투자자별 순매수(억), 투자자별 연속일수, 반등 패턴 여부, ML 등급",
    parameters: { type: "OBJECT", properties: { query: S("STRING", "종목명 또는 6자리 종목코드") }, required: ["query"] },
  },
  {
    name: "rank_period_returns",
    description:
      "기간 수익률 순위: 최근 N거래일 또는 달력 기간(fromDate~toDate, 예: 11월 한 달) 동안 가장 많이 오른(또는 내린) 종목. 기본으로 기간 평균 거래대금 10억 미만은 제외. 같은 시장 전체 중앙값(비교 기준) 포함",
    parameters: {
      type: "OBJECT",
      properties: {
        days: S("INTEGER", "최근 N거래일 (5~250; 1주≈5, 1개월≈21, 3개월≈63, 6개월≈125, 1년≈250). 달력 기간이면 비우고 fromDate·toDate 사용"),
        fromDate: S("STRING", "달력 기간 시작일 YYYY-MM-DD (예: '11월' → 2026-11-01, '지난주' → 그 주 월요일). 주면 days보다 우선"),
        toDate: S("STRING", "달력 기간 끝 YYYY-MM-DD (예: '11월' → 2026-11-30). 비우면 최신 데이터까지"),
        direction: S("STRING", "up=상승률 높은 순(기본), down=하락률 큰 순", { enum: ["up", "down"] }),
        minAvgTradeValueEok: S("INTEGER", "기간 평균 일 거래대금 최소 (억원). 비우면 기본 10억 (거래 적은 종목 제외), 0이면 전체"),
        market: MARKET,
        ml: ML,
        limit: LIMIT,
      },
      required: [],
    },
  },
  {
    name: "market_summary",
    description: "오늘(마지막 거래일) 장 요약: 시장별 상승·하락 수·평균 등락·거래대금, 거래대금 상위 5, 상승·하락 상위 5, 2~5일 연속 수, 3일 연속 수급 수, 반등 패턴 수, ML 상위·주의 수",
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

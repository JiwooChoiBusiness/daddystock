// 데이터 비서 도구 (서버 전용) — AI는 이 함수들이 돌려준 우리 데이터로만 답한다 (시세를 지어내지 않게).
// 모두 저장된 KRX 시세·수급·ML 등급에서 계산. 개인 정보(진입가·목표가 등)는 다루지 않는다.
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import { HISTORY_DAYS, isIndividualStock, selectMovers } from "@/lib/krx/movers";
import { selectFlowStreaks, SUBJECT_LABEL, type FlowSnapshot, type FlowSubject } from "@/lib/krx/flows";
import { selectReversals } from "@/lib/krx/patterns";
import { loadMlScores, loadRecentFlowSnapshots, loadRecentSnapshots, type KrxSnapshot, type MlScoreSnapshot } from "@/lib/krx/snapshot";

export interface Card {
  code: string;
  name: string;
  market: KrxMarket;
  sub: string; // 한 줄 설명 (예: "+3.2% · 3일째 상승")
}

export interface ToolResult {
  data: unknown; // AI에게 넘길 요약 JSON
  cards?: { title: string; items: Card[] }; // 화면에 보여줄 종목 목록
}

interface Ctx {
  days: KrxSnapshot[];
  flows: FlowSnapshot[];
  ml: MlScoreSnapshot | null;
}

let cached: { at: number; ctx: Ctx } | null = null;

/** 요청마다 저장소를 여러 번 읽지 않도록 1분 캐시 */
export async function loadCtx(): Promise<Ctx> {
  if (cached && Date.now() - cached.at < 60_000) return cached.ctx;
  const [days, flows, ml] = await Promise.all([loadRecentSnapshots(HISTORY_DAYS), loadRecentFlowSnapshots(HISTORY_DAYS), loadMlScores()]);
  const ctx = { days, flows, ml };
  cached = { at: Date.now(), ctx };
  return ctx;
}

const SUFFIX: Record<KrxMarket, string> = { KOSPI: ".KS", KOSDAQ: ".KQ" };
export const stockHref = (c: Pick<Card, "code" | "market">) => `/stock/${c.code}${SUFFIX[c.market]}`;
const pct = (v: number, d = 1) => `${v > 0 ? "+" : ""}${v.toFixed(d)}%`;
const eok = (won: number) => `${won > 0 ? "+" : won < 0 ? "-" : ""}${Math.round(Math.abs(won) / 1e8).toLocaleString("ko-KR")}억`;
const gradeOf = (ctx: Ctx, code: string): "상위" | "주의" | null => {
  if (!ctx.ml || ctx.ml.basDd !== ctx.days.at(-1)?.basDd) return null;
  const g = ctx.ml.rows.find((r) => r.code === code)?.g;
  return g === 1 ? "상위" : g === -1 ? "주의" : null;
};

type Market = "KOSPI" | "KOSDAQ" | "ALL";
const inMarket = (m: KrxMarket, want?: Market) => !want || want === "ALL" || m === want;
const clampDays = (n: unknown) => Math.min(5, Math.max(2, Math.round(Number(n) || 2)));
const clampLimit = (n: unknown) => Math.min(20, Math.max(1, Math.round(Number(n) || 10)));
const mlFilter = (ctx: Ctx, code: string, ml?: string) =>
  !ml || ml === "any" || (ml === "top" && gradeOf(ctx, code) === "상위") || (ml === "caution" && gradeOf(ctx, code) === "주의");

function movers(ctx: Ctx, a: Record<string, unknown>): ToolResult {
  const n = clampDays(a.days);
  const dir = a.direction === "down" ? "down" : "up";
  const res = selectMovers(ctx.days.map((d) => d.rows), { enabled: true, streakDays: n, markets: { KOSPI: true, KOSDAQ: true } });
  const all = res.filter((m) => inMarket(m.market, a.market as Market)).flatMap((m) => (dir === "up" ? m.up : m.down));
  const list = all.filter((r) => mlFilter(ctx, r.code, a.ml as string)).sort((x, y) => (dir === "up" ? y.changePct - x.changePct : x.changePct - y.changePct));
  const top = list.slice(0, clampLimit(a.limit));
  const word = dir === "up" ? "상승" : "하락";
  return {
    data: {
      basDd: ctx.days.at(-1)?.basDd,
      condition: `정확히 ${n}거래일 연속 ${word}`,
      total: list.length,
      items: top.map((r) => ({ name: r.name, market: r.market, close: r.close, changePct: r.changePct, streakPct: +r.streakPct.toFixed(1), ml: gradeOf(ctx, r.code) })),
    },
    cards: {
      title: `${n}일 연속 ${word} (${list.length}종목)`,
      items: top.map((r) => ({ code: r.code, name: r.name, market: r.market, sub: `${pct(r.changePct, 2)} · 누적 ${pct(r.streakPct)}${gradeOf(ctx, r.code) ? ` · ML ${gradeOf(ctx, r.code)}` : ""}` })),
    },
  };
}

function flows(ctx: Ctx, a: Record<string, unknown>): ToolResult {
  const n = clampDays(a.days);
  const subject = (["individual", "foreign", "institution", "foreignInst"].includes(a.investor as string) ? a.investor : "foreign") as FlowSubject;
  const side = a.side === "sell" ? "sell" : "buy";
  const prices = ctx.days.at(-1)?.rows;
  const res = selectFlowStreaks(ctx.flows, subject, n, prices);
  const list = res
    .filter((m) => inMarket(m.market, a.market as Market))
    .flatMap((m) => (side === "buy" ? m.buy : m.sell))
    .filter((r) => mlFilter(ctx, r.code, a.ml as string))
    .sort((x, y) => (side === "buy" ? y.lastValue - x.lastValue : x.lastValue - y.lastValue));
  const top = list.slice(0, clampLimit(a.limit));
  const word = side === "buy" ? "순매수" : "순매도";
  return {
    data: {
      basDd: ctx.flows.at(-1)?.basDd,
      condition: `${SUBJECT_LABEL[subject]} 정확히 ${n}거래일 연속 ${word} (금액 기준)`,
      total: list.length,
      items: top.map((r) => ({ name: r.name, market: r.market, close: r.close, changePct: r.changePct, lastDay: eok(r.lastValue), total: eok(r.sumValue), ml: gradeOf(ctx, r.code) })),
    },
    cards: {
      title: `${SUBJECT_LABEL[subject]} ${n}일 연속 ${word} (${list.length}종목)`,
      items: top.map((r) => ({ code: r.code, name: r.name, market: r.market, sub: `전일 ${eok(r.lastValue)} · 누적 ${eok(r.sumValue)}${gradeOf(ctx, r.code) ? ` · ML ${gradeOf(ctx, r.code)}` : ""}` })),
    },
  };
}

function patterns(ctx: Ctx, a: Record<string, unknown>): ToolResult {
  const drop = [3, 5, 7].includes(Number(a.minDrop)) ? Number(a.minDrop) : 5;
  const res = selectReversals(ctx.days, drop);
  const list = res.filter((m) => inMarket(m.market, a.market as Market)).flatMap((m) => m.rows).filter((r) => mlFilter(ctx, r.code, a.ml as string));
  const top = list.slice(0, clampLimit(a.limit));
  return {
    data: {
      basDd: ctx.days.at(-1)?.basDd,
      condition: `반등 패턴(종가선): ① 전일 대비 -${drop}% 이상 하락 → ② 더 작은 하락 → ③ 상승하며 ①의 종가 위 마감`,
      total: list.length,
      items: top.map((r) => ({ name: r.name, market: r.market, days: r.candles.map((c) => c.changePct), close: r.close, ml: gradeOf(ctx, r.code) })),
    },
    cards: {
      title: `반등 패턴 -${drop}% (${list.length}종목)`,
      items: top.map((r) => ({ code: r.code, name: r.name, market: r.market, sub: r.candles.map((c) => pct(c.changePct)).join(" → ") })),
    },
  };
}

function findRow(ctx: Ctx, query: string): KrxDailyRow | null {
  const q = query.replace(/\s+/g, "").toUpperCase();
  const rows = ctx.days.at(-1)?.rows ?? [];
  return (
    rows.find((r) => r.code === q) ??
    rows.find((r) => r.name.replace(/\s+/g, "").toUpperCase() === q) ??
    rows.filter((r) => isIndividualStock(r) && r.name.replace(/\s+/g, "").toUpperCase().includes(q)).sort((a, b) => (b.tradeValue ?? 0) - (a.tradeValue ?? 0))[0] ??
    null
  );
}

function stock(ctx: Ctx, a: Record<string, unknown>): ToolResult {
  const row = findRow(ctx, String(a.query ?? ""));
  if (!row) return { data: { error: "종목을 찾지 못했어요 (이름이나 6자리 코드로 다시)" } };
  const history = ctx.days.map((d) => {
    const r = d.rows.find((x) => x.code === row.code);
    return r ? { date: d.basDd, close: r.close, changePct: r.changePct } : null;
  });
  const flowDays = ctx.flows.map((f) => {
    const r = f.rows.find((x) => x.code === row.code);
    return { date: f.basDd, 개인: r?.individual ? eok(r.individual[0]) : "0억", 외국인: r?.foreign ? eok(r.foreign[0]) : "0억", 기관: r?.institution ? eok(r.institution[0]) : "0억" };
  });
  return {
    data: {
      name: row.name,
      market: row.market,
      basDd: ctx.days.at(-1)?.basDd,
      close: row.close,
      changePct: row.changePct,
      tradeValue: row.tradeValue ? eok(row.tradeValue).replace("+", "") : null,
      recentDays: history.filter(Boolean),
      investorNetBuy: flowDays,
      mlGrade: gradeOf(ctx, row.code) ?? "등급 없음(보통이거나 거래대금 10억 미만)",
    },
    cards: { title: row.name, items: [{ code: row.code, name: row.name, market: row.market, sub: `${row.close.toLocaleString("ko-KR")}원 ${pct(row.changePct, 2)}` }] },
  };
}

function summary(ctx: Ctx): ToolResult {
  const rows = ctx.days.map((d) => d.rows);
  const streak: Record<string, unknown> = {};
  for (const n of [2, 3, 4, 5]) {
    const r = selectMovers(rows, { enabled: true, streakDays: n, markets: { KOSPI: true, KOSDAQ: true } });
    streak[`${n}일`] = Object.fromEntries(r.map((m) => [m.market, { 상승: m.up.length, 하락: m.down.length }]));
  }
  const flowCount = (s: FlowSubject) =>
    Object.fromEntries(selectFlowStreaks(ctx.flows, s, 3, ctx.days.at(-1)?.rows).map((m) => [m.market, { 순매수: m.buy.length, 순매도: m.sell.length }]));
  const last = ctx.days.at(-1)?.rows.filter(isIndividualStock) ?? [];
  const up = last.filter((r) => r.changePct > 0).length;
  const down = last.filter((r) => r.changePct < 0).length;
  return {
    data: {
      basDd: ctx.days.at(-1)?.basDd,
      breadth: { 상승종목: up, 하락종목: down },
      streaks: streak,
      flows3days: { 외국인: flowCount("foreign"), 기관: flowCount("institution"), 외국인기관동시: flowCount("foreignInst") },
      reversal5: selectReversals(ctx.days, 5).map((m) => ({ market: m.market, count: m.rows.length })),
      ml: ctx.ml ? { basDd: ctx.ml.basDd, 상위: ctx.ml.rows.filter((r) => r.g === 1).length, 주의: ctx.ml.rows.filter((r) => r.g === -1).length } : null,
    },
  };
}

export const TOOL_IMPL: Record<string, (ctx: Ctx, args: Record<string, unknown>) => ToolResult> = {
  find_streak_movers: movers,
  find_investor_streaks: flows,
  find_reversal_patterns: patterns,
  get_stock: stock,
  market_summary: (ctx) => summary(ctx),
};

const S = (type: string, description: string, extra: Record<string, unknown> = {}) => ({ type, description, ...extra });
const MARKET = S("STRING", "시장 (기본 ALL)", { enum: ["KOSPI", "KOSDAQ", "ALL"] });
const ML = S("STRING", "ML 등급 필터: top=ML 상위 10%, caution=ML 주의 하위 10%, any=전체 (기본)", { enum: ["top", "caution", "any"] });
const DAYS = S("INTEGER", "정확히 며칠 연속인지 (2~5)");
const LIMIT = S("INTEGER", "보여줄 최대 종목 수 (기본 10, 최대 20)");

/** Gemini function declarations */
export const TOOL_DECLS = [
  {
    name: "find_streak_movers",
    description: "국장 개별주 중 '정확히 N거래일 연속' 상승 또는 하락한 종목 (종가 기준 등락률)",
    parameters: { type: "OBJECT", properties: { direction: S("STRING", "up=연속 상승, down=연속 하락", { enum: ["up", "down"] }), days: DAYS, market: MARKET, ml: ML, limit: LIMIT }, required: ["direction", "days"] },
  },
  {
    name: "find_investor_streaks",
    description: "투자자별 '정확히 N거래일 연속' 순매수 또는 순매도 종목 (금액 기준). foreignInst는 외국인·기관이 매일 둘 다 같은 방향",
    parameters: {
      type: "OBJECT",
      properties: {
        investor: S("STRING", "individual=개인, foreign=외국인, institution=기관, foreignInst=외국인+기관 동시", { enum: ["individual", "foreign", "institution", "foreignInst"] }),
        side: S("STRING", "buy=순매수, sell=순매도", { enum: ["buy", "sell"] }),
        days: DAYS,
        market: MARKET,
        ml: ML,
        limit: LIMIT,
      },
      required: ["investor", "side", "days"],
    },
  },
  {
    name: "find_reversal_patterns",
    description: "최근 3거래일 반등 패턴(종가선): ① -N% 이상 하락 → ② 더 작은 하락 → ③ 상승하며 ①의 종가 위 마감",
    parameters: { type: "OBJECT", properties: { minDrop: S("INTEGER", "①의 최소 하락폭 % (3, 5, 7 중)", { enum: [3, 5, 7] }), market: MARKET, ml: ML, limit: LIMIT }, required: [] },
  },
  {
    name: "get_stock",
    description: "한 종목의 최근 6거래일 종가·등락률, 최근 6거래일 개인·외국인·기관 순매수 금액, ML 등급",
    parameters: { type: "OBJECT", properties: { query: S("STRING", "종목명 또는 6자리 종목코드") }, required: ["query"] },
  },
  {
    name: "market_summary",
    description: "오늘(마지막 거래일) 장 요약: 상승·하락 종목 수, 2~5일 연속 상승·하락 수, 3일 연속 수급 수, 반등 패턴 수, ML 상위·주의 수",
    parameters: { type: "OBJECT", properties: {}, required: [] },
  },
];

// 종목 화면 '종목 정보' 탭: 이미 매일 모으는 데이터(시세·수급·지표·업종/PER)를 한 종목 기준으로 묶음 (순수 함수 — 테스트 대상)
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { FlowSnapshot, Investor } from "@/lib/krx/flows";
import type { DerivedRow, StockMeta } from "@/lib/krx/snapshot";

export interface InvestorFlowSummary {
  today: number | null; // 억원 (순매수 +, 순매도 −)
  d5: number | null;
  d20: number | null;
  /** +면 연속 순매수 일수, −면 연속 순매도 일수 (불러온 기간 안에서) */
  streak: number;
}

export interface StockInfo {
  code: string;
  name: string;
  market: "KOSPI" | "KOSDAQ";
  basDd: string; // 시세 기준일
  close: number;
  flows: { basDd: string; days: number; individual: InvestorFlowSummary; foreign: InvestorFlowSummary; institution: InvestorFlowSummary } | null;
  position: {
    hi52?: number;
    lo52?: number;
    /** 52주 최저~최고 사이 어디쯤인지 0~100 */
    pct52?: number;
    ma: { period: 20 | 60 | 120; value: number; above: boolean }[];
  } | null;
  company: { industry?: string; mktcap?: number; per?: number; pbr?: number; dy?: number; dps?: number } | null;
}

const eok = (won: number) => Math.round(won / 1e8);

function flowSummary(code: string, flows: FlowSnapshot[], inv: Investor): InvestorFlowSummary {
  const vals = flows.map((f) => f.rows.find((r) => r.code === code)?.[inv]?.[0] ?? 0);
  const sum = (k: number) => (vals.length >= k ? eok(vals.slice(-k).reduce((s, v) => s + v, 0)) : null);
  const s = Math.sign(vals.at(-1) ?? 0);
  let n = 0;
  if (s) for (let i = vals.length - 1; i >= 0 && Math.sign(vals[i]) === s; i--) n++;
  return { today: vals.length ? eok(vals.at(-1)!) : null, d5: sum(5), d20: sum(20), streak: s * n };
}

export function buildStockInfo(
  code: string,
  row: KrxDailyRow & { basDd: string },
  flows: FlowSnapshot[],
  derived: DerivedRow | undefined,
  meta: StockMeta | undefined
): StockInfo {
  // 수급은 시세 기준일까지만 (수급 수집이 하루 늦을 수 있음 — 날짜는 화면에 따로 표시)
  const fl = flows.filter((f) => f.basDd <= row.basDd && f.rows.some((r) => r.code === code));
  const d = derived;
  const ma = ([20, 60, 120] as const)
    .map((p) => ({ period: p, value: d?.[`ma${p}`] }))
    .filter((m): m is { period: 20 | 60 | 120; value: number } => typeof m.value === "number" && m.value > 0)
    .map((m) => ({ ...m, value: Math.round(m.value), above: row.close >= m.value }));
  const hasRange = d?.hi52 != null && d?.lo52 != null && d.hi52 > d.lo52;
  const pct52 = hasRange ? Math.round(Math.min(100, Math.max(0, ((row.close - d!.lo52!) / (d!.hi52! - d!.lo52!)) * 100))) : undefined;
  return {
    code,
    name: row.name,
    market: row.market,
    basDd: row.basDd,
    close: row.close,
    flows: fl.length
      ? {
          basDd: fl.at(-1)!.basDd,
          days: fl.length,
          individual: flowSummary(code, fl, "individual"),
          foreign: flowSummary(code, fl, "foreign"),
          institution: flowSummary(code, fl, "institution"),
        }
      : null,
    position: d ? { hi52: d.hi52, lo52: d.lo52, pct52, ma } : null,
    company:
      meta || row.mktcap
        ? { industry: meta?.ind, mktcap: row.mktcap || undefined, per: meta?.per, pbr: meta?.pbr, dy: meta?.dy, dps: meta?.dps }
        : null,
  };
}

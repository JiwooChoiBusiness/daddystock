// 홈 '오늘 장' 카드 (순수 함수): 지수, 오른·내린 종목 수(개별주), 상한가·하한가·52주 신고가·신저가 수,
// 투자자별 시장 전체 순매수, 업종 등락 상위·하위, 외국인·기관 순매수 상위
import type { KrxSnapshot, IndexSnapshot, DerivedSnapshot, StockMetaSnapshot } from "@/lib/krx/snapshot";
import type { FlowSnapshot } from "@/lib/krx/flows";
import { isIndividualStock } from "@/lib/krx/movers";

export interface TodayMarket {
  basDd: string;
  indices: { name: string; close: number; changePct: number }[];
  counts: { up: number; down: number; flat: number };
  /** 상한가·하한가 (등락률 ±29.5% 이상), 52주 신고가·신저가 (장중 고가·저가 기준) — 지표가 같은 날 것이 아니면 high52/low52 없음 */
  extremes: { upper: number; lower: number; high52?: number; low52?: number };
  /** 투자자별 순매수 합계 (억원, 시장별) */
  marketFlows: { market: "KOSPI" | "KOSDAQ"; foreign: number; institution: number; individual: number }[];
  /** 업종 등락 (시가총액 가중, 5종목 이상 업종) 상위 3·하위 3 */
  sectors: { top: SectorMove[]; bottom: SectorMove[] } | null;
  foreignTop: { code: string; market: "KOSPI" | "KOSDAQ"; name: string; eok: number }[];
  instTop: { code: string; market: "KOSPI" | "KOSDAQ"; name: string; eok: number }[];
  /** 수급이 저녁 8시(넥스트레이드 마감) 뒤에 받은 확정값인지 */
  flowsFinal: boolean;
}

export interface SectorMove {
  name: string;
  changePct: number;
}

const squash = (s: string) => s.replace(/\s+/g, "");
const r2 = (v: number) => Math.round(v * 100) / 100;

/** 업종별 시가총액 가중 등락률 (시총이 없으면 단순 평균) */
export function sectorMoves(rows: KrxSnapshot["rows"], meta: StockMetaSnapshot["rows"], minCount = 5): SectorMove[] {
  const acc = new Map<string, { w: number; s: number; n: number; eq: number }>();
  for (const r of rows) {
    const ind = meta[r.code]?.ind;
    if (!ind) continue;
    const a = acc.get(ind) ?? { w: 0, s: 0, n: 0, eq: 0 };
    const w = r.mktcap && r.mktcap > 0 ? r.mktcap : 0;
    a.w += w;
    a.s += w * r.changePct;
    a.n++;
    a.eq += r.changePct;
    acc.set(ind, a);
  }
  return [...acc.entries()]
    .filter(([, a]) => a.n >= minCount)
    .map(([name, a]) => ({ name, changePct: r2(a.w > 0 ? a.s / a.w : a.eq / a.n) }))
    .sort((x, y) => y.changePct - x.changePct);
}

export function summarizeToday(
  prices: KrxSnapshot,
  flows: FlowSnapshot | null,
  index: IndexSnapshot | null,
  derived: DerivedSnapshot | null = null,
  meta: StockMetaSnapshot | null = null
): TodayMarket {
  const stocks = prices.rows.filter(isIndividualStock);
  const counts = { up: 0, down: 0, flat: 0 };
  for (const r of stocks) {
    if (r.changePct > 0) counts.up++;
    else if (r.changePct < 0) counts.down++;
    else counts.flat++;
  }
  const indices = ["코스피", "코스닥"]
    .map((n) => index?.rows.find((r) => squash(r.name) === n))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map((r) => ({ name: r.name, close: r.close, changePct: r.changePct }));
  const ok = new Set(stocks.map((r) => `${r.market}:${r.code}`));
  const top = (k: "foreign" | "institution") =>
    (flows?.rows ?? [])
      .filter((r) => ok.has(`${r.market}:${r.code}`) && (r[k]?.[0] ?? 0) > 0)
      .sort((a, b) => (b[k]?.[0] ?? 0) - (a[k]?.[0] ?? 0))
      .slice(0, 3)
      .map((r) => ({ code: r.code, market: r.market, name: r.name, eok: Math.round((r[k]?.[0] ?? 0) / 1e8) }));
  const sameFlows = flows?.basDd === prices.basDd;
  const marketFlows = sameFlows
    ? (["KOSPI", "KOSDAQ"] as const).map((m) => {
        const xs = flows!.rows.filter((r) => r.market === m);
        const sum = (k: "foreign" | "institution" | "individual") => Math.round(xs.reduce((a, r) => a + (r[k]?.[0] ?? 0), 0) / 1e8);
        return { market: m, foreign: sum("foreign"), institution: sum("institution"), individual: sum("individual") };
      })
    : [];
  const sameDerived = derived?.basDd === prices.basDd;
  const dIdx = sameDerived ? new Map(derived!.rows.map((r) => [`${r.market}:${r.code}`, r])) : null;
  const extremes = {
    upper: stocks.filter((r) => r.changePct >= 29.5).length,
    lower: stocks.filter((r) => r.changePct <= -29.5).length,
    ...(dIdx
      ? {
          high52: stocks.filter((r) => dIdx.get(`${r.market}:${r.code}`)?.newHigh52).length,
          low52: stocks.filter((r) => dIdx.get(`${r.market}:${r.code}`)?.newLow52).length,
        }
      : {}),
  };
  const moves = meta ? sectorMoves(stocks, meta.rows) : [];
  const sectors = moves.length >= 6 ? { top: moves.slice(0, 3), bottom: moves.slice(-3).reverse() } : null;
  const kstHour = flows ? new Date((flows.savedAt ?? 0) + 9 * 3600_000).getUTCHours() : 0;
  const sameDay = flows ? new Date((flows.savedAt ?? 0) + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "") === flows.basDd : false;
  return {
    basDd: prices.basDd,
    indices,
    counts,
    extremes,
    marketFlows,
    sectors,
    foreignTop: flows?.basDd === prices.basDd ? top("foreign") : [],
    instTop: flows?.basDd === prices.basDd ? top("institution") : [],
    flowsFinal: !!flows && (!sameDay || kstHour >= 20),
  };
}

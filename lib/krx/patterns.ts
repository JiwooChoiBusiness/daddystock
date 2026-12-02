import type { KrxDailyRow, KrxMarket } from "./openapi";
import { isIndividualStock } from "./movers";

// 3일 반등 패턴 (순수 함수 — 테스트 대상). 종가선 기준: 시가는 쓰지 않는다 (갭에 흔들리지 않게)
// ① 전일 종가 대비 -N% 이상 하락 → ② 하락폭이 더 작은 하락 → ③ 상승하며 ①의 종가보다 위에서 마감

export const DEFAULT_BIG_BODY_PCT = 5;
export const BIG_BODY_OPTIONS = [3, 5, 7] as const;

export interface Candle {
  basDd: string;
  open: number;
  high: number;
  low: number;
  close: number;
  /** 몸통 등락률 (시가 대비 종가, %) — 참고용 */
  bodyPct: number;
  /** 전일 대비 등락률 (%) — 패턴 판정 기준 */
  changePct: number;
}

export interface PatternRow extends KrxDailyRow {
  candles: [Candle, Candle, Candle];
  /** ③ 종가가 ①의 종가보다 몇 % 위인지 */
  recoverPct: number;
  /** ① 전날 종가 (하락 시작 전 가격) — 종가선 미니 차트의 첫 점 */
  prevClose: number;
}

export interface MarketPatterns {
  market: KrxMarket;
  rows: PatternRow[];
}

function candleOf(basDd: string, r: KrxDailyRow | undefined): Candle | null {
  if (!r || !r.open || r.open <= 0 || !r.close || r.close <= 0) return null; // 데이터 없음·거래정지
  return {
    basDd,
    open: r.open,
    high: r.high && r.high > 0 ? r.high : Math.max(r.open, r.close),
    low: r.low && r.low > 0 ? r.low : Math.min(r.open, r.close),
    close: r.close,
    bodyPct: ((r.close - r.open) / r.open) * 100,
    changePct: r.changePct,
  };
}

/** days: 오래된 날 → 최근 날 (각 날 { basDd, rows }). 최근 3거래일로 판정 */
export function selectReversals(days: { basDd: string; rows: KrxDailyRow[] }[], bigBodyPct = DEFAULT_BIG_BODY_PCT): MarketPatterns[] {
  if (days.length < 3) return [];
  const [d1, d2, d3] = days.slice(-3);
  const m1 = new Map(d1.rows.map((r) => [`${r.market}:${r.code}`, r]));
  const m2 = new Map(d2.rows.map((r) => [`${r.market}:${r.code}`, r]));

  return (["KOSPI", "KOSDAQ"] as const).map((market) => {
    const rows: PatternRow[] = [];
    for (const r of d3.rows) {
      if (r.market !== market || !isIndividualStock(r)) continue;
      const key = `${market}:${r.code}`;
      const c1 = candleOf(d1.basDd, m1.get(key));
      const c2 = candleOf(d2.basDd, m2.get(key));
      const c3 = candleOf(d3.basDd, r);
      if (!c1 || !c2 || !c3) continue;
      if (!(c1.changePct <= -bigBodyPct)) continue; // 1일째 큰 하락
      if (!(c2.changePct < 0 && -c2.changePct < -c1.changePct)) continue; // 2일째 더 작은 하락
      if (!(c3.changePct > 0 && c3.close > c1.close)) continue; // ③ 상승, ①의 종가 위 마감
      rows.push({
        ...r,
        candles: [c1, c2, c3],
        recoverPct: ((c3.close - c1.close) / c1.close) * 100,
        prevClose: c1.close / (1 + c1.changePct / 100),
      });
    }
    // 기본 정렬: 전일(3일째) 등락률 순
    rows.sort((a, b) => b.changePct - a.changePct || b.recoverPct - a.recoverPct);
    return { market, rows };
  });
}

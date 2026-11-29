import type { KrxDailyRow, KrxMarket } from "./openapi";
import { isIndividualStock } from "./movers";

// 투자자별(개인·외국인·기관) 연속 순매수·순매도 선별 (순수 함수 — 테스트 대상)
// 판정·정렬은 순매수 금액(원) 기준. 수량(주)은 참고용으로 함께 보관.

export type Investor = "individual" | "foreign" | "institution";
export const INVESTORS: Investor[] = ["individual", "foreign", "institution"];
export const INVESTOR_LABEL: Record<Investor, string> = { individual: "개인", foreign: "외국인", institution: "기관" };
/** KRX 정보데이터시스템 투자자 구분 코드 (기관 = 기관합계) */
export const INVESTOR_CODE: Record<Investor, string> = { individual: "8000", foreign: "9000", institution: "7050" };

/** [순매수 금액(원), 순매수 수량(주)] — 음수면 순매도 */
export type NetFlow = [value: number, volume: number];

export interface FlowRow {
  market: KrxMarket;
  code: string;
  name: string;
  individual?: NetFlow;
  foreign?: NetFlow;
  institution?: NetFlow;
}

export interface FlowSnapshot {
  basDd: string;
  rows: FlowRow[];
  savedAt: number;
}

export interface FlowStreakRow {
  market: KrxMarket;
  code: string;
  name: string;
  /** 마지막 거래일 시세 (KRX 일별 시세와 결합 — 없을 수 있음) */
  close?: number;
  change?: number;
  changePct?: number;
  /** 마지막 거래일 순매수 금액·수량 */
  lastValue: number;
  lastVolume: number;
  /** 조건 일수(N일) 동안 누적 순매수 금액·수량 */
  sumValue: number;
  sumVolume: number;
  /** 실제로 같은 방향이 이어진 일수 (가진 데이터 범위 안에서, 최소 N) */
  streakLength: number;
}

export interface MarketFlows {
  market: KrxMarket;
  buy: FlowStreakRow[];
  sell: FlowStreakRow[];
}

/**
 * days: 오래된 날 → 최근 날. 최근 n일 모두 순매수(>0)면 연속 순매수, 모두 순매도(<0)면 연속 순매도.
 * 그날 해당 투자자 거래가 없던 종목(목록에 없음)은 0으로 보고 연속이 끊긴다.
 * prices(마지막 날 KRX 일별 시세)가 있으면 그 목록에 있는 개별주만 남기고 현재가·등락률을 붙인다.
 */
export function selectFlowStreaks(
  days: FlowSnapshot[],
  investor: Investor,
  n: number,
  prices?: KrxDailyRow[]
): MarketFlows[] {
  if (days.length < n || n < 1) return [];
  const maps = days.map((d) => new Map(d.rows.map((r) => [`${r.market}:${r.code}`, r])));
  const recent = maps.slice(-n);
  const priceMap = prices ? new Map(prices.map((p) => [`${p.market}:${p.code}`, p])) : null;
  const valueOf = (m: Map<string, FlowRow>, key: string) => m.get(key)?.[investor]?.[0] ?? 0;

  return (["KOSPI", "KOSDAQ"] as const).map((market) => {
    const buy: FlowStreakRow[] = [];
    const sell: FlowStreakRow[] = [];
    for (const row of days[days.length - 1].rows) {
      if (row.market !== market) continue;
      const key = `${market}:${row.code}`;
      const price = priceMap?.get(key);
      if (priceMap && !price) continue; // ETF·우선주 외 비주식 등 시세 목록에 없는 종목
      if (!isIndividualStock({ name: row.name } as KrxDailyRow)) continue;
      const values = recent.map((m) => valueOf(m, key));
      const sign = values.every((v) => v > 0) ? 1 : values.every((v) => v < 0) ? -1 : 0;
      if (sign === 0) continue;

      let streakLength = 0;
      for (let i = maps.length - 1; i >= 0 && Math.sign(valueOf(maps[i], key)) === sign; i--) streakLength++;
      const flows = recent.map((m) => m.get(key)?.[investor] ?? ([0, 0] as NetFlow));
      const last = flows[flows.length - 1];
      const entry: FlowStreakRow = {
        market,
        code: row.code,
        name: price?.name ?? row.name,
        close: price?.close,
        change: price?.change,
        changePct: price?.changePct,
        lastValue: last[0],
        lastVolume: last[1],
        sumValue: flows.reduce((a, f) => a + f[0], 0),
        sumVolume: flows.reduce((a, f) => a + f[1], 0),
        streakLength,
      };
      (sign > 0 ? buy : sell).push(entry);
    }
    // 기본 정렬: 마지막 거래일 순매수(순매도) 금액이 큰 순 — 같으면 누적 금액 순
    buy.sort((a, b) => b.lastValue - a.lastValue || b.sumValue - a.sumValue);
    sell.sort((a, b) => a.lastValue - b.lastValue || a.sumValue - b.sumValue);
    return { market, buy, sell };
  });
}

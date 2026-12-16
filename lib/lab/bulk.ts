// 여러 종목에 같은 전략 → 종목별 결과 + 묶음 요약 (화면 없는 시뮬레이션)
import { Evaluator, lookback, parse } from "./formula";
import { simulate, type Rule, type SimResult } from "./sim";
import type { Bars } from "./formula";
import type { StockRef } from "./data";

export interface BulkRow {
  code: string;
  name: string;
  market: StockRef["market"];
  trades: number;
  winRate: number;
  avgRet: number;
  totalRet: number;
  holdRet: number;
  holding: boolean;
  signal: boolean; // 마지막 날 살 신호
}

export interface BulkSummary {
  stocks: number;
  withTrades: number;
  trades: number;
  winRate: number; // 거래 기준
  avgTrade: number; // 거래 한 번 평균 %
  avgTotal: number; // 종목별 전략 수익 평균
  avgHold: number; // 종목별 그냥 보유 평균
  beatHold: number; // 전략이 보유보다 나은 종목 수 (거래 있던 종목 중)
  signals: number;
  holding: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;

export function runBulk(refs: StockRef[], bars: Map<string, Bars>, rule: Rule, onSimulated?: (result: SimResult, ref: StockRef) => void): { rows: BulkRow[]; summary: BulkSummary; from: string; to: string } {
  const warm = Math.max(lookback(parse(rule.buy)), rule.sell ? lookback(parse(rule.sell, { allowPos: true })) : 0) + 1;
  const rows: BulkRow[] = [];
  let trades = 0;
  let wins = 0;
  let sumRet = 0;
  let from = "";
  let to = "";
  for (const ref of refs) {
    const b = bars.get(ref.code);
    if (!b || b.close.length <= warm + 5) continue;
    const r = simulate(b, rule, warm, new Evaluator(b));
    onSimulated?.(r, ref);
    if (!from || r.from < from) from = r.from;
    if (r.to > to) to = r.to;
    const s = r.stats;
    trades += s.trades;
    wins += s.wins;
    sumRet += r.trades.filter((t) => t.reason !== "보유 중").reduce((a, t) => a + t.retPct, 0);
    rows.push({ code: ref.code, name: ref.name, market: ref.market, trades: s.trades, winRate: s.winRate, avgRet: s.avgRet, totalRet: s.totalRet, holdRet: s.holdRet, holding: s.holding, signal: s.signalToday });
  }
  const active = rows.filter((x) => x.trades > 0 || x.holding);
  const avg = (xs: number[]) => (xs.length ? r2(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
  return {
    rows,
    from,
    to,
    summary: {
      stocks: rows.length,
      withTrades: active.length,
      trades,
      winRate: trades ? Math.round((wins / trades) * 1000) / 10 : 0,
      avgTrade: trades ? r2(sumRet / trades) : 0,
      avgTotal: avg(active.map((x) => x.totalRet)),
      avgHold: avg(active.map((x) => x.holdRet)),
      beatHold: active.filter((x) => x.totalRet > x.holdRet).length,
      signals: rows.filter((x) => x.signal).length,
      holding: rows.filter((x) => x.holding).length,
    },
  };
}

import { researchStock, std, type DaySnapshot } from "./features";
import { tradingWindow } from "./trading";

export type MarketRegime = {
  version: 1;
  trend: "up" | "flat" | "down";
  highVol: boolean;
  return20: number;
  vol20: number;
  cutoff: number;
};

const trend = (r: number) => r > 0.03 + 1e-12 ? "up" : r < -0.03 - 1e-12 ? "down" : "flat";

export function validRegime(x?: MarketRegime): x is MarketRegime {
  return !!x && x.version === 1 && [x.return20, x.vol20, x.cutoff].every(Number.isFinite)
    && x.vol20 >= 0 && x.cutoff >= 0 && x.trend === trend(x.return20) && x.highVol === (x.vol20 > x.cutoff + 1e-12);
}

/** ml/market_regime.py와 같은 정의. 시장 분류용 수치만 만들고 모델 입력에는 넣지 않는다. */
export function marketRegime(history: DaySnapshot[]): MarketRegime | undefined {
  if (history.length < 121) return;
  const days = history.slice(-121);
  const expected = tradingWindow(days[120].basDd, 121, true);
  if (days.some((d, i) => d.basDd !== expected[i])) return;
  const returns: number[] = [];
  let prev = new Set<string>();
  for (const { rows } of days) {
    const eligible = new Set<string>();
    const seen = new Set<string>();
    let sum = 0, count = 0, kospi = false, kosdaq = false;
    for (const r of rows) {
      if (seen.has(r.code)) return;
      seen.add(r.code);
      if (!((r.open ?? 0) > 0 && (r.volume ?? 0) > 0)) continue;
      if (researchStock(r)) {
        eligible.add(r.code);
        if (r.market === "KOSPI") kospi = true;
        if (r.market === "KOSDAQ") kosdaq = true;
      }
      if (!prev.has(r.code) || !Number.isFinite(r.changePct)) continue;
      sum += Math.max(-0.3, Math.min(0.3, r.changePct / 100));
      count++;
    }
    if (!kospi || !kosdaq || (prev.size && !count)) return;
    if (count) returns.push(sum / count);
    prev = eligible;
  }
  const last = returns.slice(-20);
  const return20 = last.reduce((x, r) => x * (1 + r), 1) - 1;
  const vol20 = std(last);
  const prior = Array.from({ length: 100 }, (_, i) => std(returns.slice(i, i + 20))).sort((a, b) => a - b);
  // 99 * 0.75 = 74.25. 오늘의 변동성은 기준에서 제외한다.
  const cutoff = prior[74] * 0.75 + prior[75] * 0.25;
  return { version: 1, trend: trend(return20), highVol: vol20 > cutoff + 1e-12, return20, vol20, cutoff };
}

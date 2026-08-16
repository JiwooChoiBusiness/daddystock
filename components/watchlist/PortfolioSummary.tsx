"use client";

import { useMemo } from "react";
import { peekChartData, useChartStoreVersion } from "@/lib/hooks/useChartData";
import type { LevelsMap } from "@/lib/storage/levels";
import type { WatchlistItem } from "@/lib/storage/watchlist";
import { formatPrice } from "@/lib/format";

interface PortfolioSummaryProps {
  watchlist: WatchlistItem[];
  levelsMap: LevelsMap;
}

interface CurrencyTotal {
  currency: string;
  value: number; // 현재 평가금액
  cost: number; // 진입 원금
  count: number;
}

export default function PortfolioSummary({ watchlist, levelsMap }: PortfolioSummaryProps) {
  const version = useChartStoreVersion();

  const totals = useMemo<CurrencyTotal[]>(() => {
    void version; // 스토어 갱신 시 재계산
    const byCurrency = new Map<string, CurrencyTotal>();
    for (const w of watchlist) {
      const lv = levelsMap[w.symbol];
      if (!lv?.entry || !lv.qty) continue;
      const data = peekChartData(w.symbol, "1d");
      if (!data) continue;
      const cur = data.meta.currency;
      const t = byCurrency.get(cur) ?? { currency: cur, value: 0, cost: 0, count: 0 };
      t.value += data.meta.regularMarketPrice * lv.qty;
      t.cost += lv.entry * lv.qty;
      t.count += 1;
      byCurrency.set(cur, t);
    }
    return [...byCurrency.values()];
  }, [watchlist, levelsMap, version]);

  if (totals.length === 0) return null;

  return (
    <div className="mt-3 rounded-2xl bg-surface p-4">
      <h2 className="text-[13px] font-medium text-secondary">내 투자</h2>
      <div className="mt-1.5 flex flex-col gap-2">
        {totals.map((t) => {
          const pnl = t.value - t.cost;
          const pct = t.cost > 0 ? (pnl / t.cost) * 100 : 0;
          const cls = pnl > 0 ? "text-up" : pnl < 0 ? "text-down" : "text-secondary";
          return (
            <div key={t.currency}>
              <div className="tabular text-[24px] font-bold leading-tight">
                {formatPrice(t.value, t.currency)}
              </div>
              <div className={`tabular mt-0.5 text-[14px] font-semibold ${cls}`}>
                {pnl > 0 ? "+" : pnl < 0 ? "-" : ""}
                {formatPrice(Math.abs(pnl), t.currency)} ({pct > 0 ? "+" : ""}
                {pct.toFixed(2)}%)
                <span className="ml-1.5 text-[12px] font-normal text-tertiary">{t.count}종목</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

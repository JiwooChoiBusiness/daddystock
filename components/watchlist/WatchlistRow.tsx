"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useChartData } from "@/lib/hooks/useChartData";
import { useStorageValue } from "@/lib/hooks/useStorage";
import { computeMaCrossSignals, detectOptionsFrom } from "@/lib/signals";
import {
  EMPTY_STORED_SETTINGS,
  SETTINGS_KEY,
  mergeSettings,
  type DashSettings,
} from "@/lib/storage/settings";
import type { WatchlistItem } from "@/lib/storage/watchlist";
import { formatChange, formatPrice } from "@/lib/format";

const BADGE_MAX_BARS = 3; // 최근 3봉(≈3거래일) 이내 확정 신호만 배지 표시

export default function WatchlistRow({ item }: { item: WatchlistItem }) {
  const { data, loading } = useChartData(item.symbol, "1d");
  const storedSettings = useStorageValue<Partial<DashSettings>>(SETTINGS_KEY, EMPTY_STORED_SETTINGS);
  const merged = useMemo(() => mergeSettings(storedSettings), [storedSettings]);
  const maLines = merged.maLines;
  const signalFilter = merged.signal;

  const badge = useMemo(() => {
    if (!data || data.candles.length === 0) return null;
    const signals = computeMaCrossSignals(
      item.symbol,
      data.candles,
      maLines,
      detectOptionsFrom(signalFilter, false)
    );
    const lastIdx = data.candles.length - 1;
    const fresh = signals.filter((s) => !s.pending && lastIdx - s.barIndex <= BADGE_MAX_BARS);
    if (fresh.length === 0) return null;
    const s = fresh[fresh.length - 1];
    const days = lastIdx - s.barIndex;
    return {
      golden: s.direction === "golden",
      text: `${s.direction === "golden" ? "GC" : "DC"} ${s.pair.fastLabel}×${s.pair.slowLabel} · ${
        days === 0 ? "오늘" : `${days}일 전`
      }`,
    };
  }, [data, item.symbol, maLines, signalFilter]);

  const change = useMemo(() => {
    if (!data || data.candles.length < 2) return null;
    return formatChange(
      data.meta.regularMarketPrice,
      data.candles[data.candles.length - 2].close,
      data.meta.currency
    );
  }, [data]);

  return (
    <li>
      <Link
        href={`/stock/${encodeURIComponent(item.symbol)}`}
        className="flex items-center justify-between gap-3 py-3"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate text-[15px] font-semibold">{item.name}</span>
            {badge && (
              <span
                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold ${
                  badge.golden ? "bg-up-bg text-up" : "bg-down-bg text-down"
                }`}
              >
                {badge.text}
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[12px] text-tertiary">{item.symbol}</div>
        </div>
        <div className="shrink-0 text-right">
          {data ? (
            <>
              <div className="tabular text-[15px] font-bold">
                {formatPrice(data.meta.regularMarketPrice, data.meta.currency)}
              </div>
              {change && (
                <div
                  className={`tabular text-[12px] font-medium ${
                    change.direction === "up"
                      ? "text-up"
                      : change.direction === "down"
                        ? "text-down"
                        : "text-secondary"
                  }`}
                >
                  {change.text}
                </div>
              )}
            </>
          ) : loading ? (
            <div className="flex flex-col items-end gap-1.5">
              <div className="h-4 w-20 animate-pulse rounded bg-surface" />
              <div className="h-3 w-14 animate-pulse rounded bg-surface" />
            </div>
          ) : (
            <span className="text-[12px] text-tertiary">—</span>
          )}
        </div>
      </Link>
    </li>
  );
}

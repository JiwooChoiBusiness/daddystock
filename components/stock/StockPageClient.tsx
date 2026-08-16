"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import type { Interval } from "@/lib/types";
import { INTERVAL_ORDER, INTERVAL_SPECS, isInterval } from "@/lib/yahoo/limits";
import { useChartData } from "@/lib/hooks/useChartData";
import { formatChange, formatMarketTime, formatPrice } from "@/lib/format";
import { getKrxName } from "@/lib/krx/search";
import { addRecentSymbol } from "@/lib/storage/recent";
import StockChart from "@/components/chart/StockChart";

const INTRADAY_NOTE: Partial<Record<Interval, string>> = {
  "5m": "5분봉은 최근 60일까지 볼 수 있어요",
  "15m": "15분봉은 최근 60일까지 볼 수 있어요",
  "60m": "60분봉은 최근 2년까지 볼 수 있어요",
};

export default function StockPageClient({ symbol }: { symbol: string }) {
  return (
    <Suspense>
      <StockPageInner symbol={symbol} />
    </Suspense>
  );
}

function StockPageInner({ symbol }: { symbol: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const intervalParam = searchParams.get("interval") ?? "1d";
  const interval: Interval = isInterval(intervalParam) ? intervalParam : "1d";

  // 일봉은 헤더(현재가/등락)와 M3 신호 계산의 기준 — 항상 조회
  const daily = useChartData(symbol, "1d");
  const selected = useChartData(interval === "1d" ? null : symbol, interval);
  const chartState = interval === "1d" ? daily : selected;

  const [krxName, setKrxName] = useState<string | null>(null);
  useEffect(() => {
    getKrxName(symbol).then(setKrxName);
  }, [symbol]);

  const meta = daily.data?.meta ?? chartState.data?.meta ?? null;
  const displayName = krxName ?? meta?.name ?? symbol;

  // 최근 본 종목 저장 (이름 확정 후)
  useEffect(() => {
    if (meta) addRecentSymbol(symbol, krxName ?? meta.name);
  }, [symbol, krxName, meta]);

  const change = useMemo(() => {
    const candles = daily.data?.candles;
    if (!meta || !candles || candles.length < 2) return null;
    // 마지막 봉은 당일(진행 중일 수 있음) → 직전 봉 종가가 전일 종가
    return formatChange(meta.regularMarketPrice, candles[candles.length - 2].close, meta.currency);
  }, [daily.data, meta]);

  function setInterval(next: Interval) {
    const params = new URLSearchParams(searchParams.toString());
    if (next === "1d") params.delete("interval");
    else params.set("interval", next);
    router.replace(`/stock/${encodeURIComponent(symbol)}?${params.toString()}`, { scroll: false });
  }

  return (
    <main>
      {/* 스티키 헤더 */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 bg-base/95 px-3 backdrop-blur-sm">
        <button onClick={() => router.back()} aria-label="뒤로" className="p-2">
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 5-7 7 7 7" />
          </svg>
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[16px] font-semibold">{displayName}</div>
          <div className="text-[11px] text-tertiary">{symbol}</div>
        </div>
        {/* 관심종목 토글 — M3에서 활성화 */}
      </header>

      {/* 가격 헤더 */}
      <section className="px-5 pt-1">
        {meta ? (
          <>
            <div className="tabular text-[30px] font-bold leading-tight">
              {formatPrice(meta.regularMarketPrice, meta.currency)}
            </div>
            {change && (
              <div
                className={`tabular mt-0.5 text-[15px] font-medium ${
                  change.direction === "up" ? "text-up" : change.direction === "down" ? "text-down" : "text-secondary"
                }`}
              >
                {change.text}
              </div>
            )}
            <div className="mt-1 text-[12px] text-tertiary">
              {formatMarketTime(meta.regularMarketTime, meta.gmtoffset)} 기준 · {meta.exchange}
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-2 py-1">
            <div className="h-9 w-44 animate-pulse rounded-lg bg-surface" />
            <div className="h-5 w-32 animate-pulse rounded-lg bg-surface" />
          </div>
        )}
      </section>

      {/* 주기 선택 칩 */}
      <nav className="mt-4 flex gap-1.5 overflow-x-auto px-5 [scrollbar-width:none]">
        {INTERVAL_ORDER.map((iv) => (
          <button
            key={iv}
            onClick={() => setInterval(iv)}
            className={`h-9 shrink-0 rounded-full px-4 text-[13px] font-semibold ${
              iv === interval ? "bg-elevated text-primary" : "text-secondary"
            }`}
          >
            {INTERVAL_SPECS[iv].label}
          </button>
        ))}
      </nav>
      {INTRADAY_NOTE[interval] && (
        <p className="mt-1.5 px-5 text-[12px] text-tertiary">{INTRADAY_NOTE[interval]}</p>
      )}

      {/* 차트 */}
      <section className="mt-2">
        {chartState.error ? (
          <div className="mx-5 flex h-[380px] flex-col items-center justify-center gap-3 rounded-2xl bg-surface">
            <p className="text-[14px] text-secondary">{chartState.error}</p>
            <button
              onClick={chartState.refetch}
              className="h-10 rounded-xl bg-accent px-5 text-[14px] font-semibold text-white"
            >
              다시 시도
            </button>
          </div>
        ) : chartState.data ? (
          <div className="relative">
            <StockChart
              candles={chartState.data.candles}
              gmtoffset={chartState.data.meta.gmtoffset}
              currency={chartState.data.meta.currency}
              interval={interval}
              height={380}
            />
            {chartState.loading && (
              <div className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-accent" />
            )}
          </div>
        ) : (
          <div className="mx-5 h-[380px] animate-pulse rounded-2xl bg-surface" />
        )}
      </section>
    </main>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import type { ChartResponse, Interval } from "@/lib/types";
import { INTERVAL_SPECS } from "@/lib/yahoo/limits";

interface CacheEntry {
  data: ChartResponse;
  fetchedAt: number;
}

// 탭 전환/주기 왕복 대비 클라이언트 단기 캐시 (모듈 스코프 — 페이지 이동에도 유지)
const cache = new Map<string, CacheEntry>();

export interface ChartDataState {
  data: ChartResponse | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useChartData(symbol: string | null, interval: Interval): ChartDataState {
  const [data, setData] = useState<ChartResponse | null>(null);
  const [loading, setLoading] = useState(!!symbol);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!symbol) return;
    const key = `${symbol}|${interval}`;
    const ttlMs = INTERVAL_SPECS[interval].ttlSeconds * 1000;
    const cached = cache.get(key);
    if (cached && Date.now() - cached.fetchedAt < ttlMs) {
      setData(cached.data);
      setLoading(false);
      setError(null);
      return;
    }
    // 캐시가 오래됐어도 우선 보여주고 뒤에서 갱신 (SWR)
    if (cached) setData(cached.data);
    else setData(null);

    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;
    setLoading(true);
    setError(null);

    fetch(`/api/chart?symbol=${encodeURIComponent(symbol)}&interval=${interval}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body?.error?.message ?? "차트를 불러오지 못했어요");
        cache.set(key, { data: body, fetchedAt: Date.now() });
        setData(body);
      })
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setError(e instanceof Error ? e.message : "차트를 불러오지 못했어요");
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [symbol, interval, tick]);

  return { data, loading, error, refetch: () => setTick((t) => t + 1) };
}

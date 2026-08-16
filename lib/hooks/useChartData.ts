"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { ChartResponse, Interval } from "@/lib/types";
import { INTERVAL_SPECS } from "@/lib/yahoo/limits";

// 차트 데이터 외부 스토어: 같은 종목+주기를 보는 모든 컴포넌트가
// 항목을 공유해 중복 요청을 막는다 (종목 상세 헤더/차트, 홈 배지 공용).

interface Entry {
  data: ChartResponse | null;
  error: string | null;
  fetchedAt: number;
  inFlight: boolean;
}

const EMPTY_ENTRY: Entry = { data: null, error: null, fetchedAt: 0, inFlight: false };

const store = new Map<string, Entry>();
const listeners = new Set<() => void>();
let version = 0; // 스토어 변경 카운터 (집계 컴포넌트의 스냅샷 키)

function emit() {
  version++;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function keyOf(symbol: string, interval: Interval) {
  return `${symbol}|${interval}`;
}

export function ensureChartData(symbol: string, interval: Interval, force = false): void {
  const key = keyOf(symbol, interval);
  const entry = store.get(key);
  const ttlMs = INTERVAL_SPECS[interval].ttlSeconds * 1000;
  if (entry?.inFlight) return;
  if (!force && entry?.data && Date.now() - entry.fetchedAt < ttlMs) return;

  store.set(key, { ...(entry ?? EMPTY_ENTRY), error: null, inFlight: true });
  emit();

  fetch(`/api/chart?symbol=${encodeURIComponent(symbol)}&interval=${interval}`)
    .then(async (res) => {
      const body = await res.json();
      if (!res.ok) throw new Error(body?.error?.message ?? "차트를 불러오지 못했어요");
      store.set(key, { data: body, error: null, fetchedAt: Date.now(), inFlight: false });
    })
    .catch((e: unknown) => {
      const prev = store.get(key);
      store.set(key, {
        data: prev?.data ?? null, // 갱신 실패 시 기존 데이터 유지 (SWR)
        error: e instanceof Error ? e.message : "차트를 불러오지 못했어요",
        fetchedAt: prev?.fetchedAt ?? 0,
        inFlight: false,
      });
    })
    .finally(emit);
}

/** 여러 종목을 집계하는 컴포넌트용: 스토어가 바뀔 때마다 리렌더 트리거 */
export function useChartStoreVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => 0
  );
}

/** 렌더 중 스토어 직접 읽기 (useChartStoreVersion과 함께 사용) */
export function peekChartData(symbol: string, interval: Interval): ChartResponse | null {
  return store.get(keyOf(symbol, interval))?.data ?? null;
}

export interface ChartDataState {
  data: ChartResponse | null;
  loading: boolean;
  error: string | null;
  refetch: () => void;
}

export function useChartData(symbol: string | null, interval: Interval): ChartDataState {
  const key = symbol ? keyOf(symbol, interval) : null;
  const entry = useSyncExternalStore(
    subscribe,
    () => (key ? (store.get(key) ?? EMPTY_ENTRY) : EMPTY_ENTRY),
    () => EMPTY_ENTRY
  );

  useEffect(() => {
    if (symbol) ensureChartData(symbol, interval);
  }, [symbol, interval]);

  return {
    data: entry.data,
    loading: !!symbol && (entry.inFlight || (!entry.data && !entry.error)),
    error: entry.error,
    refetch: () => {
      if (symbol) ensureChartData(symbol, interval, true);
    },
  };
}

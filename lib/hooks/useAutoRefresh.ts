"use client";

import { useEffect } from "react";
import type { Interval } from "@/lib/types";
import { ensureChartData } from "./useChartData";

const REFRESH_MS = 60_000;

/**
 * 탭이 보이는 동안 1분마다 지정 종목들의 데이터를 갱신한다 (TTL을 존중하므로 과호출 없음).
 * 탭 복귀 시에도 즉시 갱신. 장 마감 후에는 값이 안 바뀔 뿐 호출량은 미미(분당 1회).
 */
export function useAutoRefresh(targets: { symbol: string; interval: Interval }[]): void {
  // 대상 목록을 값으로 비교 (배열 참조가 렌더마다 바뀌어도 재구독하지 않도록)
  const key = targets.map((t) => `${t.symbol}|${t.interval}`).join(",");

  useEffect(() => {
    if (!key) return;
    const parsed = key.split(",").map((k) => {
      const [symbol, interval] = k.split("|");
      return { symbol, interval: interval as Interval };
    });
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      for (const t of parsed) ensureChartData(t.symbol, t.interval);
    };
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [key]);
}

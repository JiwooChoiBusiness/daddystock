"use client";
// 가격 알림 목록 — 종목 화면 시트와 검색 탭 목록이 같은 값을 보게 한 곳에 들고 있음 (서버 /api/alerts)
import { useEffect, useSyncExternalStore } from "react";
import type { PriceAlert } from "./price";

let items: PriceAlert[] | null = null;
let loading = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

async function call(init?: RequestInit, qs = ""): Promise<void> {
  const r = await fetch(`/api/alerts${qs}`, { cache: "no-store", ...init });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error?.message ?? "가격 알림을 처리하지 못했어요");
  items = b.items as PriceAlert[];
  emit();
}

export function reloadAlerts(): void {
  if (loading) return;
  loading = true;
  call()
    .catch(() => {
      items ??= [];
      emit();
    })
    .finally(() => {
      loading = false;
    });
}

export const addAlert = (body: { symbol: string; name: string; price: number; basePrice: number }) =>
  call({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const removeAlert = (id: string) => call({ method: "DELETE" }, `?id=${encodeURIComponent(id)}`);
export const clearDoneAlerts = () => call({ method: "DELETE" }, "?done=1");

/** null = 아직 불러오는 중 */
export function useAlerts(): PriceAlert[] | null {
  const v = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => items,
    () => null
  );
  useEffect(() => {
    reloadAlerts();
  }, []);
  return v;
}

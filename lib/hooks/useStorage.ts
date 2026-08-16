"use client";

import { useSyncExternalStore } from "react";
import { storageGet, subscribeStorage } from "@/lib/storage/store";

/**
 * localStorage 값을 React 상태처럼 구독한다.
 * fallback은 모듈 상수 등 안정된 참조여야 한다 (매 렌더 새 객체 금지).
 * 서버 렌더에서는 fallback을 반환하고, 클라이언트에서 실제 값으로 자연 전환된다.
 */
export function useStorageValue<T>(key: string, fallback: T): T {
  return useSyncExternalStore(
    subscribeStorage,
    () => storageGet(key, fallback),
    () => fallback
  );
}

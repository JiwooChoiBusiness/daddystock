"use client";

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";

// 화면 상태를 '이 탭'의 sessionStorage에 기억 — 종목 화면에 갔다가 뒤로 와도 보던 그대로 (일수·정렬·검색·스크롤 등).
// 주소(경로+쿼리)별로 따로 기억해서, 카톡 [전체 보기]처럼 다른 링크로 새로 들어오면 그 링크 기준으로 새로 시작한다.
// 탭(앱)을 닫으면 사라진다. 서버 렌더에서는 초기값을 쓰고, 브라우저에서 저장값으로 자연스럽게 바뀐다(하이드레이션 안전).

const listeners = new Set<() => void>();
const cache = new Map<string, unknown>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

const keyFor = (name: string) => (typeof window === "undefined" ? "" : `ss:${window.location.pathname}${window.location.search}:${name}`);

function read<T>(key: string, fallback: T): T {
  if (!key) return fallback;
  if (cache.has(key)) return cache.get(key) as T;
  let v = fallback;
  try {
    const raw = window.sessionStorage.getItem(key);
    if (raw != null) v = JSON.parse(raw) as T;
  } catch {
    // 저장소를 못 쓰면 초기값
  }
  cache.set(key, v);
  return v;
}

function write<T>(key: string, v: T) {
  if (!key) return;
  cache.set(key, v);
  try {
    window.sessionStorage.setItem(key, JSON.stringify(v));
  } catch {
    // 용량 초과 등 — 메모리로는 계속 동작
  }
  listeners.forEach((l) => l());
}

/** useState와 같은 모양. initial은 원시값이거나 안정된 참조로 */
export function useSessionState<T>(name: string, initial: T): [T, (v: T | ((prev: T) => T)) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(keyFor(name), initial),
    () => initial
  );
  const set = useCallback(
    (v: T | ((prev: T) => T)) => {
      const key = keyFor(name);
      const prev = read(key, initial);
      write(key, typeof v === "function" ? (v as (p: T) => T)(prev) : v);
    },
    [name, initial]
  );
  return [value, set];
}

/**
 * 스크롤 위치 기억·복원. ready(목록이 그려졌을 때)가 처음 true가 되면 한 번 복원한다.
 * 스크롤할 때마다 위치를 저장해 두므로, 종목을 눌러 이동해도 마지막 위치가 남는다.
 */
export function useScrollRestore(name: string, ready: boolean) {
  const restored = useRef(false);
  useEffect(() => {
    const key = keyFor(`scroll:${name}`);
    let t: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        try {
          window.sessionStorage.setItem(key, String(Math.round(window.scrollY)));
        } catch {}
      }, 120);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener("scroll", onScroll);
    };
  }, [name]);

  useEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    const y = Number(window.sessionStorage.getItem(keyFor(`scroll:${name}`)) ?? 0);
    if (y > 0) requestAnimationFrame(() => window.scrollTo(0, y));
  }, [ready, name]);
}

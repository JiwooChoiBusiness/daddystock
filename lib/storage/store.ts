// localStorage 안전 접근 계층. 컴포넌트가 localStorage를 직접 만지지 않는다.
// 키는 td.v1.* 네임스페이스 — 스키마가 바뀌면 v2로 마이그레이션.

const PREFIX = "td.v1.";

export function storageGet<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(PREFIX + key);
    if (raw == null) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function storageSet<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // 용량 초과 등 — 조용히 무시 (핵심 기능은 저장 없이도 동작)
  }
}

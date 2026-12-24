// localStorage 안전 접근 계층 + 구독 가능한 외부 스토어.
// 컴포넌트는 localStorage를 직접 만지지 않고, React에서는 useStorageValue 훅으로 읽는다.
// 키는 td.v1.* 네임스페이스 — 스키마가 바뀌면 v2로 마이그레이션.

import { GUEST_STORAGE_PREFIX, isGuestBrowser } from "@/lib/auth/guestClient";

// 3분 체험 게스트는 다른 이름으로 저장 (화면을 새로 열 때 한 번 정함 — 체험 시작·로그인은 늘 새로 엶)
let prefix: string | null = null;
const keyOf = (key: string) => (prefix ??= isGuestBrowser() ? GUEST_STORAGE_PREFIX : "td.v1.") + key;

type Listener = () => void;
const listeners = new Set<Listener>();
// 어떤 키가 바뀌었는지 알아야 하는 쪽(서버 동기화)용
type WriteListener = (key: string, value: unknown) => void;
const writeListeners = new Set<WriteListener>();
// 파싱된 스냅샷 캐시 — useSyncExternalStore가 안정된 참조를 요구하므로 필수.
// 브라우저에서만 사용 (서버에서 채우면 요청 간에 값이 새어 나간다).
const cache = new Map<string, unknown>();

/**
 * 저장 값 읽기. fallback은 모듈 상수 등 안정된 참조여야 한다
 * (스냅샷 비교에 Object.is를 사용하므로 매 호출 새 객체를 넘기면 무한 렌더).
 */
export function storageGet<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  if (cache.has(key)) return cache.get(key) as T;
  let value: T;
  try {
    const raw = window.localStorage.getItem(keyOf(key));
    value = raw == null ? fallback : (JSON.parse(raw) as T);
  } catch {
    value = fallback;
  }
  cache.set(key, value);
  return value;
}

/** 저장 + 구독자 통지. 반드시 새 객체를 넘길 것 (기존 객체 변형 금지 — 참조 비교로 변경을 감지). */
export function storageSet<T>(key: string, value: T): void {
  if (typeof window === "undefined") return;
  cache.set(key, value);
  try {
    window.localStorage.setItem(keyOf(key), JSON.stringify(value));
  } catch {
    // 용량 초과 등 — 메모리 캐시로는 계속 동작
  }
  listeners.forEach((l) => l());
  writeListeners.forEach((l) => l(key, value));
}

/** 키별 저장 알림 구독 (lib/storage/sync.ts) */
export function subscribeWrites(listener: WriteListener): () => void {
  writeListeners.add(listener);
  return () => {
    writeListeners.delete(listener);
  };
}

export function subscribeStorage(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

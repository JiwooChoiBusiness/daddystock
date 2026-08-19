import { storageGet, storageSet } from "./store";

// 종목별 이격 필터 오버라이드 — "이 종목 최적 필터" 적용 결과.
// 있으면 그 종목의 신호 계산(차트/배지/푸시)에서 전역 설정 대신 사용.
export type SignalOverrides = Record<string, { minGapPct: number }>;

export const SIGNAL_OVERRIDES_KEY = "signalOverrides";
export const EMPTY_OVERRIDES: SignalOverrides = {};

export function getSignalOverrides(): SignalOverrides {
  return storageGet<SignalOverrides>(SIGNAL_OVERRIDES_KEY, EMPTY_OVERRIDES);
}

/** null이면 오버라이드 해제 (전역 설정으로 복귀) */
export function setGapOverride(symbol: string, minGapPct: number | null): void {
  const map = getSignalOverrides();
  const next: SignalOverrides = { ...map };
  if (minGapPct == null) delete next[symbol];
  else next[symbol] = { minGapPct };
  storageSet(SIGNAL_OVERRIDES_KEY, next);
}

import type { MaConfig } from "@/lib/types";
import type { SignalFilter } from "@/lib/storage/settings";

// 기기(브라우저)별 푸시 등록 정보 — 클라이언트가 만들고 서버(Blob)에 저장.
// 크론 스캔이 이 정보만으로 조건을 평가한다 (로그인 없는 구조의 서버측 스냅샷).
export interface PushDeviceRecord {
  id: string; // 클라이언트 생성 랜덤 id
  subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  };
  watchlist: { symbol: string; name: string }[];
  /** 종목별 목표/손절 (도달 알림 대상) */
  levels: Record<string, { target?: number; stop?: number }>;
  maLines: MaConfig[];
  signal: SignalFilter;
  /** 종목별 이격 필터 오버라이드 — 크로스 판정 시 전역 signal보다 우선 */
  signalOverrides?: Record<string, { minGapPct: number }>;
  /** 중복 발송 방지 상태 — 크론 스캔이 갱신 */
  alerts?: {
    /** `${symbol}|target|${value}` 또는 `${symbol}|stop|${value}` → 발송 epoch(ms) */
    sent: Record<string, number>;
    /** symbol → 마지막으로 알린 크로스 신호의 time(초) */
    lastCrossTime: Record<string, number>;
  };
  updatedAt: number;
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
}

import type { Interval } from "@/lib/types";

// interval별 조회 전략의 단일 소스.
// 야후 분봉 한도: 1m≈7일, 5m/15m/30m≈60일, 60m≈730일. 일봉 이상은 제한 없음.
// 전략: interval이 허용하는 최대치에 가깝게 넉넉히 받아와서 (MA 워밍업 + 과거 크로스 확보)
// 차트는 initialBars 만큼만 초기 표시하고 나머지는 팬/줌으로 탐색한다.
export interface IntervalSpec {
  /** 일봉 이상: 야후 range 토큰. 분봉: null (period1/period2 사용) */
  rangeToken: string | null;
  /** 분봉일 때 지금으로부터 며칠 전까지 (야후 한도보다 하루 여유) */
  maxAgeDays: number | null;
  /** 차트 초기 표시 봉 수 */
  initialBars: number;
  /** 서버/CDN 캐시 TTL (초) */
  ttlSeconds: number;
  /** 시간축에 시:분 표시 여부 */
  timeVisible: boolean;
  /** UI 표시 라벨 */
  label: string;
}

export const INTERVAL_SPECS: Record<Interval, IntervalSpec> = {
  // 1d TTL 60초: 장중 자동 새로고침(1분 주기)이 현재가를 갱신할 수 있는 상한
  "1d": { rangeToken: "5y", maxAgeDays: null, initialBars: 130, ttlSeconds: 60, timeVisible: false, label: "일" },
  "1wk": { rangeToken: "10y", maxAgeDays: null, initialBars: 120, ttlSeconds: 1800, timeVisible: false, label: "주" },
  "1mo": { rangeToken: "max", maxAgeDays: null, initialBars: 120, ttlSeconds: 1800, timeVisible: false, label: "월" },
  "5m": { rangeToken: null, maxAgeDays: 59, initialBars: 120, ttlSeconds: 30, timeVisible: true, label: "5분" },
  "15m": { rangeToken: null, maxAgeDays: 59, initialBars: 120, ttlSeconds: 180, timeVisible: true, label: "15분" },
  "60m": { rangeToken: null, maxAgeDays: 729, initialBars: 140, ttlSeconds: 180, timeVisible: true, label: "60분" },
};

export const INTERVAL_ORDER: Interval[] = ["1d", "1wk", "1mo", "5m", "15m", "60m"];

export function isInterval(v: string): v is Interval {
  return v in INTERVAL_SPECS;
}

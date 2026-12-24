import type { MaConfig } from "@/lib/types";
import { MA_PRESETS } from "@/lib/presets";
import { storageGet, storageSet } from "./store";

export type Theme = "dark" | "light";

export interface SignalFilter {
  /** 교차 후 n봉 유지 시 확정 (분봉은 +1봉 가산) */
  confirmBars: number;
  /** 교차 봉 최소 이격 % */
  minGapPct: number;
}

export interface DashSettings {
  maLines: MaConfig[];
  /** boll 가격 칸 볼린저 두 개(3일·시가·3배 + 20일·종가·2배) · obv OBV 칸(MACD 위) — 2026-12-18 추가, 기본 켜짐 */
  indicators: { rsi: boolean; macd: boolean; disparity: boolean; boll: boolean; obv: boolean };
  /** 이격도 기준 MA 기간 */
  disparityBase: number;
  signal: SignalFilter;
  theme: Theme;
  /** 차트를 처음 열 때 보이는 봉 개수 (이후 팬/줌으로 탐색) */
  chartBars: number;
  /** 종목 차트 [ML] 카드 표시 (5일 뒤 오를 확률·시장보다 나을 확률·등급) */
  mlOverlay: boolean;
}

/** 처음 보이는 봉 개수: 직접 입력 (2026-12-18 — 20·40·60·120 중 고르던 것), 범위 */
export const CHART_BARS_MIN = 5;
export const CHART_BARS_MAX = 250;
export const clampChartBars = (n: number) => Math.max(CHART_BARS_MIN, Math.min(CHART_BARS_MAX, Math.round(n)));

export const DEFAULT_SETTINGS: DashSettings = {
  maLines: MA_PRESETS[0].lines,
  indicators: { rsi: true, macd: true, disparity: false, boll: true, obv: true },
  disparityBase: 20,
  signal: { confirmBars: 1, minGapPct: 0.1 },
  theme: "dark",
  chartBars: 40, // 안 정한 사람 기본 (2026-12-18: 20 → 40)
  mlOverlay: true, // 게스트·새로 들어온 사람은 켜진 채로 (2026-12-25). 설정을 저장한 적 있는 사람은 아래 mergeSettings에서 그대로 둠
};

export const SETTINGS_KEY = "settings";
export const EMPTY_STORED_SETTINGS: Partial<DashSettings> = {};

/** 저장본(부분일 수 있음) → 완전한 설정. 구버전 스키마에 새 키가 없어도 안전. */
export function mergeSettings(stored: Partial<DashSettings>): DashSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    indicators: { ...DEFAULT_SETTINGS.indicators, ...stored.indicators },
    signal: { ...DEFAULT_SETTINGS.signal, ...stored.signal },
    // 예전에 저장한 설정에 이 항목이 없으면 그때 기본값(꺼짐) 그대로
    mlOverlay: stored.mlOverlay ?? (Object.keys(stored).length === 0 && DEFAULT_SETTINGS.mlOverlay),
    chartBars: typeof stored.chartBars === "number" && Number.isFinite(stored.chartBars) ? clampChartBars(stored.chartBars) : DEFAULT_SETTINGS.chartBars,
  };
}

export function getSettings(): DashSettings {
  return mergeSettings(storageGet<Partial<DashSettings>>(SETTINGS_KEY, EMPTY_STORED_SETTINGS));
}

export function saveSettings(settings: DashSettings): void {
  storageSet(SETTINGS_KEY, settings);
}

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
  indicators: { rsi: boolean; macd: boolean; disparity: boolean };
  /** 이격도 기준 MA 기간 */
  disparityBase: number;
  signal: SignalFilter;
  theme: Theme;
  /** 차트를 처음 열 때 보이는 봉 개수 (이후 팬/줌으로 탐색) */
  chartBars: number;
  /** 종목 차트 [ML] 카드 표시 (5일 뒤 오를 확률·시장보다 나을 확률·등급) */
  mlOverlay: boolean;
}

export const CHART_BARS_OPTIONS = [20, 40, 60, 120] as const;

export const DEFAULT_SETTINGS: DashSettings = {
  maLines: MA_PRESETS[0].lines,
  indicators: { rsi: true, macd: true, disparity: false },
  disparityBase: 20,
  signal: { confirmBars: 1, minGapPct: 0.1 },
  theme: "dark",
  chartBars: 20,
  mlOverlay: false,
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
  };
}

export function getSettings(): DashSettings {
  return mergeSettings(storageGet<Partial<DashSettings>>(SETTINGS_KEY, EMPTY_STORED_SETTINGS));
}

export function saveSettings(settings: DashSettings): void {
  storageSet(SETTINGS_KEY, settings);
}

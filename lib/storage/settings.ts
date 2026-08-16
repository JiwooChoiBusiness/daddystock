import type { MaConfig } from "@/lib/types";
import { MA_PRESETS } from "@/lib/presets";
import { storageGet, storageSet } from "./store";

export interface DashSettings {
  maLines: MaConfig[];
  indicators: { rsi: boolean; macd: boolean; disparity: boolean };
  /** 이격도 기준 MA 기간 */
  disparityBase: number;
}

export const DEFAULT_SETTINGS: DashSettings = {
  maLines: MA_PRESETS[0].lines,
  indicators: { rsi: true, macd: true, disparity: false },
  disparityBase: 20,
};

export const SETTINGS_KEY = "settings";
export const EMPTY_STORED_SETTINGS: Partial<DashSettings> = {};

/** 저장본(부분일 수 있음) → 완전한 설정. 구버전 스키마에 새 키가 없어도 안전. */
export function mergeSettings(stored: Partial<DashSettings>): DashSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    indicators: { ...DEFAULT_SETTINGS.indicators, ...stored.indicators },
  };
}

export function getSettings(): DashSettings {
  return mergeSettings(storageGet<Partial<DashSettings>>(SETTINGS_KEY, EMPTY_STORED_SETTINGS));
}

export function saveSettings(settings: DashSettings): void {
  storageSet(SETTINGS_KEY, settings);
}

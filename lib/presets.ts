import type { MaConfig, MaType } from "./types";

// MA 선 팔레트 — 캔들 빨강/파랑과 구분되는 6색 (다크/라이트 양쪽 대비 확보)
export const MA_PALETTE = ["#f5a623", "#b084f5", "#2bc48a", "#f26bb2", "#4dc8e0", "#a3ad70"];

export function makeMaLine(period: number, type: MaType, colorIndex: number): MaConfig {
  return {
    id: `${type}${period}`, // 같은 종류+기간 중복 추가는 UI에서 차단
    period,
    type,
    color: MA_PALETTE[colorIndex % MA_PALETTE.length],
    visible: true,
  };
}

export interface MaPreset {
  id: string;
  name: string;
  lines: MaConfig[];
}

// 고정 프리셋 4종 (사용자 정의 프리셋은 2단계)
export const MA_PRESETS: MaPreset[] = [
  { id: "default", name: "기본", lines: [5, 20, 60, 120].map((p, i) => makeMaLine(p, "SMA", i)) },
  { id: "short", name: "단기", lines: [5, 10, 20].map((p, i) => makeMaLine(p, "SMA", i)) },
  { id: "long", name: "장기", lines: [20, 60, 120, 240].map((p, i) => makeMaLine(p, "SMA", i)) },
  { id: "ema", name: "EMA 크로스", lines: [12, 26].map((p, i) => makeMaLine(p, "EMA", i)) },
];

export const MAX_MA_LINES = 6;

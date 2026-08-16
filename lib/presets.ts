import type { MaConfig, MaType } from "./types";

// MA 선 팔레트 — 캔들 빨강/파랑과 구분되는 6색.
// 저장되는 값은 이 hex 리터럴이지만, 렌더링 시 maColorVar()로 CSS 변수(--ma-N)로
// 해석해 라이트 테마에서는 저명도 버전이 적용된다 (globals.css 참고).
export const MA_PALETTE = ["#f5a623", "#b084f5", "#2bc48a", "#f26bb2", "#4dc8e0", "#a3ad70"];

/** 팔레트 색이면 테마 대응 CSS 변수로, 아니면 원본 그대로 */
export function maColorVar(color: string): string {
  const idx = MA_PALETTE.indexOf(color.toLowerCase());
  return idx >= 0 ? `var(--ma-${idx + 1})` : color;
}

let seq = 0;

export function makeMaLine(period: number, type: MaType, colorIndex: number): MaConfig {
  return {
    // id는 생성 시 1회 부여되는 불변 값 (편집으로 바뀌지 않음 — React key 안정성).
    // 같은 종류+기간 중복은 UI에서 type/period 필드 비교로 차단.
    id: `ma-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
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

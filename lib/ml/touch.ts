// 목표가·손절가: 5거래일 안에 먼저 닿을 확률(ml/exp09_touch.py가 만든 lib/ml/touch.json) + 변동성 기반 손절가 제안.
// 순수 함수 (브라우저에서 종목 일봉으로 계산).
import type { Candle } from "@/lib/types";

interface Group {
  upTouch: number[];
  dnTouch: number[];
  upFirst: number[][];
  dnFirst: number[][];
  same: number[][];
}
export interface TouchTable {
  grid: number[]; // 0.25σ ~ 10σ
  horizon: number;
  sigmaCuts: [number, number]; // 차분 < cuts[0] ≤ 보통 < cuts[1] ≤ 출렁
  groups: Group[];
}

export interface TouchOdds {
  targetReached?: boolean; // 이미 목표가 위
  stopReached?: boolean; // 이미 손절가 아래
  targetFirst?: number; // 목표·손절 둘 다 있을 때: 목표가에 먼저 닿을 확률
  stopFirst?: number;
  neither?: number;
  targetTouch?: number; // 목표가만 있을 때: 한 번이라도 닿을 확률
  stopTouch?: number;
}

function bracket(grid: number[], x: number): [number, number, number] {
  if (x <= grid[0]) return [0, 0, 0];
  const n = grid.length - 1;
  if (x >= grid[n]) return [n, n, 0];
  let i = 0;
  while (grid[i + 1] < x) i++;
  return [i, i + 1, (x - grid[i]) / (grid[i + 1] - grid[i])];
}
const lerp1 = (grid: number[], v: number[], x: number) => {
  const [a, b, t] = bracket(grid, x);
  return v[a] + t * (v[b] - v[a]);
};
const lerp2 = (grid: number[], m: number[][], x: number, y: number) => {
  const [a, b, t] = bracket(grid, x);
  const [c, d, s] = bracket(grid, y);
  const top = m[a][c] + s * (m[a][d] - m[a][c]);
  const bot = m[b][c] + s * (m[b][d] - m[b][c]);
  return top + t * (bot - top);
};

/** close: 지금 가격, sigma: 최근 20일 일간 수익률 표준편차 */
export function touchOdds(T: TouchTable, close: number, sigma: number | null, target?: number, stop?: number): TouchOdds | null {
  if (!(close > 0) || !sigma || !(sigma > 0) || (target == null && stop == null)) return null;
  const g = T.groups[sigma < T.sigmaCuts[0] ? 0 : sigma < T.sigmaCuts[1] ? 1 : 2];
  const out: TouchOdds = {};
  const u = target != null ? (target / close - 1) / sigma : null;
  const d = stop != null ? (1 - stop / close) / sigma : null;
  if (u != null && u <= 0) out.targetReached = true;
  if (d != null && d <= 0) out.stopReached = true;
  if (u != null && u > 0 && d != null && d > 0) {
    const same = lerp2(T.grid, g.same, u, d);
    out.targetFirst = lerp2(T.grid, g.upFirst, u, d) + same / 2;
    out.stopFirst = lerp2(T.grid, g.dnFirst, u, d) + same / 2;
    out.neither = Math.max(0, 1 - out.targetFirst - out.stopFirst);
  } else {
    if (u != null && u > 0) out.targetTouch = lerp1(T.grid, g.upTouch, u);
    if (d != null && d > 0) out.stopTouch = lerp1(T.grid, g.dnTouch, d);
  }
  return out;
}

/** 최근 14일 평균 하루 진폭 (ATR, 가격 단위). 전날 종가와의 갭까지 포함 */
export function atr14(candles: Candle[]): number | null {
  if (candles.length < 15) return null;
  const c = candles.slice(-15);
  let s = 0;
  for (let i = 1; i < c.length; i++) {
    const { high, low } = c[i];
    const prev = c[i - 1].close;
    s += Math.max(high - low, Math.abs(high - prev), Math.abs(low - prev));
  }
  return s / 14;
}

/** KRX 호가 단위 (2023년 이후 코스피·코스닥 공통) */
export function krxTick(price: number): number {
  if (price < 2000) return 1;
  if (price < 5000) return 5;
  if (price < 20000) return 10;
  if (price < 50000) return 50;
  if (price < 200000) return 100;
  if (price < 500000) return 500;
  return 1000;
}

/** 손절가 제안: 진입가 − 하루 평균 진폭 × 2 (국내는 호가 단위로 내림) */
export function suggestStop(entry: number, atr: number, krx: boolean): number {
  const raw = entry - 2 * atr;
  if (!krx) return Math.round(raw * 100) / 100;
  const tick = krxTick(raw);
  return Math.floor(raw / tick) * tick;
}

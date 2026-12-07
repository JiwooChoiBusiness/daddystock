// ML 확률 표시 (서버·브라우저 공용, 순수 함수): 그날 점수 백분위 → 보정표(ml/exp08_calib.py가 만든 lib/ml/calib.json)로
// '다른 종목보다 나을 확률'(화면엔 '10번 중 몇 번'), 그리고 '오르면·내리면 보통 몇 %'.
export interface Calib {
  fitFrom: string;
  fitTo: string;
  grid: number[]; // 백분위 칸 (0~1, 오름차순)
  up: number[]; // 칸별 오를 확률
  beat: number[]; // 칸별 시장(평균)보다 나을 확률
  med: number[]; // 칸별 그날 중간 종목보다 나을 확률 (화면 '10번 중 몇 번')
  zpos: number; // 5일 수익률 ÷ (20일 변동성·√5)의 양수 쪽 중앙값
  zneg: number; // 음수 쪽 중앙값
  check: Record<"up" | "beat" | "med", { calibErr: number; brier: number; brierBase: number; passed: boolean; recentMonthlyErr: number }>;
}

/** 칸 사이 직선 보간 (범위 밖은 끝값) */
export function interp(grid: number[], vals: number[], x: number): number {
  if (!(x > grid[0])) return vals[0];
  for (let i = 1; i < grid.length; i++) {
    if (x <= grid[i]) {
      const t = (x - grid[i - 1]) / (grid[i] - grid[i - 1]);
      return vals[i - 1] + t * (vals[i] - vals[i - 1]);
    }
  }
  return vals[vals.length - 1];
}

/** 그날 점수들 중 이 점수의 백분위 (0~1, 같은 점수는 평균 순위) — 파이썬 rank(pct=True)와 같음 */
export function percentile(all: number[], p: number): number {
  let below = 0;
  let equal = 0;
  for (const v of all) {
    if (v < p) below++;
    else if (v === p) equal++;
  }
  return all.length ? (below + (equal + 1) / 2) / all.length : 0.5;
}

/** 오르면·내리면 보통 (5거래일, 비율) — 20일 변동성 σ 기준 */
export function typicalMoves(calib: Calib, sigma: number): { up: number; down: number } {
  const k = sigma * Math.sqrt(5);
  return { up: calib.zpos * k, down: calib.zneg * k };
}

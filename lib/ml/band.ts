// 차트 [ML] 범위 부채꼴: 경험분포 × 최근 20일 변동성 (봉인 구간 검증 80% 구간 적중 78.3%, 50% 46.7%)
// 5거래일 뒤 수익률 분위수 q × σ20 × √h 로 1~5일 앞 범위를 그린다 (1~4일은 √h 로 줄인 근사).
import type { Candle } from "@/lib/types";

export interface BandPoint {
  time: number; // 거래소 시차 미적용 epoch (캔들과 같은 규칙)
  q10: number;
  q25: number;
  q50: number;
  q75: number;
  q90: number;
}

const DAY = 86400;

/** 마지막 봉 다음 영업일(주말 제외) n개의 시각 */
function nextBusinessTimes(lastTime: number, gmtoffset: number, n: number): number[] {
  const out: number[] = [];
  let t = lastTime;
  while (out.length < n) {
    t += DAY;
    const dow = new Date((t + gmtoffset) * 1000).getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(t);
  }
  return out;
}

export function sigma20(candles: Candle[]): number | null {
  if (candles.length < 21) return null;
  const c = candles.slice(-21).map((x) => x.close);
  const r = c.slice(1).map((v, i) => v / c[i] - 1);
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
}

export function buildBand(candles: Candle[], gmtoffset: number, q: Record<string, number>, horizon = 5): BandPoint[] | null {
  const s = sigma20(candles);
  if (s == null || !Number.isFinite(s) || s <= 0) return null;
  const last = candles[candles.length - 1];
  const at = (h: number, tau: string) => last.close * (1 + q[tau] * s * Math.sqrt(h));
  const pts: BandPoint[] = [{ time: last.time, q10: last.close, q25: last.close, q50: last.close, q75: last.close, q90: last.close }];
  nextBusinessTimes(last.time, gmtoffset, horizon).forEach((time, i) => {
    const h = i + 1;
    pts.push({ time, q10: at(h, "0.1"), q25: at(h, "0.25"), q50: at(h, "0.5"), q75: at(h, "0.75"), q90: at(h, "0.9") });
  });
  return pts;
}

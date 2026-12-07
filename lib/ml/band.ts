// [ML] 보조 계산: 최근 20거래일 변동성(카드의 "오르면·내리면 보통 몇 %"), 마지막 봉 다음 영업일 시각(차트 가로 띠)
import type { Candle } from "@/lib/types";

export function sigma20(candles: Candle[]): number | null {
  if (candles.length < 21) return null;
  const c = candles.slice(-21).map((x) => x.close);
  const r = c.slice(1).map((v, i) => v / c[i] - 1);
  const m = r.reduce((a, b) => a + b, 0) / r.length;
  return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / (r.length - 1));
}

const DAY = 86400;

/** 마지막 봉 다음 영업일(주말 제외) n개의 시각 (캔들과 같은 규칙: 거래소 시차 미적용 epoch) */
export function nextBusinessTimes(lastTime: number, gmtoffset: number, n: number): number[] {
  const out: number[] = [];
  let t = lastTime;
  while (out.length < n) {
    t += DAY;
    const dow = new Date((t + gmtoffset) * 1000).getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(t);
  }
  return out;
}

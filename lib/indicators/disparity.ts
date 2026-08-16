import type { Series } from "@/lib/types";

/** 이격도 = 종가 / 이동평균 × 100. MA 워밍업(null)을 그대로 상속 */
export function disparity(values: number[], maSeries: Series): Series {
  return values.map((v, i) =>
    maSeries[i] != null && maSeries[i] !== 0 ? (v / maSeries[i]!) * 100 : null
  );
}

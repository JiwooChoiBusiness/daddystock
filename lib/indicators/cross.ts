import type { Series } from "@/lib/types";

/**
 * 두 선이 엇갈린 봉: a가 b를 아래에서 위로 뚫으면 up, 위에서 아래로면 down.
 * 같은 값(차이 0)인 봉은 앞 방향을 이어받아, 붙었다 떨어지는 것은 크로스로 세지 않음
 */
export function crossings(a: Series, b: Series): { index: number; dir: "up" | "down" }[] {
  const out: { index: number; dir: "up" | "down" }[] = [];
  let prev = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x == null || y == null) continue;
    const s = Math.sign(x - y);
    if (s === 0) continue;
    if (prev !== 0 && s !== prev) out.push({ index: i, dir: s > 0 ? "up" : "down" });
    prev = s;
  }
  return out;
}

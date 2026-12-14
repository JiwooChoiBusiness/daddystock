import { describe, expect, it } from "vitest";
import { colorFits, colorOfBar, describePattern, encodePattern, fixBar, matchAll, normalize, parsePattern, rangePenalty, shapeDistance, type PatternBar, type Series } from "./candleMatch";

/** 결정적 난수 (시험이 매번 같게) */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
/** 무작위 일봉 n개 (시가 = 전날 종가 근처) */
function walk(r: () => number, n: number, start = 10_000): Series {
  const o: number[] = [], h: number[] = [], l: number[] = [], A: number[] = [], tv: number[] = [];
  let prev = start;
  for (let i = 0; i < n; i++) {
    const open = prev * (1 + (r() - 0.5) * 0.02);
    const close = open * (1 + (r() - 0.5) * 0.08);
    o.push(open);
    A.push(close);
    h.push(Math.max(open, close) * (1 + r() * 0.02));
    l.push(Math.min(open, close) * (1 - r() * 0.02));
    tv.push(1e9);
    prev = close;
  }
  return { o, h, l, A, tv };
}
/** 시리즈 마지막 k봉을 사진처럼 (0~100, 색 포함) — noise만큼 흔들어서 */
function photo(s: Series, k: number, noise = 0, r = rng(7)): PatternBar[] {
  const t = s.A.length;
  const bars = Array.from({ length: k }, (_, j) => {
    const i = t - k + j;
    return { o: s.o[i], h: s.h[i], l: s.l[i], c: s.A[i] };
  });
  return normalize(bars).map((b, j) => {
    const raw = bars[j];
    const color = colorOfBar(raw);
    const jit = () => (r() - 0.5) * 2 * noise;
    return fixBar({ color, o: b.o + jit(), h: b.h + jit(), l: b.l + jit(), c: b.c + jit() });
  });
}

describe("차트 모양 찾기", () => {
  it("봉 모양 문자열 ↔ 봉 (고가·저가를 몸통 바깥으로 고치고 0~100 정수로)", () => {
    const p: PatternBar[] = [
      { color: "음", o: 62, h: 95, l: 40, c: 45 },
      { color: "양", o: 45, h: 70, l: 44, c: 68 },
    ];
    expect(parsePattern(encodePattern(p))).toEqual(p);
    expect(parsePattern("음:62,95,40,45 양:45,70,44,68")).toEqual(p);
    expect(parsePattern("음:10,5,20,30 양:1,2,3,4")?.[0]).toEqual({ color: "음", o: 10, c: 30, h: 30, l: 10 }); // 고가 < 종가, 저가 > 시가 → 몸통 끝으로
    expect(parsePattern("음:1,2,3,4")).toBeNull(); // 봉 1개는 모양이 아님
    expect(parsePattern("빨:1,2,3,4 양:1,2,3,4")).toBeNull();
    expect(parsePattern(42)).toBeNull();
    expect(fixBar({ color: "양", o: -5, h: 120, l: 3, c: 50.4 })).toEqual({ color: "양", o: 0, h: 100, l: 0, c: 50 });
    expect(describePattern(p)).toBe("음봉 → 양봉");
  });

  it("색 맞춤: 양·음·도지, 실제로 거의 도지면 어느 색과도", () => {
    expect(colorFits("양", { o: 100, h: 112, l: 98, c: 110 })).toBe(true);
    expect(colorFits("음", { o: 100, h: 112, l: 98, c: 110 })).toBe(false);
    expect(colorFits("도", { o: 100, h: 110, l: 90, c: 101 })).toBe(true);
    expect(colorFits("도", { o: 100, h: 110, l: 90, c: 108 })).toBe(false);
    expect(colorFits("음", { o: 100, h: 110, l: 90, c: 100.5 })).toBe(true); // 몸통 2.5% — 사진엔 빨강이어도 데이터는 거의 같음
    expect(colorOfBar({ o: 100, h: 110, l: 90, c: 101 })).toBe("도");
  });

  it("모양 거리: 같으면 0, 시가·종가가 고가·저가보다 무겁게", () => {
    const a = [{ o: 0, h: 100, l: 0, c: 50 }];
    expect(shapeDistance(a, a)).toBe(0);
    const bodyOff = shapeDistance(a, [{ o: 10, h: 100, l: 0, c: 60 }]);
    const wickOff = shapeDistance(a, [{ o: 0, h: 90, l: 10, c: 50 }]);
    expect(bodyOff).toBeGreaterThan(wickOff);
    expect(rangePenalty(null, 10)).toBe(0);
    expect(rangePenalty(10, 10)).toBe(0);
    expect(rangePenalty(5, 20)).toBeCloseTo(0.1); // 4배
  });

  it("자기 자신을 1등으로: 같은 색 순서 중 모양이 가장 닮은 순, 색이 다르면 빼고 (allowMiss면 넣음)", () => {
    const mk = (bars: [number, number, number, number][]): Series => ({ o: bars.map((b) => b[0]), h: bars.map((b) => b[1]), l: bars.map((b) => b[2]), A: bars.map((b) => b[3]), tv: bars.map(() => 1) });
    const series = new Map<string, Series>([
      ["A", mk([[100, 101, 99, 100], [100, 101, 90, 92], [92, 93, 85, 86], [86, 99, 85, 98]])], // 음 음 양 (마지막 3)
      ["B", mk([[100, 101, 99, 100], [100, 100.5, 99, 99.2], [99.2, 99.5, 98.5, 98.8], [98.8, 104, 98.6, 103.5]])], // 음 음 양이지만 모양 다름
      ["C", mk([[100, 101, 99, 100], [100, 101, 90, 92], [92, 99, 91, 98], [98, 99, 85, 86]])], // 음 양 음
      ["D", mk([[100, 101, 99, 100], [100, 101, 90, 92], [92, 92, 92, 92], [92, 99, 91, 98]])], // 가운데가 거래정지 (거래대금 0, 가격 그대로)
      ["E", mk([[100, 101, 99, 100], [100, 101, 90, 92], [92, 93, 85, 86], [86, 99, 85, 98]])], // A와 같은 모양인데 옛 자료라 거래대금이 비어 있음
    ]);
    series.get("D")!.tv = [1, 1, 0, 1];
    series.get("E")!.tv = [0, 0, 0, 0];
    const p = photo(series.get("A")!, 3);
    expect(p.map((b) => b.color).join("")).toBe("음음양");
    const r = matchAll(series, p);
    expect(r.map((x) => x.code)).toEqual(["A", "E", "B"]); // D는 거래정지 날이 껴서 빠짐, E는 거래대금이 비어도 가격이 움직였으니 넣음
    expect(r[0].sim).toBeGreaterThanOrEqual(99); // 사진 값은 정수로 반올림
    expect(r[2].sim).toBeLessThan(90);
    expect(r[0].bars).toHaveLength(3);
    expect(matchAll(series, p, { allowMiss: 2 }).map((x) => x.code)).toEqual(["A", "E", "B", "C"]);
  });

  it("사진을 조금 틀리게 읽어도 (±8) 200종목 중 자기 자신이 거의 1등", () => {
    const r = rng(42);
    const series = new Map<string, Series>();
    for (let i = 0; i < 200; i++) series.set(`S${i}`, walk(r, 30));
    let top1 = 0, top5 = 0;
    for (let i = 0; i < 40; i++) {
      const code = `S${i * 5}`;
      const res = matchAll(series, photo(series.get(code)!, 7, 8, rng(i + 1)), { allowMiss: 1 });
      const rank = res.findIndex((x) => x.code === code);
      if (rank === 0) top1++;
      if (rank >= 0 && rank < 5) top5++;
    }
    expect(top1).toBeGreaterThanOrEqual(34); // 85% 이상
    expect(top5).toBe(40);
  });
});

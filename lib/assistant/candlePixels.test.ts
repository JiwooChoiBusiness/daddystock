import { describe, expect, it } from "vitest";
import { classify, readCandlePixels, tint, type Rgba } from "./candlePixels";

type RGB = [number, number, number];
const RED: RGB = [232, 51, 58], BLUE: RGB = [47, 107, 220], GREEN: RGB = [26, 163, 74], PURPLE: RGB = [155, 77, 202];

/** 노드에서 그리는 작은 그림판 */
function board(w: number, h: number, bg: RGB = [255, 255, 255]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set([...bg, 255], i * 4);
  const px = (x: number, y: number, c: RGB) => {
    x = Math.round(x);
    y = Math.round(y);
    if (x >= 0 && x < w && y >= 0 && y < h) data.set([...c, 255], (y * w + x) * 4);
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, c: RGB) => {
    for (let y = Math.round(y0); y <= Math.round(y1); y++) for (let x = Math.round(x0); x <= Math.round(x1); x++) px(x, y, c);
  };
  const line = (xa: number, ya: number, xb: number, yb: number, c: RGB, thick = 2) => {
    const n = Math.max(Math.abs(xb - xa), Math.abs(yb - ya), 1) * 2;
    for (let k = 0; k <= n; k++) {
      const x = xa + ((xb - xa) * k) / n, y = ya + ((yb - ya) * k) / n;
      for (let t = 0; t < thick; t++) px(x, y + t, c);
    }
  };
  return { img: { width: w, height: h, data } as Rgba, px, rect, line };
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** 나무증권처럼: 봉 30개 + 5·20일선(초록·빨강) + 거래량 칸 + 현재가 상자 + 최고가 글자 조각. 그린 봉의 픽셀 좌표를 정답으로 */
function chart(seed: number, opts: { bg?: RGB; dojiAt?: number; grayAt?: number; faintWicks?: boolean; arrow?: boolean } = {}) {
  const r = rng(seed);
  const W = 420, H = 640, N = 30, L = 10, R = 370, T = 60, B = 400;
  const b = board(W, H, opts.bg);
  const step = (R - L) / N, bw = 7;
  const bars: [number, number, number, number][] = [];
  let prev = 1000;
  for (let i = 0; i < N; i++) {
    const o = prev * (1 + (r() - 0.5) * 0.02);
    let c = o * (1 + (r() - 0.5) * 0.08);
    if (i === opts.dojiAt) c = o * 1.0004;
    bars.push([o, Math.max(o, c) * (1 + r() * 0.02), Math.min(o, c) * (1 - r() * 0.02), c]);
    prev = c;
  }
  const hi = Math.max(...bars.map((x) => x[1])), lo = Math.min(...bars.map((x) => x[2]));
  const y = (v: number) => Math.round(T + ((hi - v) / (hi - lo)) * (B - T));
  const xOf = (i: number) => Math.round(L + step * (i + 0.5));
  const truth = bars.map(([o, h, l, c], i) => {
    const col: RGB = c >= o ? RED : BLUE;
    const x = xOf(i);
    const yt = y(Math.max(o, c)), yb = y(Math.min(o, c));
    if (i !== opts.grayAt) {
      // 꼬리 1px — 실제 나무 화면을 줄이면 바탕과 섞여 옅어짐 (빨강 222,199,201 · 파랑 207,225,229)
      const wickCol: RGB = opts.faintWicks ? (c >= o ? [222, 199, 201] : [207, 225, 229]) : col;
      b.rect(x, y(h), x, y(l), wickCol);
      b.rect(x - (bw - 1) / 2, yt, x + (bw - 1) / 2, Math.max(yt, yb), col); // 몸통 7px
    } else b.rect(x - 3, yt, x + 3, yt, [120, 120, 120]); // 회색 도지 (못 읽는 봉)
    return { up: c >= o, yt, yb, yh: y(h), yl: y(l) };
  });
  // 이평선 (5일 초록, 20일 빨강, 60일 보라 흉내)
  const ma = (k: number) => bars.map((_, i) => (i + 1 >= k ? bars.slice(i - k + 1, i + 1).reduce((s, x) => s + x[3], 0) / k : null));
  for (const [k, col] of [[5, GREEN], [20, RED], [3, PURPLE]] as const) {
    const m = ma(k);
    for (let i = 1; i < N; i++) if (m[i - 1] != null && m[i] != null) b.line(xOf(i - 1), y(m[i - 1]!), xOf(i), y(m[i]!), col, 2);
  }
  // 거래량 칸: 바닥 600에 맞춘 막대
  bars.forEach(([o, , , c], i) => b.rect(xOf(i) - 3, 600 - 10 - Math.round(r() * 100), xOf(i) + 3, 600, c >= o ? RED : BLUE));
  // 현재가 상자(넓은 빨강), 최고가 글자 조각(얇은 획), 위쪽 범례 네모
  b.rect(372, y(bars[N - 1][3]) - 8, 419, y(bars[N - 1][3]) + 8, RED);
  // 최저가 표시의 '←' 화살표: 마지막 봉 다음 자리, 현재가 상자 바로 앞 (도지로 읽혀 한 칸 밀리던 것)
  if (opts.arrow) {
    const ay = y(lo) + 6;
    b.rect(364, ay, 371, ay, BLUE);
    b.line(364, ay, 368, ay - 4, BLUE, 1);
    b.line(364, ay, 368, ay + 4, BLUE, 1);
  }
  for (let k = 0; k < 6; k++) b.rect(60 + k * 8, 40, 61 + k * 8, 50, RED);
  b.rect(14, 20, 24, 30, GREEN);
  b.rect(40, 20, 50, 30, RED);
  return { img: b.img, truth };
}

/** 정답을 0~100으로 (마지막 n봉의 꼬리 끝 기준) */
function expected(truth: ReturnType<typeof chart>["truth"], n: number) {
  const t = truth.slice(-n);
  const top = Math.min(...t.map((x) => x.yh)), bot = Math.max(...t.map((x) => x.yl));
  const v = (yy: number) => Math.round(((bot - yy) / (bot - top)) * 100);
  return t.map((x) => ({ color: x.up ? "양" : "음", o: v(x.up ? x.yb : x.yt), c: v(x.up ? x.yt : x.yb), h: v(x.yh), l: v(x.yl) }));
}

describe("차트 사진 픽셀에서 봉 읽기", () => {
  it("픽셀 색: 나무 빨강·파랑은 봉, 초록·보라·회색·흰 바탕은 아님", () => {
    expect(classify(...RED)).toBe(1);
    expect(classify(...BLUE)).toBe(2);
    expect(classify(...GREEN)).toBe(0);
    expect(classify(...PURPLE)).toBe(0);
    expect(classify(120, 120, 120)).toBe(0);
    expect(classify(255, 255, 255)).toBe(0);
    expect(classify(255, 0, 0)).toBe(1); // 다른 앱의 진한 빨강
    expect(classify(0, 0, 255)).toBe(2);
  });

  for (const seed of [1, 2, 3, 4, 5]) {
    it(`이평선·거래량·현재가 상자·글자가 있어도 마지막 10봉을 정확히 (그림 ${seed})`, () => {
      const { img, truth } = chart(seed);
      const r = readCandlePixels(img, 10);
      expect(r.ok).toBe(true);
      expect(r.confident).toBe(true);
      expect(r.total).toBe(30);
      expect(r.debug?.volume).toBeGreaterThan(20);
      const want = expected(truth, 10);
      // 몸통이 2px 이하인 봉은 도지로 읽어도 맞음
      expect(r.candles.map((x, i) => (x.color === "도" && Math.abs(want[i].o - want[i].c) <= 6 ? want[i].color : x.color)).join("")).toBe(want.map((x) => x.color).join(""));
      r.candles.forEach((got, i) => {
        for (const k of ["o", "h", "l", "c"] as const) expect(Math.abs(got[k] - want[i][k])).toBeLessThanOrEqual(6);
      });
    });
  }

  it("어두운 바탕에서도", () => {
    const { img, truth } = chart(7, { bg: [22, 24, 29] });
    const r = readCandlePixels(img, 7);
    expect(r.confident).toBe(true);
    expect(r.candles.map((x) => x.color).join("")).toBe(expected(truth, 7).map((x) => x.color).join(""));
  });

  it("기록용 차트 부분: 봉(꼬리 포함)과 거래량 칸을 덮고, 위쪽 머리말은 잘라 냄", () => {
    const { img } = chart(3);
    const r = readCandlePixels(img, 10);
    const ys = (r.debug?.xs ?? "").split(" ").flatMap((t) => t.match(/[rb](\d+)-(\d+)$/)?.slice(1).map(Number) ?? []);
    expect(r.area).toBeDefined();
    const a = r.area!;
    expect(a.x0).toBe(0);
    expect(a.x1).toBe(img.width);
    expect(a.y0).toBeLessThanOrEqual(Math.min(...ys));
    expect(a.y0).toBeGreaterThan(20); // 맨 위(종목 이름·계좌 칸 자리)는 빠짐
    expect(a.y1).toBeGreaterThanOrEqual(600); // 거래량 바닥까지
    expect(a.y1).toBeLessThanOrEqual(img.height);
  });

  it("몸통이 거의 없는 봉은 도지로", () => {
    const { img } = chart(8, { dojiAt: 28 });
    const r = readCandlePixels(img, 5);
    expect(r.candles[3].color).toBe("도");
  });

  it("못 읽는 봉(회색)이 끼면 간격이 벌어져 '확실하지 않음' → AI로 다시", () => {
    const { img } = chart(9, { grayAt: 27 });
    const r = readCandlePixels(img, 6);
    expect(r.confident).toBe(false);
    expect(r.reason).toContain("간격");
  });

  it("봉 차트가 아닌 사진", () => {
    const b = board(200, 200);
    b.rect(10, 10, 60, 60, [200, 200, 200]);
    b.line(0, 100, 200, 120, GREEN);
    expect(readCandlePixels(b.img, 5)).toMatchObject({ ok: false, confident: false });
  });

  it("현재가 상자를 잘라도 마지막 회색 도지를 빼고 어제를 오늘로 확정하지 않는다", () => {
    for (const seed of [1, 2, 9, 17]) {
      const { img } = chart(seed, { grayAt: 29, dojiAt: 29 });
      for (let y = 0; y < img.height; y++) img.data.fill(255, (y * img.width + 372) * 4, (y + 1) * img.width * 4);
      expect(readCandlePixels(img, 10).confident).toBe(false);
    }
  });

  it("얇은 봉을 건너뛰어 간격이 두 배로 보이면 거래량 위치를 사용한다", () => {
    const b = board(240, 400);
    [90, 60, 1, 29, 3, 59].forEach((height, i) => {
      const x = 24 + 32 * i, y = 180 - i * 20;
      b.rect(x - 9, y, x + 9, y + height - 1, RED);
      b.rect(x, y - 8, x, y + height + 8, RED);
      b.rect(x - 9, 330 + i * 3, x + 9, 382, RED);
    });
    const result = readCandlePixels(b.img, 5);
    expect(result.debug?.step).toBe(32);
    expect(result.candles).toHaveLength(5);
    expect(readCandlePixels(b.img, 10).confident).toBe(false);
  });

  it("실제 나무 화면처럼: 옅은 꼬리·회색 바탕·마지막 봉 옆 '←' 화살표가 있어도 마지막 10봉을 정확히, 화살표는 오늘 봉이 아님", () => {
    for (const seed of [11, 12, 13]) {
      const { img, truth } = chart(seed, { bg: [237, 237, 237], faintWicks: true, arrow: true });
      const r = readCandlePixels(img, 10);
      expect(r.confident).toBe(true);
      expect(r.total).toBe(30);
      const want = expected(truth, 10);
      expect(r.candles.map((x, i) => (x.color === "도" && Math.abs(want[i].o - want[i].c) <= 6 ? want[i].color : x.color)).join("")).toBe(want.map((x) => x.color).join(""));
      r.candles.forEach((got, i) => {
        for (const k of ["o", "h", "l", "c"] as const) expect(Math.abs(got[k] - want[i][k])).toBeLessThanOrEqual(6);
      });
    }
  });

  it("옅은 색 판정: 바탕과 섞인 꼬리는 그 색, 회색·초록은 아님", () => {
    expect(tint(222, 199, 201)).toBe(1);
    expect(tint(207, 225, 229)).toBe(2);
    expect(tint(237, 237, 237)).toBe(0);
    expect(tint(26, 163, 74)).toBe(0);
  });
});

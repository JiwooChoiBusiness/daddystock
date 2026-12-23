// 2026-12-15 사진 판독 넓히기: 봉 3~60개, 밝은/어두운 화면, 확대 차트(몸통 넓음), 큰 화면(1440px), 거래량 칸 없음, 굵은 이평선 — 나무 화면을 흉내 내 그린 캡처로
import { describe, expect, it } from "vitest";
import { readCandlePixels, readPhoto } from "./candlePixels";
import { nextColor, olderBar, recolorBar, type PatternBar } from "./candleMatch";
import { namuChart, namuExpected, type NamuOpts } from "./testing/namuChart";

/** 정답과 비교 (몸통이 꼬리의 15% 이하인 봉은 도·양·음 어느 쪽이어도 맞음) */
function check(o: NamuOpts) {
  const { img, truth } = namuChart(o);
  const { read, count } = readPhoto(img, null);
  const want = namuExpected(truth, Math.min(10, o.n));
  const fits = read.candles.length === want.length && want.every((w, i) => {
    const g = read.candles[i];
    return w.color === g.color || (Math.abs(w.c - w.o) <= Math.max(2, (w.h - w.l) * 0.15) && (w.color === "도" || g.color === "도"));
  });
  return { read, count, fits, want: want.map((x) => x.color).join(""), got: read.candles.map((x) => x.color).join("") };
}

describe("사진 판독: 봉 수·화면이 달라도", () => {
  it.each([5, 8, 14, 20, 30, 60])("어두운 화면 봉 %i개: 확실하게 맞게 읽음", (n) => {
    const r = check({ seed: 7 + n, n, dark: true });
    expect(r.fits, `${r.got} / 정답 ${r.want}`).toBe(true);
    expect(r.read.confidence).toBe("high");
    expect(r.count).toBe(Math.min(10, n)); // 개수를 안 적으면 10개, 사진 속 봉이 적으면 전부
  });

  it("밝은 화면·거래량 칸 없음·큰 화면(1440px)·작은 화면(720px)·JPEG 잡티", () => {
    for (const o of [{ n: 8 }, { n: 10, volume: false }, { n: 5, width: 1440, dark: true }, { n: 20, width: 720 }, { n: 12, dark: true, noise: 12 }]) {
      const r = check({ seed: 3, ...o });
      expect(r.fits, `${JSON.stringify(o)} ${r.got} / 정답 ${r.want}`).toBe(true);
      expect(r.read.confidence).toBe("high");
    }
  }, 30_000); // 1440px 그림 판독이 무거워 전체 테스트를 같이 돌리면 5초를 넘김 (따로 돌리면 1~2초)

  it("봉 3개: 맞게 읽되 오른쪽 끝을 확인할 단서가 없어 '확인' (자동으로 확실이라 하지 않음)", () => {
    for (const seed of [1, 2, 3]) {
      const r = check({ seed, n: 3, dark: true });
      expect(r.fits).toBe(true);
      expect(r.read.confidence).not.toBe("low");
    }
  });

  it("거래량 칸이 없는데 바닥이 같은 봉 3개를 거래량으로 보지 않음 (그 아래 봉을 지우던 것)", () => {
    const r = check({ seed: 2 * 101 + 10, n: 10, volume: false });
    expect(r.fits, `${r.got} / 정답 ${r.want}`).toBe(true);
  });

  it("굵은 이평선 + 봉 60개처럼 못 읽는 사진은 '확실'이라 하지 않음", () => {
    for (const seed of [1, 2, 3]) {
      const { img, truth } = namuChart({ seed: seed * 101 + 60, n: 60, dark: true, maThick: 6 });
      const r = readCandlePixels(img, 10);
      const ok = r.candles.map((c) => c.color).join("") === namuExpected(truth, 10).map((c) => c.color).join("");
      if (!ok) expect(r.confidence).not.toBe("high");
    }
  });

  it("개수를 적으면 그만큼 (사진 속 봉이 모자라면 '확실'이 아님)", () => {
    const { img } = namuChart({ seed: 5, n: 6 });
    expect(readPhoto(img, 4).count).toBe(4);
    expect(readPhoto(img, 4).read.candles).toHaveLength(4);
    expect(readPhoto(img, 8).read.confidence).not.toBe("high");
  });
});

describe("직접 고치기", () => {
  const up: PatternBar = { color: "양", o: 30, c: 70, h: 90, l: 10 };
  it("양 → 음: 시가·종가 맞바꿈, → 도: 몸통 없앰, 도 → 양: 작은 몸통", () => {
    expect(recolorBar(up, "음")).toEqual({ color: "음", o: 70, c: 30, h: 90, l: 10 });
    const doji = recolorBar(up, "도");
    expect(doji).toEqual({ color: "도", o: 50, c: 50, h: 90, l: 10 });
    const back = recolorBar(doji, "양");
    expect(back.color).toBe("양");
    expect(back.c).toBeGreaterThan(back.o);
    expect(back.o).toBeGreaterThanOrEqual(back.l);
    expect(back.c).toBeLessThanOrEqual(back.h);
    expect(recolorBar(up, "양")).toBe(up);
  });
  it("누를 때마다 양 → 음 → 도 → 양, 왼쪽에 봉 더하기", () => {
    expect([nextColor("양"), nextColor("음"), nextColor("도")]).toEqual(["음", "도", "양"]);
    const b = olderBar(up);
    expect(b.color).toBe("양");
    expect(b.c).toBeGreaterThan(b.o);
    expect(olderBar(undefined).o).toBeGreaterThanOrEqual(0);
  });
});

describe("해외식 차트 (초록 상승·빨강 하락)", () => {
  const palettes = { 초록빨강: { up: [38, 166, 91], down: [226, 60, 60] }, 트레이딩뷰: { up: [8, 153, 129], down: [242, 54, 69] }, 옛청록: { up: [38, 166, 154], down: [239, 83, 80] } } as const;
  it.each(Object.entries(palettes))("%s: 초록을 양봉, 빨강을 음봉으로 읽고 '확인'으로", (_, p) => {
    const palette = { up: [...p.up], down: [...p.down] } as unknown as NamuOpts["palette"];
    for (const o of [{ seed: 4, n: 5, dark: true }, { seed: 9, n: 8 }, { seed: 12, n: 20, dark: true }]) {
      const r = check({ ...o, palette, maCount: 0, gap: 0.03 });
      expect(r.fits, `${JSON.stringify(o)} ${r.got} / 정답 ${r.want}`).toBe(true);
      expect(r.read.confidence).toBe("review");
      expect(r.read.reason).toContain("해외식");
    }
  });
  it("초록 봉 없이 빨강만 계속 내려가는 사진은 '확실'이라 하지 않음", () => {
    const { img } = namuChart({ seed: 1074, n: 8, width: 720, palette: { up: [90, 170, 50], down: [215, 60, 40] }, maCount: 0 }); // 8봉 모두 하락
    const { read } = readPhoto(img, null);
    expect(read.candles).toHaveLength(8);
    expect(read.confidence).toBe("review");
    expect(read.reason).toContain("해외식 차트라면");
  });
  it("국내 차트는 봉이 다 빨강이고 초록 이평선이 굵어도 해외식으로 보지 않음", () => {
    for (const seed of [8, 10, 14]) { // 4봉이 모두 양봉인 그림
      const { img, truth } = namuChart({ seed, n: 4, width: 720, dark: seed !== 14, maThick: 5 });
      expect(truth.every((t) => t.up)).toBe(true);
      expect(readPhoto(img, null).read.reason ?? "", `seed ${seed}`).not.toContain("해외식");
    }
  });
});

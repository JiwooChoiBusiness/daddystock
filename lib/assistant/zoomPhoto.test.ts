// 크게 확대해 잘라 낸 차트 사진에서 도지가 빠지던 것 (2026-12-16 아버지 사진 두 장 — '음음양'이 '음양' 421종목으로 나감)
import { describe, expect, it } from "vitest";
import { readPhoto } from "./candlePixels";
import { zoomChart, zoomDoji, zoomFive } from "./testing/zoomChart";

const colors = (o: Parameters<typeof zoomChart>[0]) => {
  const { read } = readPhoto(zoomChart(o), null);
  return { got: read.candles.map((c) => c.color).join(""), conf: read.confidence, why: read.reason, xs: read.debug?.xs, scale: read.debug?.scale };
};

describe("확대해서 잘라 낸 사진", () => {
  it.each([177, 360, 720, 1080, 1440])("음봉·도지·장대양봉 (폭 %ipx)", (w) => {
    const r = colors(zoomDoji(w));
    expect(r.got, JSON.stringify(r)).toMatch(/^음[도음]양$/);
  });
  it.each([320, 540, 720, 1080, 1440])("음봉·십자 도지·작은 양봉·장대양봉·양봉 (폭 %ipx)", (w) => {
    const r = colors(zoomFive(w));
    expect(r.got, JSON.stringify(r)).toMatch(/^음?음[도음]양양양$/);
  });
});

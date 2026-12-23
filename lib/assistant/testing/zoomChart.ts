// 시험용: 봉 3~6개로 크게 확대해 잘라 낸 차트 사진 흉내 (거래량 칸·가격 눈금 없이, 굵은 이평선만). 2026-12-16 아버지 사진 두 장의 배치를 본뜬 그림
import type { Rgba } from "../candlePixels";
import type { RGB } from "./namuChart";

export interface ZoomBar { up: boolean; h: number; top: number; bot: number; l: number } // 0 = 사진 맨 위, 100 = 맨 아래
export interface ZoomOpts {
  width: number;
  height: number;
  slot: number; // 봉 한 칸 (사진 폭 대비 %)
  first: number; // 첫 봉 가운데 (사진 폭 대비 %)
  bodyRatio?: number;
  bars: ZoomBar[];
  lines?: { c: RGB; thick: number; ys: [number, number][] }[]; // 이평선: [x%, y%] 꺾은선, thick = 사진 폭 대비 %
  up?: RGB;
  down?: RGB;
}

/** 경계를 부드럽게 그림 (실제 폰 화면처럼 1px 섞임) */
export function zoomChart(o: ZoomOpts): Rgba {
  const { width: W, height: H } = o;
  const BG: RGB = [17, 18, 20];
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([...BG, 255], i * 4);
  const mix = (x: number, y: number, c: RGB, a: number) => {
    if (x < 0 || x >= W || y < 0 || y >= H || a <= 0) return;
    const p = (y * W + x) * 4;
    for (let k = 0; k < 3; k++) data[p + k] = data[p + k] * (1 - a) + c[k] * a;
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, c: RGB) => {
    for (let y = Math.floor(y0); y < y1; y++) for (let x = Math.floor(x0); x < x1; x++)
      mix(x, y, c, Math.min(1, x + 1 - x0, x1 - x) * Math.min(1, y + 1 - y0, y1 - y));
  };
  const px = (v: number) => (v / 100) * W, py = (v: number) => (v / 100) * H;
  const bw = px(o.slot) * (o.bodyRatio ?? 0.8), wick = Math.max(2, bw * 0.08);
  o.bars.forEach((b, i) => {
    const x = px(o.first + o.slot * i), c = b.up ? o.up ?? [226, 60, 72] : o.down ?? [74, 126, 240];
    rect(x - wick / 2, py(b.h), x + wick / 2, py(b.l), c);
    rect(x - bw / 2, py(b.top), x + bw / 2, Math.max(py(b.bot), py(b.top) + 3), c);
  });
  for (const { c, thick, ys } of o.lines ?? []) for (let k = 1; k < ys.length; k++) {
    const [xa, ya] = [px(ys[k - 1][0]), py(ys[k - 1][1])], [xb, yb] = [px(ys[k][0]), py(ys[k][1])], t = px(thick);
    const slope = Math.sqrt(1 + ((yb - ya) / (xb - xa)) ** 2) * t;
    for (let x = Math.ceil(xa); x < xb; x++) {
      const y = ya + ((yb - ya) * (x - xa)) / (xb - xa);
      for (let yy = Math.floor(y - slope / 2); yy < y + slope / 2; yy++) mix(x, yy, c, Math.min(1, yy + 1 - (y - slope / 2), y + slope / 2 - yy) * 0.9);
    }
  }
  return { width: W, height: H, data };
}

const G: RGB = [70, 170, 110], P: RGB = [217, 130, 170], O: RGB = [225, 160, 60], WHITE: RGB = [235, 235, 235], DG: RGB = [60, 110, 45];
/** 음봉 · 긴 윗꼬리 도지 · 장대양봉 (12/16 14:47 배치) */
export const zoomDoji = (width: number): ZoomOpts => ({
  width, height: Math.round(width * 1.25), slot: 20.4, first: 6 + 10.2,
  bars: [{ up: false, h: 52, top: 57, bot: 93, l: 99 }, { up: false, h: 69, top: 88, bot: 90, l: 92.5 }, { up: true, h: 5, top: 13, bot: 92.5, l: 92.5 }],
  lines: [{ c: G, thick: 1.4, ys: [[0, 62], [16, 72], [37, 79], [57, 65], [100, 30]] }, { c: P, thick: 1.4, ys: [[0, 31], [16, 37], [37, 43], [100, 47]] }],
});
/** 왼쪽 끝 잘린 음봉 · 음봉 · 십자 도지 · 작은 양봉 · 장대양봉 · 더 위의 양봉 (12/16 09:58 배치, 잘리기 전 위쪽까지) */
export const zoomFive = (width: number): ZoomOpts => ({
  width, height: Math.round(width * 1.4), slot: 14.2, first: -1.5, bodyRatio: 0.87,
  bars: [{ up: false, h: 40, top: 46, bot: 57, l: 60 }, { up: false, h: 55, top: 59.5, bot: 81, l: 92 }, { up: false, h: 79, top: 81, bot: 81.3, l: 96 },
    { up: true, h: 77.5, top: 88, bot: 93.5, l: 93.5 }, { up: true, h: 50, top: 54, bot: 84.5, l: 88 }, { up: true, h: 8, top: 14, bot: 56, l: 61.5 }],
  lines: [{ c: DG, thick: 2, ys: [[0, 50], [26, 65], [40, 72], [54, 72], [70, 56], [100, 30]] }, { c: O, thick: 1, ys: [[10, 45], [18, 52], [41, 79], [55, 87], [69, 78], [78, 53], [100, 5]] },
    { c: WHITE, thick: 1, ys: [[0, 74], [6, 78], [27, 89], [41, 91.5], [55, 88], [69, 89.5], [73, 96], [100, 99]] }],
});

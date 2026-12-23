// 시험용: 나무증권 차트 화면을 흉내 낸 폰 캡처 그리기 (노드, 캔버스 없이). 2026-12-15 사진 판독 넓히기 — 봉 3~60개, 밝은/어두운 화면, 확대 차트
// 실제 앱에 들어가지 않음 (테스트만 씀). 정답(봉 좌표)을 같이 돌려줌
import type { Rgba } from "../candlePixels";

export type RGB = [number, number, number];

export interface NamuOpts {
  seed: number;
  n: number; // 화면에 보이는 봉 수 (3~60)
  width?: number; // 폰 캡처 가로 (720·1080·1440)
  dark?: boolean;
  volume?: boolean; // 거래량 칸 (기본 있음)
  maThick?: number; // 이평선 두께 (기본 가로 360px당 1)
  maCount?: number; // 이평선 수 (기본 4)
  priceLine?: boolean; // 현재가 점선 (기본 있음)
  clipTop?: boolean; // 가격 칸 위로 삐져나간 꼬리가 잘림
  noise?: number; // JPEG 흉내 (픽셀마다 ±noise)
  bodyRatio?: number; // 몸통 폭 / 봉 간격 (기본 0.7)
  palette?: { up: RGB; down: RGB }; // 해외식 차트 색 (초록 상승·빨강 하락)
  gap?: number; // 봉 사이 간격(시가 갭) 크기 — 전날 종가 대비 ±비율 (기본 0.01)
  dojiAt?: number[]; // 정답이 도지인 자리 (0 = 가장 오래된)
}

export interface NamuChart {
  img: Rgba;
  truth: { up: boolean; doji: boolean; yt: number; yb: number; yh: number; yl: number }[]; // 오래된 → 최근
}

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

export function namuChart(o: NamuOpts): NamuChart {
  const r = rng(o.seed);
  const W = o.width ?? 1080;
  const H = Math.round(W * 2.05);
  const u = W / 360; // 화면 단위 (360dp 폰 기준)
  const dark = !!o.dark;
  const BG: RGB = dark ? [19, 21, 26] : [255, 255, 255];
  const GRID: RGB = dark ? [38, 41, 48] : [238, 238, 240];
  const TEXT: RGB = dark ? [170, 174, 182] : [90, 94, 100];
  const RED: RGB = o.palette?.up ?? (dark ? [240, 78, 82] : [232, 51, 58]); // 상승 색
  const BLUE: RGB = o.palette?.down ?? (dark ? [72, 128, 240] : [47, 107, 220]); // 하락 색
  const data = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) data.set([...BG, 255], i * 4);
  const px = (x: number, y: number, c: RGB, clip?: [number, number]) => {
    x = Math.round(x);
    y = Math.round(y);
    if (clip && (y < clip[0] || y > clip[1])) return;
    if (x >= 0 && x < W && y >= 0 && y < H) data.set([...c, 255], (y * W + x) * 4);
  };
  const rect = (x0: number, y0: number, x1: number, y1: number, c: RGB, clip?: [number, number]) => {
    for (let y = Math.round(y0); y <= Math.round(y1); y++) for (let x = Math.round(x0); x <= Math.round(x1); x++) px(x, y, c, clip);
  };
  const line = (xa: number, ya: number, xb: number, yb: number, c: RGB, thick: number, dash = 0, clip?: [number, number]) => {
    const n = Math.max(Math.abs(xb - xa), Math.abs(yb - ya), 1) * 2;
    for (let k = 0; k <= n; k++) {
      const x = xa + ((xb - xa) * k) / n, y = ya + ((yb - ya) * k) / n;
      if (dash && Math.floor(x / dash) % 2) continue;
      for (let t = 0; t < thick; t++) px(x, y + t - Math.floor(thick / 2), c, clip);
    }
  };
  // 글자 흉내: 얇은 획 몇 개
  const text = (x: number, y: number, len: number, c: RGB) => {
    for (let k = 0; k < len; k++) {
      const cx = x + k * 6 * u;
      rect(cx, y, cx + Math.max(1, u * 0.7), y + 8 * u, c);
      rect(cx, y, cx + 4 * u, y + Math.max(1, u * 0.7), c);
    }
  };

  // 화면 칸: 머리(종목 이름·가격) / 가격 칸 / 거래량 칸 / 날짜 / 아래 버튼
  const vol = o.volume ?? true;
  const L = 6 * u, R = W - 58 * u; // 오른쪽은 가격 눈금
  const T = 150 * u, B = vol ? 470 * u : 560 * u;
  const VT = 490 * u, VB = 560 * u;
  // 머리: 종목 이름·현재가 (빨강 큰 글자)·버튼
  text(16 * u, 40 * u, 6, TEXT);
  rect(16 * u, 62 * u, 120 * u, 82 * u, RED); // 큰 현재가 숫자 덩어리
  rect(W - 90 * u, 40 * u, W - 16 * u, 60 * u, dark ? [45, 48, 56] : [240, 241, 244]);
  // 아래 버튼 (매수 빨강·매도 파랑 넓은 덩어리)
  rect(16 * u, H - 70 * u, W / 2 - 6 * u, H - 30 * u, RED);
  rect(W / 2 + 6 * u, H - 70 * u, W - 16 * u, H - 30 * u, BLUE);
  // 눈금선
  for (let k = 0; k <= 4; k++) line(L, T + ((B - T) * k) / 4, W, T + ((B - T) * k) / 4, GRID, 1);

  // 봉
  const N = o.n;
  const bars: [number, number, number, number][] = [];
  let prev = 1000;
  for (let i = 0; i < N + 60; i++) {
    const op = prev * (1 + (r() - 0.5) * 2 * (o.gap ?? 0.01));
    let c = op * (1 + (r() - 0.5) * 0.07);
    if (o.dojiAt?.includes(i - 60)) c = op;
    bars.push([op, Math.max(op, c) * (1 + r() * 0.02), Math.min(op, c) * (1 - r() * 0.02), c]);
    prev = c;
  }
  const vis = bars.slice(60);
  const hi = Math.max(...vis.map((x) => x[1])), lo = Math.min(...vis.map((x) => x[2]));
  // 위가 잘리면: 가격 칸을 위쪽 12%만큼 넘치게 (그 부분은 안 그림)
  const top = o.clipTop ? T - (B - T) * 0.12 : T;
  const y = (v: number) => top + ((hi - v) / (hi - lo)) * (B - top);
  const step = (R - L) / N;
  const bw = Math.max(3, Math.round(step * (o.bodyRatio ?? 0.7)));
  const wick = Math.max(1, Math.round(u * 0.7));
  const xOf = (i: number) => L + step * (i + 0.5);
  const clip: [number, number] = [Math.round(T), Math.round(B)];
  const truth = vis.map(([op, h, l, c], i) => {
    const up = c >= op;
    const col = up ? RED : BLUE;
    const x = xOf(i);
    const yt = Math.round(y(Math.max(op, c))), yb = Math.round(y(Math.min(op, c)));
    rect(x - (wick - 1) / 2, y(h), x + (wick - 1) / 2, y(l), col, clip);
    rect(x - (bw - 1) / 2, yt, x + (bw - 1) / 2, Math.max(yt + Math.max(1, Math.round(u * 0.6)) - 1, yb), col, clip);
    return { up, doji: c === op, yt, yb, yh: Math.max(Math.round(y(h)), clip[0]), yl: Math.min(Math.round(y(l)), clip[1]) };
  });
  // 이평선 (5·20·60·120일 — 주황·초록·빨강·보라), 봉을 가로지름
  const thick = o.maThick ?? Math.max(1, Math.round(u));
  const MA: [number, RGB][] = [[5, [255, 152, 0]], [20, [76, 175, 80]], [60, [229, 57, 53]], [120, [156, 39, 176]]];
  for (const [k, col] of MA.slice(0, o.maCount ?? 4)) {
    const at = (i: number) => {
      const j = i + 60;
      const xs = bars.slice(Math.max(0, j - k + 1), j + 1);
      return xs.reduce((s, x) => s + x[3], 0) / xs.length;
    };
    for (let i = 1; i < N; i++) line(xOf(i - 1), y(at(i - 1)), xOf(i), y(at(i)), col, thick, 0, clip);
  }
  // 현재가 점선 + 오른쪽 현재가 상자 + 가격 눈금 글자
  const last = vis[N - 1];
  const lastCol = last[3] >= last[0] ? RED : BLUE;
  if (o.priceLine ?? true) line(L, y(last[3]), R, y(last[3]), lastCol, Math.max(1, Math.round(u * 0.8)), 4 * u, clip);
  rect(R + 2 * u, y(last[3]) - 9 * u, W - 2 * u, y(last[3]) + 9 * u, lastCol);
  for (let k = 0; k <= 4; k++) text(R + 6 * u, T + ((B - T) * k) / 4 - 4 * u, 4, TEXT);
  // 거래량 칸
  if (vol) {
    for (let i = 0; i < N; i++) {
      const [op, , , c] = vis[i];
      rect(xOf(i) - (bw - 1) / 2, VB - 6 * u - r() * (VB - VT - 10 * u), xOf(i) + (bw - 1) / 2, VB, c >= op ? RED : BLUE);
    }
  }
  // 날짜 글자
  for (let k = 0; k < 4; k++) text(L + k * (R - L) / 4, (vol ? VB : B) + 8 * u, 5, TEXT);
  // JPEG 흉내
  if (o.noise) for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) data[i + c] = data[i + c] + Math.round((r() - 0.5) * 2 * o.noise);
  return { img: { width: W, height: H, data }, truth };
}

/** 정답 마지막 n봉을 0~100으로 (그 봉들의 꼬리 끝 기준), 색은 양·음·도 */
export function namuExpected(truth: NamuChart["truth"], n: number) {
  const t = truth.slice(-n);
  const top = Math.min(...t.map((x) => x.yh)), bot = Math.max(...t.map((x) => x.yl));
  const v = (yy: number) => Math.round(((bot - yy) / (bot - top || 1)) * 100);
  return t.map((x) => ({ color: x.doji ? "도" : x.up ? "양" : "음", o: v(x.up ? x.yb : x.yt), c: v(x.up ? x.yt : x.yb), h: v(x.yh), l: v(x.yl) }));
}

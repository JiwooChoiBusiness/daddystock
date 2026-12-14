// 차트 캡처의 픽셀에서 봉 읽기 (AI 없이, 폰에서 바로) — 2026-12-14 차트 모양 찾기 2차.
// 1차(Gemini 사진 읽기)는 봉 색이 30~70%만 맞음 → 나무증권처럼 '꽉 찬 빨강·파랑 몸통' 차트는 픽셀로 직접 잼.
// 1) 빨강·파랑 픽셀만  2) 가로 줄에서 가장 흔한 길이 = 몸통 폭  3) 몸통 폭의 0.4배 네모로 '열기'(깎았다 되살리기) → 가는 이평선·꼬리·글자 획이 사라지고
//    몸통·거래량 막대만 남음 (선이 몸통에 붙어 한 덩어리가 되던 것 — 첫 시험에서 봉이 빠짐)  4) 몸통 폭인 덩어리만, 바닥이 한 줄에 맞춰진 것(거래량) 빼기
// 5) 같은 자리 덩어리 합치기  6) 간격으로 봉 자리를 정하고, 비어 있는 자리에서 얇은 몸통(도지)을 찾아 채움
// 7) 몸통 가운데에서 위·아래로 같은 색 꼬리를 따라가 고가·저가.  순수 함수 (브라우저 canvas ImageData 그대로, 시험은 노드에서 그린 배열로)
import type { Color, PatternBar } from "./candleMatch";

export interface Rgba {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array; // RGBA
}

const NONE = 0, RED = 1, BLUE = 2;

/** 픽셀 색 → 빨강(양봉)·파랑(음봉)·그 밖 */
export function classify(r: number, g: number, b: number): number {
  if (r >= 150 && r - g >= 60 && r - b >= 50) return RED;
  if (b >= 140 && b - r >= 60 && b - g >= 15) return BLUE;
  return NONE;
}

interface Box {
  cls: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  area: number;
  thin?: boolean; // 빈 자리에서 찾은 얇은 몸통
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

export interface PixelRead {
  ok: boolean;
  candles: PatternBar[]; // 오래된 → 최근, 0~100 (그 봉들의 최저 0 ~ 최고 100)
  total: number; // 찾은 봉 전체 수
  confident: boolean; // 간격이 고르고 충분히 찾았나 (아니면 AI로 다시)
  reason?: string;
  debug?: { bodyW: number; k: number; step: number; boxes: number; volume: number; thin: number };
}

/** 가로 줄에서 같은 색이 이어진 길이들 중 가장 흔한 것 (3px 이상) = 몸통 폭 */
function bodyWidth(cls: Uint8Array, w: number, h: number): number {
  const hist = new Map<number, number>();
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      const c = cls[y * w + x];
      let e = x;
      while (e + 1 < w && cls[y * w + e + 1] === c) e++;
      const len = e - x + 1;
      if (c && len >= 3 && len <= w / 6) hist.set(len, (hist.get(len) ?? 0) + 1);
      x = e + 1;
    }
  }
  let best = 0, bw = 0;
  for (const [len, c] of hist) {
    const near = c + 0.5 * ((hist.get(len - 1) ?? 0) + (hist.get(len + 1) ?? 0));
    if (near > best) [best, bw] = [near, len];
  }
  return bw;
}

/** k×k 네모로 열기 (같은 색끼리): k×k가 통째로 같은 색인 자리만 남기고 그 네모를 되살림 */
function open(cls: Uint8Array, w: number, h: number, k: number): Uint8Array {
  // 가로로 오른쪽 k칸이 같은 색인가 → 세로로 아래 k줄이 모두 그런가 (왼쪽 위 기준)
  const hr = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    let run = 0;
    for (let x = w - 1; x >= 0; x--) {
      const c = cls[y * w + x];
      run = c && x + 1 < w && cls[y * w + x + 1] === c ? run + 1 : c ? 1 : 0;
      hr[y * w + x] = run >= k ? 1 : 0;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x <= w - k; x++) {
    let run = 0;
    for (let y = h - 1; y >= 0; y--) {
      const i = y * w + x;
      run = hr[i] && y + 1 < h && hr[i + w] && cls[i + w] === cls[i] ? run + 1 : hr[i] ? 1 : 0;
      if (run >= k) for (let dy = 0; dy < k; dy++) for (let dx = 0; dx < k; dx++) out[(y + dy) * w + x + dx] = cls[i];
    }
  }
  return out;
}

/** 열고 남은 것에서 이어진 덩어리 */
function components(mask: Uint8Array, w: number, h: number): Box[] {
  const seen = new Uint8Array(w * h);
  const out: Box[] = [];
  const stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || seen[i]) continue;
    const c = mask[i];
    const box: Box = { cls: c, x0: w, x1: -1, y0: h, y1: -1, area: 0 };
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w, y = (p - x) / w;
      box.area++;
      if (x < box.x0) box.x0 = x;
      if (x > box.x1) box.x1 = x;
      if (y < box.y0) box.y0 = y;
      if (y > box.y1) box.y1 = y;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q < 0 || seen[q] || mask[q] !== c) continue;
        seen[q] = 1;
        stack.push(q);
      }
    }
    out.push(box);
  }
  return out;
}

/** 바탕색: 듬성듬성 뽑은 픽셀 중 가장 흔한 색 (16단계로 묶어서) */
function background(img: Rgba): [number, number, number] {
  const { width: w, height: h, data } = img;
  const cnt = new Map<number, number>();
  const stepX = Math.max(1, Math.floor(w / 60)), stepY = Math.max(1, Math.floor(h / 60));
  for (let y = 0; y < h; y += stepY)
    for (let x = 0; x < w; x += stepX) {
      const p = (y * w + x) * 4;
      const key = ((data[p] >> 4) << 8) | ((data[p + 1] >> 4) << 4) | (data[p + 2] >> 4);
      cnt.set(key, (cnt.get(key) ?? 0) + 1);
    }
  let best = 0, key = 0xfff;
  for (const [k, c] of cnt) if (c > best) [best, key] = [c, k];
  return [((key >> 8) & 15) * 16 + 8, ((key >> 4) & 15) * 16 + 8, (key & 15) * 16 + 8];
}

/** 사진에서 오른쪽 끝 봉 n개 읽기 */
export function readCandlePixels(img: Rgba, n: number): PixelRead {
  const { width: w, height: h, data } = img;
  const cls = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < w * h; i++, p += 4) cls[i] = classify(data[p], data[p + 1], data[p + 2]);
  const fail = (reason: string): PixelRead => ({ ok: false, candles: [], total: 0, confident: false, reason });
  const bodyW = bodyWidth(cls, w, h);
  if (bodyW < 3) return fail("빨강·파랑 봉을 찾지 못했어요");
  const k = Math.max(2, Math.min(bodyW - 1, Math.round(bodyW * 0.4)));
  const widthOf = (b: Box) => b.x1 - b.x0 + 1;
  const tol = Math.max(1.5, bodyW * 0.3);
  let boxes = components(open(cls, w, h, k), w, h).filter((b) => Math.abs(widthOf(b) - bodyW) <= tol);
  if (boxes.length < 3) return fail("빨강·파랑 봉을 찾지 못했어요");
  // 거래량 막대: 바닥(y1)이 같은 줄에 여럿 — 아래쪽에서 가장 많이 겹치는 바닥 줄
  const bottoms = new Map<number, number>();
  for (const b of boxes) if (b.y1 > h * 0.4) bottoms.set(b.y1, (bottoms.get(b.y1) ?? 0) + 1);
  let baseY = -1, baseN = 0;
  for (const [y, c] of bottoms) {
    const near = c + (bottoms.get(y - 1) ?? 0) + (bottoms.get(y + 1) ?? 0);
    if (near > baseN) [baseN, baseY] = [near, y];
  }
  let volume = 0;
  let floor = h; // 가격 칸 아래 끝 (거래량 칸 위)
  if (baseN >= Math.max(4, boxes.length * 0.2)) {
    floor = Math.min(...boxes.filter((b) => Math.abs(b.y1 - baseY) <= 1).map((b) => b.y0));
    const before = boxes.length;
    boxes = boxes.filter((b) => Math.abs(b.y1 - baseY) > 1 && b.y1 < floor);
    volume = before - boxes.length;
  }
  if (boxes.length < 2) return fail("가격 칸의 봉을 찾지 못했어요");
  // 같은 자리(가운데가 몸통 폭 절반 안) 덩어리 합치기 — 다른 색 이평선이 몸통을 가른 것
  const cx = (b: Box) => (b.x0 + b.x1) / 2;
  boxes.sort((a, b) => cx(a) - cx(b) || a.y0 - b.y0);
  const merged: Box[] = [];
  for (const b of boxes) {
    const last = merged[merged.length - 1];
    if (last && Math.abs(cx(last) - cx(b)) <= bodyW / 2) {
      if (last.cls === b.cls) {
        last.x0 = Math.min(last.x0, b.x0);
        last.x1 = Math.max(last.x1, b.x1);
        last.y0 = Math.min(last.y0, b.y0);
        last.y1 = Math.max(last.y1, b.y1);
        last.area += b.area;
      } else if (b.area > last.area) merged[merged.length - 1] = { ...b };
      continue;
    }
    merged.push({ ...b });
  }
  const step = median(merged.slice(1).map((b, i) => cx(b) - cx(merged[i])));
  const ceil = Math.min(...merged.map((b) => b.y0));
  // 꼬리 따라가기 도구: 몸통 가운데 열(±1)에서 같은 색이 이어지는 끝. 다른 색 선이 덮어 끊긴 곳(바탕색이 아닌 곳, 몸통 폭 2배·최소 8px까지)은 건너뜀
  const bg = background(img);
  const at = (x: number, y: number) => (x >= 0 && x < w && y >= 0 && y < h ? cls[y * w + x] : NONE);
  const same = (x: number, y: number, c: number) => at(x, y) === c || at(x - 1, y) === c || at(x + 1, y) === c;
  const covered = (x: number, y: number) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return false;
    const p = (y * w + x) * 4;
    return Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]) > 60;
  };
  const gapMax = Math.max(8, bodyW * 2);
  const extend = (x: number, y: number, dir: 1 | -1, c: number, limit: number) => {
    for (;;) {
      if (y + dir < 0 || y + dir > limit) return y;
      if (same(x, y + dir, c)) {
        y += dir;
        continue;
      }
      let g = 1;
      while (g <= gapMax && y + dir * g >= 0 && y + dir * g <= limit && !same(x, y + dir * g, c) && covered(x, y + dir * g)) g++;
      if (g <= gapMax && y + dir * g >= 0 && y + dir * g <= limit && same(x, y + dir * g, c)) y += dir * g;
      else return y;
    }
  };
  // 얇은 몸통(도지·작은 봉·선에 거의 가려진 봉) 찾기: 그 자리 몸통 폭 안에서 그 색이 30% 넘고 나머지는 다른 선에 덮인 가로 줄,
  // 바로 바깥은 그 색이 아님(같은 색 선 조각이 아니게), 위나 아래로 꼬리가 2px 넘게 있어야
  const half = Math.floor(bodyW / 2);
  const rowFits = (xi: number, y: number, c: number) => {
    let hit = 0, cov = 0;
    for (let dx = -half; dx <= half; dx++) {
      if (at(xi + dx, y) === c) hit++;
      else if (covered(xi + dx, y)) cov++;
    }
    return hit >= Math.max(2, bodyW * 0.3) && hit + cov >= bodyW * 0.85 && at(xi - half - 2, y) !== c && at(xi + half + 2, y) !== c;
  };
  const thinAt = (x: number): Box | null => {
    const xi = Math.round(x);
    if (xi - half < 1 || xi + half >= w - 1) return null;
    const top = Math.max(0, Math.round(ceil - Math.max(40, (Math.min(floor, h) - ceil) * 0.25))), bot = Math.min(floor - 1, h - 1);
    let best: Box | null = null;
    for (const c of [RED, BLUE]) {
      for (let y = top; y <= bot; y++) {
        if (!rowFits(xi, y, c)) continue;
        let y1 = y;
        while (y1 + 1 <= bot && rowFits(xi, y1 + 1, c)) y1++;
        const tail = Math.max(y - extend(xi, y, -1, c, bot), extend(xi, y1, 1, c, bot) - y1);
        if (tail >= 2 && (!best || y1 - y > best.y1 - best.y0)) best = { cls: c, x0: xi - half, x1: xi + half, y0: y, y1, area: bodyW * (y1 - y + 1), thin: true };
        y = y1;
      }
    }
    return best;
  };
  // 간격으로 봉 자리 정하기: 이웃이 1.6칸 넘게 떨어지면 사이 자리에서 얇은 몸통을 찾음. 오른쪽 끝 다음 자리(오늘이 도지일 수 있음)도 봄
  const filled: Box[] = [];
  let thin = 0;
  for (let i = 0; i < merged.length; i++) {
    const b = merged[i];
    const prev = filled[filled.length - 1];
    if (prev && cx(b) - cx(prev) < step * 0.6) {
      if (b.area > prev.area) filled[filled.length - 1] = b; // 너무 가까움 — 큰 쪽
      continue;
    }
    if (prev && step > 0) {
      const gaps = Math.round((cx(b) - cx(prev)) / step) - 1;
      for (let j = 1; j <= gaps && j <= 5; j++) {
        const t = thinAt(cx(prev) + step * j);
        if (t) {
          filled.push(t);
          thin++;
        }
      }
    }
    filled.push(b);
  }
  for (let j = 1; j <= 2 && step > 0; j++) {
    const t = thinAt(cx(filled[filled.length - 1]) + step);
    if (!t) break;
    filled.push(t);
    thin++;
  }
  const total = filled.length;
  const take = filled.slice(-n);
  const tg = take.slice(1).map((b, i) => cx(b) - cx(take[i]));
  const even = tg.every((g) => g > step * 0.6 && g < step * 1.5);
  // 꼬리 열: 몸통 안 열 중 꼬리가 가장 긴 열 (몸통 한쪽이 선에 가려 가운데가 밀려도 꼬리를 놓치지 않게)
  const bars = take.map((b) => {
    let best = { hi: b.y0, lo: b.y1, len: -1, off: Infinity };
    const mid = cx(b);
    for (let x = Math.max(0, Math.round(mid - half - 1)); x <= Math.min(w - 1, Math.round(mid + half + 1)); x++) {
      const hi = extend(x, b.y0, -1, b.cls, floor - 1), lo = extend(x, b.y1, 1, b.cls, floor - 1);
      const len = b.y0 - hi + (lo - b.y1), off = Math.abs(x - mid);
      if (len > best.len || (len === best.len && off < best.off)) best = { hi, lo, len, off };
    }
    return { b, hi: best.hi, lo: best.lo };
  });
  const top = Math.min(...bars.map((x) => x.hi)), bot = Math.max(...bars.map((x) => x.lo));
  const span = bot - top || 1;
  const v = (y: number) => ((bot - y) / span) * 100;
  const candles: PatternBar[] = bars.map(({ b, hi, lo }) => {
    const body = b.y1 - b.y0 + 1;
    const color: Color = body <= Math.max(2, (lo - hi + 1) * 0.08) ? "도" : b.cls === RED ? "양" : "음";
    const up = b.cls === RED;
    const r = (x: number) => Math.round(x);
    return { color, o: r(v(up ? b.y1 : b.y0)), c: r(v(up ? b.y0 : b.y1)), h: r(v(hi)), l: r(v(lo)) };
  });
  const confident = take.length >= 2 && take.length === Math.min(n, total) && even && total >= 3;
  return {
    ok: candles.length >= 2,
    candles,
    total,
    confident,
    ...(confident ? {} : { reason: even ? "봉을 충분히 찾지 못했어요" : "봉 간격이 고르지 않아요 (빠진 봉이 있을 수 있어요)" }),
    debug: { bodyW, k, step: Math.round(step * 10) / 10, boxes: merged.length, volume, thin },
  };
}

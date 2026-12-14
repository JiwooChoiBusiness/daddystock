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

/** 꼬리용 약한 색: 1px 꼬리는 줄인 사진에서 바탕과 섞여 옅어짐 (실제 나무 화면: 빨강 꼬리 222,199,201 · 파랑 꼬리 207,225,229) — 몸통은 위 classify로만 */
export function tint(r: number, g: number, b: number): number {
  const strong = classify(r, g, b);
  if (strong) return strong;
  if (r >= 120 && r - g >= 14 && r - b >= 10) return RED;
  if (b >= 120 && b - r >= 14 && b - g >= -5) return BLUE;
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
  confidence: "high" | "review" | "low"; // 자동 검색 / 사용자 확인 / 재판독
  reason?: string;
  debug?: { bodyW: number; k: number; step: number; boxes: number; volume: number; thin: number; xs?: string };
  area?: { x0: number; y0: number; x1: number; y1: number }; // 차트 부분 (사진 픽셀 좌표) — 관리자 기록에 이 부분만 작게 잘라 남김 (계좌·잔고 칸은 빠짐)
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

/** 조정값 (점검으로 고른 기본값 — 바꿔 가며 비교할 때만 넘김) */
export interface Tune {
  kSmall: number; // 몸통 8px 미만일 때 열기 크기 = 몸통 폭 × 이 값
  kWide: number; // 몸통 8px 이상일 때
  wickTint: boolean; // 꼬리를 옅은 색까지 따라감 (줄인 사진의 1px 꼬리)
  coveredMin: number; // 바탕과 이만큼 다르면 '선에 덮임'
  thinNear: boolean; // 빈 자리 후보가 여럿이면 이웃 봉 높이에 가까운 것
}
// 2026-12-14 점검(합성 180장 + 실제 나무 화면): kWide 0.5는 '확실한데 틀림'이 1 → 7로 늘어 0.4로. 나머지는 바꿔도 합성 결과가 같고 실제 화면 꼬리·도지에 도움
export const DEFAULT_TUNE: Tune = { kSmall: 0.4, kWide: 0.4, wickTint: true, coveredMin: 90, thinNear: true };

/** 사진에서 오른쪽 끝 봉 n개 읽기 */
export function readCandlePixels(img: Rgba, n: number, tuneIn: Partial<Tune> = {}): PixelRead {
  const tune = { ...DEFAULT_TUNE, ...tuneIn };
  const { width: w, height: h, data } = img;
  const cls = new Uint8Array(w * h);
  const wk = new Uint8Array(w * h); // 꼬리 따라가기용 (옅은 색까지)
  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    cls[i] = classify(data[p], data[p + 1], data[p + 2]);
    wk[i] = cls[i] || (tune.wickTint ? tint(data[p], data[p + 1], data[p + 2]) : NONE);
  }
  const fail = (reason: string): PixelRead => ({ ok: false, candles: [], total: 0, confident: false, confidence: "low", reason });
  const bodyW = bodyWidth(cls, w, h);
  if (bodyW < 3) return fail("빨강·파랑 봉을 찾지 못했어요");
  // 열기 크기: 몸통 폭의 0.4배(3 이상) — 가는 이평선·꼬리·글자 획이 사라지는 크기. 이보다 낮은 몸통은 아래 '얇은 몸통 찾기'가 채움
  const k = Math.max(3, Math.min(bodyW - 1, Math.round(bodyW * (bodyW >= 8 ? tune.kWide : tune.kSmall))));
  const widthOf = (b: Box) => b.x1 - b.x0 + 1;
  const tol = Math.max(1.5, bodyW * 0.3);
  const allBoxes = components(open(cls, w, h, k), w, h);
  // 몸통보다 훨씬 넓은 덩어리(현재가 상자·머리의 버튼 등) — 그 안에 든 몸통 폭 조각(흰 글자 사이 틈)은 봉이 아님
  const blockers = allBoxes.filter((b) => widthOf(b) > bodyW * 2.5);
  const inBlocker = (b: { x0: number; x1: number; y0: number; y1: number }) =>
    blockers.some((q) => b.x0 >= q.x0 - 1 && b.x1 <= q.x1 + 1 && b.y0 >= q.y0 - 1 && b.y1 <= q.y1 + 1);
  let boxes = allBoxes.filter((b) => Math.abs(widthOf(b) - bodyW) <= tol && !inBlocker(b));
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
  let volumeXs: number[] = [];
  let floor = h; // 가격 칸 아래 끝 (거래량 칸 위)
  if (baseN >= Math.max(4, boxes.length * 0.2)) {
    const bars = boxes.filter((b) => Math.abs(b.y1 - baseY) <= 1);
    volumeXs = bars.map((b) => (b.x0 + b.x1) / 2).sort((a, b) => a - b);
    floor = Math.min(...bars.map((b) => b.y0));
    const before = boxes.length;
    boxes = boxes.filter((b) => Math.abs(b.y1 - baseY) > 1 && b.y1 < floor);
    volume = before - boxes.length;
  }
  if (boxes.length < 2) return fail("가격 칸의 봉을 찾지 못했어요");
  // 같은 자리 덩어리 합치기 — 같은 색이고 위아래로 붙어 있을 때만 (다른 색 이평선이 몸통을 가른 것). 위아래로 멀면 다른 것(머리의 현재가 글자 등)
  const cx = (b: Box) => (b.x0 + b.x1) / 2;
  boxes.sort((a, b) => cx(a) - cx(b) || a.y0 - b.y0);
  const merged: Box[] = [];
  for (const b of boxes) {
    const m = merged.find((x) => x.cls === b.cls && Math.abs(cx(x) - cx(b)) <= bodyW / 2 && Math.max(x.y0, b.y0) - Math.min(x.y1, b.y1) <= Math.max(6, bodyW));
    if (!m) {
      merged.push({ ...b });
      continue;
    }
    m.x0 = Math.min(m.x0, b.x0);
    m.x1 = Math.max(m.x1, b.x1);
    m.y0 = Math.min(m.y0, b.y0);
    m.y1 = Math.max(m.y1, b.y1);
    m.area += b.area;
  }
  // 봉 간격: 서로 다른 자리끼리 가운데 x 간격의 중앙값
  const xsAll = [...new Set(merged.map((b) => Math.round(cx(b))))].sort((a, b) => a - b);
  const gaps = (xs: number[]) => xs.slice(1).map((x, i) => x - xs[i]).filter((g) => g >= bodyW * 0.8);
  const priceStep = median(gaps(xsAll));
  // 도지 등 얇은 봉이 번갈아 빠지면 가격 칸에서 두 칸을 한 칸으로 오인한다.
  // 거래량 막대 간격이 고르고 가격 칸과 실제로 정렬될 때만 보조 눈금으로 쓴다.
  const volumeGaps = gaps(volumeXs);
  const volumeStep = median(volumeGaps);
  const onGrid = (x: number) => volumeXs.some((v) => Math.abs(x - v) <= Math.max(1, volumeStep * 0.2));
  const aligned = volumeGaps.length >= 3 &&
    volumeGaps.filter((d) => Math.abs(d - volumeStep) <= Math.max(1, volumeStep * 0.15)).length >= volumeGaps.length * 0.7 &&
    xsAll.filter(onGrid).length >= Math.max(2, xsAll.length * 0.6);
  const step = aligned && Math.abs(priceStep - 2 * volumeStep) <= volumeStep * 0.3 ? volumeStep : priceStep;
  if (!(step > 0)) return fail("봉 간격을 찾지 못했어요");
  // 꼬리 따라가기 도구: 몸통 가운데 열(±1)에서 같은 색이 이어지는 끝. 다른 색 선이 덮어 끊긴 곳(바탕색이 아닌 곳, 몸통 폭 2배·최소 8px까지)은 건너뜀
  const bg = background(img);
  const at = (x: number, y: number) => (x >= 0 && x < w && y >= 0 && y < h ? cls[y * w + x] : NONE);
  const atW = (x: number, y: number) => (x >= 0 && x < w && y >= 0 && y < h ? wk[y * w + x] : NONE);
  const same = (x: number, y: number, c: number) => atW(x, y) === c || atW(x - 1, y) === c || atW(x + 1, y) === c;
  const covered = (x: number, y: number) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return false;
    const p = (y * w + x) * 4;
    return Math.abs(data[p] - bg[0]) + Math.abs(data[p + 1] - bg[1]) + Math.abs(data[p + 2] - bg[2]) > tune.coveredMin; // 어두운 바탕의 눈금선(바탕과 63 차이)은 덮은 선이 아니게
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
  // 봉 사슬: 오른쪽 끝 후보에서 시작해 한 칸씩 왼쪽으로, 앞 봉과 위아래로 가장 가까운 덩어리 (가격은 이어지니까 — 머리 글자·눈금 글자가 끼지 않게).
  // 그 자리에 없으면 빈 자리(null)로 두고 3칸 넘게 비면 멈춤
  const maxJump = h * 0.25;
  const vdist = (a: Box, b: Box) => Math.max(0, Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
  const chainFrom = (start: Box): (Box | null)[] => {
    const out: (Box | null)[] = [start];
    let cur = start, x = cx(start), misses = 0;
    for (;;) {
      const want = x - step;
      if (want < 0) break;
      // 그 자리 후보 중 앞 봉과 위아래로 가장 가까운 것, 같으면 큰 것(진짜 몸통)
      const near = merged.filter((b) => Math.abs(cx(b) - want) <= step * 0.4 && vdist(b, cur) <= maxJump).sort((a, b) => vdist(a, cur) - vdist(b, cur) || b.area - a.area);
      if (near.length) {
        out.push(near[0]);
        cur = near[0];
        x = cx(near[0]);
        misses = 0;
      } else {
        if (++misses > 3) break;
        out.push(null);
        x = want;
      }
    }
    while (out.length && out[out.length - 1] === null) out.pop();
    return out.reverse(); // 오래된 → 최근
  };
  const starts = [...merged].sort((a, b) => cx(b) - cx(a)).slice(0, 6);
  let chain: (Box | null)[] = [];
  for (const st of starts) {
    const c = chainFrom(st);
    if (c.filter(Boolean).length > chain.filter(Boolean).length) chain = c;
  }
  // 얇은 몸통(도지·작은 봉·선에 거의 가려진 봉) 찾기: 그 자리 몸통 폭 안에서 그 색이 30% 넘고 나머지는 다른 선에 덮인 가로 줄,
  // 몸통 바로 바깥 틈(몸통 끝 +2px ~ 이웃 봉 직전)은 그 색이 아님(같은 색 선 조각·현재가 상자 같은 큰 덩어리가 아니게), 위나 아래로 꼬리가 2px 넘게 있어야.
  // 틈을 넘어서까지 보면 이웃 봉 몸통·바로 옆 현재가 상자에 걸려 진짜 도지를 버림 (점검: 035420·034020)
  const half = Math.floor(bodyW / 2);
  const flankTo = Math.max(half + 2, Math.min(half + 4, Math.floor(step - half - 2)));
  const rowFits = (xi: number, y: number, c: number) => {
    let hit = 0, cov = 0, flank = 0;
    for (let dx = -half; dx <= half; dx++) {
      if (at(xi + dx, y) === c) hit++;
      else if (covered(xi + dx, y)) cov++;
    }
    for (let d = half + 2; d <= flankTo; d++) flank += (at(xi - d, y) === c ? 1 : 0) + (at(xi + d, y) === c ? 1 : 0);
    return hit >= Math.max(2, bodyW * 0.3) && hit + cov >= bodyW * 0.85 && flank <= 1;
  };
  /** ref: 이웃 봉 높이 — 후보가 여럿이면 그 높이에 가까운 것 (가격 칸의 최저가 표시 글자보다 진짜 봉) */
  const thinAt = (x: number, yTop: number, yBot: number, ref?: { y0: number; y1: number }): Box | null => {
    const xi = Math.round(x);
    if (xi - half < 1 || xi + half >= w - 1) return null;
    const top = Math.max(0, Math.round(yTop)), bot = Math.min(floor - 1, h - 1, Math.round(yBot));
    let best: Box | null = null;
    for (const c of [RED, BLUE]) {
      for (let y = top; y <= bot; y++) {
        if (!rowFits(xi, y, c)) continue;
        let y1 = y;
        while (y1 + 1 <= bot && rowFits(xi, y1 + 1, c)) y1++;
        const tail = Math.max(y - extend(xi, y, -1, c, bot), extend(xi, y1, 1, c, bot) - y1);
        const cand = { cls: c, x0: xi - half, x1: xi + half, y0: y, y1, area: bodyW * (y1 - y + 1), thin: true };
        const far = (b: Box) => (ref && tune.thinNear ? Math.max(0, Math.max(b.y0, ref.y0) - Math.min(b.y1, ref.y1)) : 0);
        if (tail >= 2 && !inBlocker(cand) && (!best || far(cand) < far(best) || (far(cand) === far(best) && y1 - y > best.y1 - best.y0))) best = cand;
        y = y1;
      }
    }
    return best;
  };
  // 빈 자리 채우기: 양옆 봉 사이 높이에서, 그리고 마지막 봉 다음 자리(오늘이 도지일 수 있음)
  const margin = Math.max(bodyW * 4, h * 0.08);
  let thin = 0;
  for (let i = 0; i < chain.length; i++) {
    if (chain[i]) continue;
    const prev = chain.slice(0, i).reverse().find(Boolean) ?? null, next = chain.slice(i + 1).find(Boolean) ?? null;
    if (!prev || !next) continue;
    const pi = chain.indexOf(prev), ni = chain.indexOf(next);
    const t = thinAt(cx(prev) + ((cx(next) - cx(prev)) * (i - pi)) / (ni - pi), Math.min(prev.y0, next.y0) - margin, Math.max(prev.y1, next.y1) + margin, {
      y0: Math.min(prev.y0, next.y0),
      y1: Math.max(prev.y1, next.y1),
    });
    if (t) {
      chain[i] = t;
      thin++;
    }
  }
  const lastBox = chain[chain.length - 1]!;
  const after = thinAt(cx(lastBox) + step, lastBox.y0 - margin, lastBox.y1 + margin, lastBox);
  // 오늘 자리 후보가 오른쪽 가격 눈금(현재가 상자가 시작하는 곳)에 닿으면 봉이 아님 — 높이와 상관없이.
  // 최저가 표시의 '←' 화살표를 도지로 읽어 한 칸 밀리던 것 (실제 나무 화면 점검)
  const chainTop = Math.min(...chain.filter((b): b is Box => !!b).map((b) => b.y0)) - margin;
  const axisStart = Math.min(Infinity, ...blockers.filter((q) => q.x0 > cx(lastBox) && q.y1 >= chainTop && q.y0 <= floor).map((q) => q.x0));
  if (after && after.x1 + 2 < axisStart) {
    chain.push(after);
    thin++;
  }
  const filled = chain.filter((b): b is Box => !!b);
  // 몸통 위·아래 늘리기: 다른 색 이평선이 몸통을 비스듬히 가르면 잘린 작은 조각이 폭이 모자라 빠짐 → 그 색이거나 선에 덮인 줄이면 몸통으로 (점검: 그림 2)
  // 다른 색 선이 몸통 폭 전체를 덮은 줄(그 색 0개)은 건너뛰고, 그 아래·위로 몸통이 다시 나오면 이어 늘림 (옅은 꼬리 점검: 19px 몸통을 4px로 읽던 것)
  const rowCovered = (xi: number, y: number) => {
    let cov = 0;
    for (let dx = -half; dx <= half; dx++) if (covered(xi + dx, y)) cov++;
    return cov >= bodyW * 0.85;
  };
  const grow = (b: Box, xi: number, dir: 1 | -1) => {
    for (;;) {
      const edge = dir < 0 ? b.y0 : b.y1;
      const next = edge + dir;
      if (next < 0 || next >= floor) return;
      if (rowFits(xi, next, b.cls)) {
        if (dir < 0) b.y0 = next;
        else b.y1 = next;
        continue;
      }
      let g = 0;
      while (g < bodyW && next + dir * g >= 0 && next + dir * g < floor && rowCovered(xi, next + dir * g) && !rowFits(xi, next + dir * g, b.cls)) g++;
      const after = next + dir * g;
      if (g > 0 && g < bodyW && after >= 0 && after < floor && rowFits(xi, after, b.cls)) {
        if (dir < 0) b.y0 = after;
        else b.y1 = after;
        continue;
      }
      return;
    }
  };
  for (const b of filled) {
    if (b.thin) continue;
    const xi = Math.round(cx(b));
    grow(b, xi, -1);
    grow(b, xi, 1);
  }
  // 오른쪽 끝 확인: 현재가 상자(가격 칸 높이의 넓은 덩어리)가 마지막 봉 오른쪽으로 1.6칸 넘게 떨어져 있으면 오늘 봉을 놓친 것
  // (한 칸 밀려 읽고도 '확실'이라 하던 것 — 낮은 해상도 점검에서)
  const lastFound = filled[filled.length - 1];
  const priceTop = Math.min(...filled.map((b) => b.y0)) - margin, priceBot = Math.min(floor, Math.max(...filled.map((b) => b.y1)) + margin);
  const boxRight = blockers.filter((q) => q.x0 > cx(lastFound) && q.y1 >= priceTop && q.y0 <= priceBot).sort((a, b) => a.x0 - b.x0)[0];
  const rightGap = (volumeXs.at(-1) ?? 0) - cx(lastFound);
  const volumeMismatch = aligned && Math.abs(rightGap) > step * 0.45;
  const missedToday = (aligned && rightGap > step * 0.45) || (!!boxRight && boxRight.x0 - cx(lastFound) > step * 1.6);
  const total = filled.length;
  // 마지막 n자리 (빈 자리 포함) — 빈 자리가 끼면 봉이 빠진 것이라 '확실하지 않음'
  const lastSlots = chain.slice(-n);
  const take = lastSlots.filter((b): b is Box => !!b);
  const even = lastSlots.every(Boolean);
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
  const complete = take.length === n && n >= 2 && even;
  const regular = take.every((b, i) => !i || Math.abs(cx(b) - cx(take[i - 1]) - step) <= Math.max(1.5, step * 0.2));
  const unanchored = !aligned && !boxRight && w - cx(lastFound) >= step;
  // 간격·오른쪽 끝은 필수 검증. 보조 눈금이 없거나 복원한 봉이 많으면 사용자가 먼저 확인한다.
  const reason = missedToday ? "마지막(오늘) 봉을 찾지 못했어요"
    : volumeMismatch ? "가격과 거래량의 마지막 봉 위치가 달라요"
    : !even ? "봉 간격이 고르지 않아요 (빠진 봉이 있을 수 있어요)"
    : !complete ? `요청한 ${n}개 중 ${take.length}개만 읽었어요`
    : unanchored ? "오른쪽 끝이 잘려 마지막 봉 위치를 확인하기 어려워요"
    : !regular || total < 3 || take.filter((b) => b.thin).length > n / 2 ? "봉 간격이나 얇은 몸통을 확인해 주세요"
    : undefined;
  const confidence = !reason ? "high" : complete && !missedToday && !volumeMismatch ? "review" : "low";
  // 기록용 차트 부분: 찾은 봉 위·아래(꼬리 포함) + 거래량 칸, 가로는 전체 (오른쪽 가격 눈금까지)
  const pad = Math.round(h * 0.03);
  const ys = filled.flatMap((b) => [b.y0, b.y1]);
  const area = { x0: 0, x1: w, y0: Math.max(0, Math.min(top, ...ys) - pad), y1: Math.min(h, Math.max(bot, ...ys, volume ? baseY : 0) + pad) };
  return {
    ok: candles.length >= 2,
    candles,
    total,
    confident: confidence === "high",
    confidence,
    reason,
    area,
    debug: { bodyW, k, step: Math.round(step * 10) / 10, boxes: merged.length, volume, thin, xs: chain.map((b) => (b ? `${Math.round(cx(b))}${b.thin ? "t" : ""}${b.cls === RED ? "r" : "b"}${b.y0}-${b.y1}` : "_")).join(" ") },
  };
}

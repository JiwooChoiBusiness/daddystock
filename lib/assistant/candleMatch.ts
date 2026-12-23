// 차트 사진 속 봉 모양과 '오늘 기준' 같은 모양인 종목 찾기 (2026-12-14 아버지 요청: 음음양 사진 → 오늘 음음양, 긴 모양도 그대로)
// 순수 함수: 봉 모양 문자열 ↔ 봉, 정규화, 색 맞춤, 모양 거리, 전체 종목 순위.
// 모양 비교: 봉 N개를 그 구간의 최저가 0 ~ 최고가 100으로 맞춰 봉 높이 40%·몸통 길이 25%·봉 사이 간격 25%·꼬리 10% 차이의 제곱 평균 → 닮음 % = 100 − 차이.
// 2026-12-23: 높이 평균만 보니 '음음양'이면 262~421종목이 다 '닮은 종목'이고, 봉이 뚝뚝 떨어진 사진에 봉끼리 겹친 종목이 1등으로 나옴 → 간격을 따로 재고, 간격까지 닮은 것(near)을 가름.
// 사진의 가격 눈금은 참고 정보. 폰·AI 판독 모두 같은 0~100 모양 좌표로 비교한다.

export type Color = "양" | "음" | "도";
export interface Bar {
  o: number;
  h: number;
  l: number;
  c: number;
}
export interface PatternBar extends Bar {
  color: Color;
}

const clamp = (v: number) => Math.min(100, Math.max(0, Math.round(v)));

/** 고가 ≥ 시가·종가 ≥ 저가가 되게 고치고 0~100 정수로 */
export function fixBar(b: PatternBar): PatternBar {
  const o = clamp(b.o), c = clamp(b.c);
  return { color: b.color, o, c, h: Math.max(clamp(b.h), o, c), l: Math.min(clamp(b.l), o, c) };
}

/** 봉 모양 문자열 (대화 이어가기·기록용): "음:62,95,40,45 양:45,70,44,68" — 오래된 → 최근, 시가·고가·저가·종가 0~100 */
export function encodePattern(p: PatternBar[]): string {
  return p.map((b) => `${b.color}:${b.o},${b.h},${b.l},${b.c}`).join(" ");
}
export function parsePattern(s: unknown): PatternBar[] | null {
  if (typeof s !== "string") return null;
  const out: PatternBar[] = [];
  for (const tok of s.trim().split(/\s+/)) {
    const m = tok.match(/^([양음도]):(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
    if (!m) return null;
    out.push(fixBar({ color: m[1] as Color, o: +m[2], h: +m[3], l: +m[4], c: +m[5] }));
  }
  return out.length >= 2 && out.length <= 40 ? out : null;
}

/** 실제 봉의 색: 몸통이 그날 범위의 10% 이하면 도지 */
export function colorOfBar(b: Bar): Color {
  const rng = b.h - b.l;
  if (rng <= 0 || Math.abs(b.c - b.o) <= rng * 0.1) return "도";
  return b.c > b.o ? "양" : "음";
}

/** 사진 속 봉 색과 실제 봉이 맞나: 양 ↔ 종가 > 시가, 음 ↔ 종가 < 시가, 도 ↔ 몸통이 범위의 25% 이하.
 *  실제 봉이 거의 도지(몸통 ≤ 범위의 5%)면 양·음 어느 쪽과도 맞음 (사진에선 색이 보여도 데이터상 거의 같음) */
export function colorFits(pc: Color, d: Bar): boolean {
  const rng = d.h - d.l;
  const body = Math.abs(d.c - d.o);
  if (pc === "도") return rng <= 0 || body <= rng * 0.25;
  if (rng > 0 && body <= rng * 0.05) return true;
  return pc === "양" ? d.c > d.o : d.c < d.o;
}

/** 구간 최저가 0 ~ 최고가 100 */
export function normalize(bars: Bar[]): Bar[] {
  const lo = Math.min(...bars.map((b) => b.l));
  const hi = Math.max(...bars.map((b) => b.h));
  const s = hi - lo || 1;
  const f = (v: number) => ((v - lo) / s) * 100;
  return bars.map((b) => ({ o: f(b.o), h: f(b.h), l: f(b.l), c: f(b.c) }));
}

/** 모양 차이 0~1 (두 쪽 모두 normalize 한 0~100 값) */
export function shapeDistance(p: Bar[], d: Bar[]): number {
  let sum = 0;
  for (let i = 0; i < p.length; i++) {
    sum += Math.abs(p[i].o - d[i].o) + Math.abs(p[i].c - d[i].c) + 0.5 * (Math.abs(p[i].h - d[i].h) + Math.abs(p[i].l - d[i].l));
  }
  return sum / (p.length * 3 * 100);
}

/** 봉 사이 간격: 그날 시가 − 앞 봉 종가 (0~100 눈금, 봉 N개면 N−1곳). + 갭상승, − 갭하락 */
export const gapsOf = (b: Bar[]): number[] => b.slice(1).map((x, i) => Math.round((x.o - b[i].c) * 100) / 100);
const GAP_SEEN = 8; // 눈에 띄게 떨어진 정도
const GAP_TOL = 10; // 사진 판독 오차(±5씩)만큼은 같은 간격으로
/** 두 간격이 같다고 볼 수 있나: 10 안(큰 간격은 그 절반 안), 사진에서 뚜렷이 떨어졌으면 방향도 같아야 */
export const gapFits = (p: number, d: number): boolean => Math.abs(p - d) <= Math.max(GAP_TOL, Math.abs(p) * 0.5) && (Math.abs(p) < GAP_SEEN || p * d > 0);
export const gapWord = (g: number): string => (g >= GAP_SEEN ? "갭상승" : g <= -GAP_SEEN ? "갭하락" : "붙음");
/** 사진 모양의 봉 사이를 쉬운 말로: "갭하락 → 붙음" (6봉까지), 더 길면 개수로 */
export function describeGaps(p: Bar[]): string {
  const words = gapsOf(normalize(p)).map(gapWord);
  if (words.length <= 5) return words.join(" → ");
  const count = (w: string) => words.filter((x) => x === w).length;
  return ["갭상승", "갭하락", "붙음"].filter(count).map((w) => `${w} ${count(w)}곳`).join(", ");
}

const middle = (b: Bar) => (b.o + b.c) / 2;
const body = (b: Bar) => b.c - b.o;
/** 닮음 % (두 쪽 모두 normalize): 봉 높이 40%·몸통 길이 25%·간격 25%·꼬리 10%, 차이는 제곱 평균 —
 *  그냥 평균이면 봉 네 개가 납작한 종목도 V자 사진과 85%가 나옴 (한두 봉이 크게 다른 게 묻힘) */
export function similarity(p: Bar[], d: Bar[]): number {
  const sq = (a: number[], b: number[]) => (a.length ? a.reduce((t, x, i) => t + (x - b[i]) ** 2, 0) / a.length : 0);
  const wicks = (b: Bar[]) => b.flatMap((x) => [x.h, x.l]);
  return Math.max(0, 100 - Math.sqrt(0.4 * sq(p.map(middle), d.map(middle)) + 0.25 * sq(p.map(body), d.map(body)) + 0.25 * sq(gapsOf(p), gapsOf(d)) + 0.1 * sq(wicks(p), wicks(d))));
}
/** 가장 크게 어긋난 봉의 차이 (봉 높이·몸통 길이, 0~100) */
export const worstBar = (p: Bar[], d: Bar[]): number => Math.max(...p.map((b, i) => Math.max(Math.abs(middle(b) - middle(d[i])), Math.abs(body(b) - body(d[i])))));
// 실제 시세 12일치를 아버지 사진 모양 5개로 그려 본 결과: 85 이상이고 가장 어긋난 봉이 35 안이면 눈으로도 닮음, 82 아래는 달라 보임
export const NEAR_SIM = 85;
export const NEAR_WORST = 35;

/** 변동 폭이 다를 때 깎는 정도 (0 ~ 0.1): 4배 이상 차이면 0.1 */
export function rangePenalty(patternPct: number | null | undefined, dataPct: number): number {
  if (patternPct == null || !(patternPct > 0) || !(dataPct > 0)) return 0;
  const r = Math.max(patternPct, dataPct) / Math.min(patternPct, dataPct);
  return 0.1 * Math.min(1, Math.log2(r) / 2);
}

export interface Series {
  o: number[];
  h: number[];
  l: number[];
  A: number[]; // 수정 종가
  tv?: number[]; // 거래대금 — 거래대금 0이고 가격도 안 움직인 날(거래정지)이 끼면 뺌. 거래량은 2026-12-01부터만, 거래대금도 옛 자료엔 없을 수 있어 둘 다 볼 때만
}
export interface MatchRow {
  code: string;
  sim: number; // 닮음 % (0~100, 소수 1자리)
  miss: number; // 색이 다른 봉 수
  gapHit: number; // 사진과 맞는 봉 사이 간격 수 (봉 N개면 N−1곳 중)
  near: boolean; // 모양과 간격까지 닮음 (닮음 85 이상, 크게 어긋난 봉 없음 + 간격이 모두 맞음. 그런 종목이 없으면 가장 많이 맞는 것 — 절반 넘게)
  rangePct: number; // 그 구간 최저가 → 최고가 %
  bars: Bar[]; // 그 구간 0~100 (카드 미니 차트용)
}

/** 전체 종목에서 마지막 N봉(오늘로 끝남)이 사진 모양과 닮은 순서. 색이 다른 봉이 allowMiss 개 이하인 것만. 간격까지 닮은 것(near)이 먼저 */
export function matchAll(series: Map<string, Series>, pattern: PatternBar[], opts: { allowMiss?: number; rangePct?: number | null } = {}): MatchRow[] {
  const n = pattern.length;
  const allow = Math.max(0, Math.min(3, Math.round(opts.allowMiss ?? 0)));
  const p = normalize(pattern);
  const pGaps = gapsOf(p);
  const out: MatchRow[] = [];
  const alike: MatchRow[] = [];
  for (const [code, s] of series) {
    const t = s.A.length - 1;
    if (t - n + 1 < 0) continue;
    const win: Bar[] = [];
    let ok = true;
    for (let i = t - n + 1; i <= t; i++) {
      if (s.tv && !(s.tv[i] > 0) && !(s.h[i] > s.l[i])) ok = false; // 거래정지 날이 끼면 뺌
      win.push({ o: s.o[i], h: s.h[i], l: s.l[i], c: s.A[i] });
    }
    if (!ok) continue;
    const lo = Math.min(...win.map((b) => b.l));
    const hi = Math.max(...win.map((b) => b.h));
    if (!(lo > 0) || !(hi > lo)) continue;
    let miss = 0;
    for (let i = 0; i < n && miss <= allow; i++) if (!colorFits(pattern[i].color, win[i])) miss++;
    if (miss > allow) continue;
    const d = normalize(win);
    const rangePct = (hi / lo - 1) * 100;
    const sim = Math.round(Math.max(0, similarity(p, d) - 100 * rangePenalty(opts.rangePct, rangePct)) * 10) / 10;
    const gapHit = gapsOf(d).filter((g, i) => gapFits(pGaps[i], g)).length;
    const row: MatchRow = { code, sim, miss, gapHit, near: false, rangePct: Math.round(rangePct * 10) / 10, bars: d.map((b) => ({ o: Math.round(b.o), h: Math.round(b.h), l: Math.round(b.l), c: Math.round(b.c) })) };
    out.push(row);
    if (sim >= NEAR_SIM && worstBar(p, d) <= NEAR_WORST) alike.push(row);
  }
  const best = Math.max(0, ...alike.map((r) => r.gapHit));
  if (best > (n - 1) / 2) for (const r of alike) r.near = r.gapHit === best;
  return out.sort((a, b) => a.miss - b.miss || Number(b.near) - Number(a.near) || b.sim - a.sim);
}

/** 색만 고치기 ('세 번째는 음봉이야'): colors 길이가 같을 때만. 몸통 방향이 색과 어긋나면 시가·종가를 바꿈 */
export function applyColors(p: PatternBar[], colors: unknown): PatternBar[] {
  if (typeof colors !== "string") return p;
  const cs = [...colors.replace(/[\s,→>-]/g, "")];
  if (cs.length !== p.length || !cs.every((c) => c === "양" || c === "음" || c === "도")) return p;
  return p.map((b, i) => {
    const color = cs[i] as Color;
    const flip = (color === "양" && b.c < b.o) || (color === "음" && b.c > b.o);
    return { ...b, color, ...(flip ? { o: b.c, c: b.o } : {}) };
  });
}

/** 직접 고치기 (2026-12-15): 봉 하나의 색을 바꿈 — 양↔음은 시가·종가를 맞바꾸고, 도지는 몸통을 없애고, 도지에서 양·음으로는 작은 몸통을 만듦 */
export function recolorBar(b: PatternBar, color: Color): PatternBar {
  if (color === b.color) return b;
  const lo = Math.min(b.o, b.c), hi = Math.max(b.o, b.c);
  if (color === "도") {
    const mid = Math.round((lo + hi) / 2);
    return { ...b, color, o: mid, c: mid };
  }
  let [bot, top] = [lo, hi];
  if (top - bot < 4) {
    const mid = (lo + hi) / 2;
    bot = Math.max(b.l, Math.round(mid - 4));
    top = Math.min(b.h, Math.round(mid + 4));
    if (top <= bot) [bot, top] = [Math.max(0, bot - 2), Math.min(100, top + 2)];
  }
  return color === "양" ? { ...b, color, o: bot, c: top } : { ...b, color, o: top, c: bot };
}
/** 누를 때마다 양 → 음 → 도 → 양 */
export const nextColor = (c: Color): Color => (c === "양" ? "음" : c === "음" ? "도" : "양");
/** 빈 자리('?')를 채울 봉 — 양옆 봉 높이 가운데에 작은 몸통 */
export function fillBar(prev: PatternBar | null | undefined, next: PatternBar | null | undefined, color: Color = "양"): PatternBar {
  const mids = [prev, next].filter((b): b is PatternBar => !!b).map((b) => (b.o + b.c) / 2);
  const mid = mids.length ? Math.round(mids.reduce((s, x) => s + x, 0) / mids.length) : 50;
  const base: PatternBar = { color: "양", o: Math.max(0, mid - 5), c: Math.min(100, mid + 5), h: Math.min(100, mid + 10), l: Math.max(0, mid - 10) };
  return recolorBar(base, color);
}

/** 왼쪽(더 오래된 쪽)에 봉 하나 더 — 첫 봉 옆에 같은 높이의 작은 양봉 (사진에서 빠진 봉을 직접 채울 때) */
export function olderBar(first: PatternBar | undefined): PatternBar {
  const mid = first ? Math.round((first.o + first.c) / 2) : 50;
  const o = Math.max(0, mid - 5), c = Math.min(100, mid + 5);
  return { color: "양", o, c, h: Math.min(100, c + 5), l: Math.max(0, o - 5) };
}

/** 사진에서 읽을 봉 수 (기본 10, 최대 20) */
export const DEFAULT_COUNT = 10;
export const MAX_COUNT = 20;

/** 명시한 개수는 범위를 벗어나도 보존한다. 수급 기간, 색 허용 개수, 결과 개수와 구별. */
export function requestedCount(text: string): number | null {
  const m = text.match(/(?:마지막|오른쪽(?:에서)?|끝에서)\s*(\d+)\s*(?:개|봉|거래일|일)(?!\s*선)/)
    ?? text.match(/(?:봉|캔들)\s*(\d+)\s*개/)
    ?? text.match(/(\d+)\s*(?:개\s*(?:봉|캔들)|봉)/)
    ?? text.match(/최근\s*(\d+)\s*(?:개|거래일|일)(?!\s*(?:선|동안|간|중|연속))/)
    ?? text.match(/^\s*(\d+)\s*개(?:만|로|$)/);
  return m ? Number(m[1]) : null;
}

export function wantedCount(text: string): number | null {
  const n = requestedCount(text);
  return n != null && n >= 2 && n <= MAX_COUNT ? n : null;
}

/** '음 → 음 → 양' 같은 쉬운 말 */
export const describePattern = (p: PatternBar[]) => p.map((b) => (b.color === "도" ? "도지" : `${b.color}봉`)).join(" → ");

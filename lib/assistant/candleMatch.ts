// 차트 사진 속 봉 모양과 '오늘 기준' 같은 모양인 종목 찾기 (2026-12-14 아버지 요청: 음음양 사진 → 오늘 음음양, 긴 모양도 그대로)
// 순수 함수: 봉 모양 문자열 ↔ 봉, 정규화, 색 맞춤, 모양 거리, 전체 종목 순위.
// 모양 비교: 봉 N개를 그 구간의 최저가 0 ~ 최고가 100으로 맞춰 시가·종가(가중 1)·고가·저가(가중 0.5) 차이의 평균 → 닮음 % = 100 − 차이.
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
  rangePct: number; // 그 구간 최저가 → 최고가 %
  bars: Bar[]; // 그 구간 0~100 (카드 미니 차트용)
}

/** 전체 종목에서 마지막 N봉(오늘로 끝남)이 사진 모양과 닮은 순서. 색이 다른 봉이 allowMiss 개 이하인 것만 */
export function matchAll(series: Map<string, Series>, pattern: PatternBar[], opts: { allowMiss?: number; rangePct?: number | null } = {}): MatchRow[] {
  const n = pattern.length;
  const allow = Math.max(0, Math.min(3, Math.round(opts.allowMiss ?? 0)));
  const p = normalize(pattern);
  const out: MatchRow[] = [];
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
    const dist = shapeDistance(p, d) + rangePenalty(opts.rangePct, rangePct);
    out.push({ code, sim: Math.round(Math.max(0, 1 - dist) * 1000) / 10, miss, rangePct: Math.round(rangePct * 10) / 10, bars: d.map((b) => ({ o: Math.round(b.o), h: Math.round(b.h), l: Math.round(b.l), c: Math.round(b.c) })) });
  }
  return out.sort((a, b) => a.miss - b.miss || b.sim - a.sim);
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

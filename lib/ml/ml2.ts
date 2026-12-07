// ML2 (어텐션, 그림자 운영 — 화면 미노출): 종목별 최근 60거래일 × 9개 일별 값 + 그날 순위 11개 → 5일 뒤 '시장보다 나을' 점수.
// ml/train_ml2_final.py가 내보낸 가중치(lib/ml/ml2.json)로 TypeScript에서 그대로 계산한다 (대조 테스트: lib/ml/ml2.test.ts).
// 일별 값 정의는 ml/exp07_seq.py build_panel과 같다.
import type { FlowSnapshot } from "@/lib/krx/flows";
import type { DaySnapshot } from "./features";

interface Dense {
  w: number[][];
  b: number[];
}
interface Ln {
  g: number[];
  b: number[];
  eps: number;
}
interface Block {
  q: { w: number[][][]; b: number[][] };
  k: { w: number[][][]; b: number[][] };
  v: { w: number[][][]; b: number[][] };
  o: { w: number[][][]; b: number[] };
  ln1: Ln;
  ff1: Dense;
  ff2: Dense;
  ln2: Ln;
}
export interface Ml2Model {
  version: string;
  trainedThrough: string;
  L: number;
  seqCols: string[];
  rankCols: string[];
  minValue: number;
  scale: number[];
  proj: Dense;
  pos: number[][];
  blocks: Block[];
  head: Dense;
  out: Dense;
}

// ── 일별 값 (exp07 build_panel) ──
const clip = (v: number, lo: number, hi: number) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : NaN);
const z = (v: number) => (Number.isFinite(v) ? v : 0);

function medianOf(xs: number[], minp: number): number {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (v.length < minp) return NaN;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * 마지막 날 기준 종목별 L일 × 9개 일별 값 (정규화 전). days는 오래된 → 최근 (L+20일 이상이면 거래대금 기준선까지 같음).
 * 종목이 없던 날·거래정지일은 0.
 */
export function buildSequences(days: DaySnapshot[], flows: FlowSnapshot[], codes: string[], L: number): Map<string, number[][]> {
  const flowByDay = new Map(flows.map((f) => [f.basDd, new Map(f.rows.map((r) => [r.code, r]))]));
  const want = new Set(codes);
  // 날짜별 '정지 아닌 종목' 등락률 평균 (시장 대비 등락용 — 전 종목 기준)
  const dayMean = days.map((d) => {
    let s = 0;
    let n = 0;
    for (const r of d.rows) {
      const ok = !!r.open && r.open > 0 && !(r.volume != null && r.volume <= 0);
      if (!ok || !r.close || r.close <= 0) continue;
      const v = clip((r.changePct ?? 0) / 100, -0.3, 0.3);
      if (Number.isFinite(v)) {
        s += v;
        n++;
      }
    }
    return n ? s / n : 0;
  });
  // 종목별 행 (그 종목이 있는 날만, 거래대금 기준선용)
  const rowsBy = new Map<string, { di: number; r: DaySnapshot["rows"][number] }[]>();
  days.forEach((d, di) => {
    for (const r of d.rows) {
      if (!want.has(r.code) || !r.close || r.close <= 0) continue;
      const list = rowsBy.get(r.code) ?? [];
      list.push({ di, r });
      rowsBy.set(r.code, list);
    }
  });
  const first = days.length - L;
  const out = new Map<string, number[][]>();
  for (const code of codes) {
    const list = rowsBy.get(code) ?? [];
    const values = list.map((e) => e.r.tradeValue ?? 0);
    const seq: number[][] = Array.from({ length: L }, () => new Array<number>(9).fill(0));
    list.forEach((e, k) => {
      const t = e.di - first;
      if (t < 0) return;
      const r = e.r;
      const suspended = !r.open || r.open <= 0 || (r.volume != null && r.volume <= 0);
      if (suspended) return;
      const ret = (r.changePct ?? 0) / 100;
      const rc = clip(ret, -0.3, 0.3);
      const hasPrev = k > 0;
      const f = flowByDay.get(days[e.di].basDd)?.get(code);
      const val = (r.tradeValue ?? 0) > 0 ? r.tradeValue! : NaN;
      const base = medianOf(values.slice(Math.max(0, k - 20), k), 10);
      const vr = clip(Math.log1p(r.tradeValue ?? 0) - Math.log1p(base), -5, 5);
      const high = r.high && r.high > 0 ? r.high : r.close;
      const low = r.low && r.low > 0 ? r.low : r.close;
      seq[t] = [
        z(rc),
        z(rc - dayMean[e.di]),
        z(clip((r.close - r.open!) / r.open!, -0.3, 0.3)),
        hasPrev ? z(clip(((high - low) * (1 + ret)) / r.close, 0, 0.6)) : 0,
        hasPrev ? z(clip((r.open! * (1 + ret)) / r.close - 1, -0.3, 0.3)) : 0,
        z(vr),
        z(clip((f?.individual?.[0] ?? 0) / val, -1, 1)),
        z(clip((f?.foreign?.[0] ?? 0) / val, -1, 1)),
        z(clip((f?.institution?.[0] ?? 0) / val, -1, 1)),
      ];
    });
    out.set(code, seq);
  }
  return out;
}

// ── 순전파 ──
/** erf (Numerical Recipes erfc 근사, 상대오차 < 1.2e-7) */
function erf(x: number): number {
  const t = 1 / (1 + 0.5 * Math.abs(x));
  const y =
    t *
    Math.exp(
      -x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))
    );
  return x >= 0 ? 1 - y : y - 1;
}
const gelu = (x: number) => 0.5 * x * (1 + erf(x / Math.SQRT2));

function dense(x: number[], d: Dense, act?: (v: number) => number): number[] {
  const n = d.b.length;
  const out = d.b.slice();
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    if (xi === 0) continue;
    const row = d.w[i];
    for (let j = 0; j < n; j++) out[j] += xi * row[j];
  }
  return act ? out.map(act) : out;
}

function layerNorm(x: number[], ln: Ln): number[] {
  const n = x.length;
  let m = 0;
  for (const v of x) m += v;
  m /= n;
  let s = 0;
  for (const v of x) s += (v - m) ** 2;
  const inv = 1 / Math.sqrt(s / n + ln.eps);
  return x.map((v, i) => (v - m) * inv * ln.g[i] + ln.b[i]);
}

/** (dModel) × (heads, dHead) 투영 */
function headProj(x: number[], p: { w: number[][][]; b: number[][] }): number[][] {
  const H = p.b.length;
  const D = p.b[0].length;
  const out = p.b.map((r) => r.slice());
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    for (let h = 0; h < H; h++) {
      const w = p.w[i][h];
      const o = out[h];
      for (let d = 0; d < D; d++) o[d] += xi * w[d];
    }
  }
  return out;
}

function attention(x: number[][], b: Block): number[][] {
  const L = x.length;
  const q = x.map((r) => headProj(r, b.q));
  const k = x.map((r) => headProj(r, b.k));
  const v = x.map((r) => headProj(r, b.v));
  const H = b.q.b.length;
  const D = b.q.b[0].length;
  const sc = 1 / Math.sqrt(D);
  const dModel = b.o.b.length;
  return x.map((_, t) => {
    const out = b.o.b.slice();
    for (let h = 0; h < H; h++) {
      const s = new Array<number>(L);
      let mx = -Infinity;
      for (let u = 0; u < L; u++) {
        let dot = 0;
        for (let d = 0; d < D; d++) dot += q[t][h][d] * k[u][h][d];
        s[u] = dot * sc;
        if (s[u] > mx) mx = s[u];
      }
      let sum = 0;
      for (let u = 0; u < L; u++) {
        s[u] = Math.exp(s[u] - mx);
        sum += s[u];
      }
      const att = new Array<number>(D).fill(0);
      for (let u = 0; u < L; u++) {
        const p = s[u] / sum;
        for (let d = 0; d < D; d++) att[d] += p * v[u][h][d];
      }
      for (let d = 0; d < D; d++) {
        const w = b.o.w[h][d];
        for (let j = 0; j < dModel; j++) out[j] += att[d] * w[j];
      }
    }
    return out;
  });
}

/** 한 종목 점수 (0~1). seq: L × 9 (정규화 전), tab: 순위 11개 (없으면 0.5) */
export function ml2Forward(m: Ml2Model, seq: number[][], tab: number[]): number {
  let x = seq.map((row, t) => {
    const h = dense(
      row.map((v, i) => v / m.scale[i]),
      m.proj
    );
    return h.map((v, j) => v + m.pos[t][j]);
  });
  for (const b of m.blocks) {
    const a = attention(x, b);
    x = x.map((r, t) => layerNorm(r.map((v, j) => v + a[t][j]), b.ln1));
    x = x.map((r) => {
      const f = dense(dense(r, b.ff1, gelu), b.ff2);
      return layerNorm(r.map((v, j) => v + f[j]), b.ln2);
    });
  }
  const last = x[x.length - 1];
  const avg = last.map((_, j) => x.reduce((s, r) => s + r[j], 0) / x.length);
  const h = dense([...last, ...avg, ...tab], m.head, gelu);
  const o = dense(h, m.out)[0];
  return 1 / (1 + Math.exp(-o));
}

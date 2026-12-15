// ML 피처 계산 — ml/features.py · ml/dataset.py 와 같은 정의 (대조 테스트: lib/ml/parity.test.ts)
// 입력: 최근 거래일 스냅샷(오래된 → 최근, 약 130일)과 투자자별 순매수(약 30일). 출력: 마지막 날 종목별 피처.
// 수정주가는 등락률을 이어 곱한 값으로 처리 (비율만 쓰므로 시작점과 무관).
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import type { FlowSnapshot } from "@/lib/krx/flows";

export interface DaySnapshot {
  basDd: string;
  savedAt?: number;
  source?: "portal" | "openapi";
  rows: KrxDailyRow[];
}

export interface FeatureRow {
  code: string;
  market: KrxMarket;
  name: string;
  value: number; // 거래대금(원)
  close: number;
  /** 피처 이름 → 값 (결측 null) */
  x: Record<string, number | null>;
}

const BIG_BODY = 0.05;
const SPAC = /스팩|SPAC/i;
const PREF = /\d?우[A-Z]?$|우\(전환\)$/;

export function researchStock(row: KrxDailyRow) {
  const suspended = !row.open || row.open <= 0 || (row.volume != null && row.volume <= 0);
  return !SPAC.test(row.name) && !PREF.test(row.name) && !suspended && (row.tradeValue ?? 0) >= 1e8;
}

const nan = (v: number) => (Number.isFinite(v) ? v : NaN);

function median(xs: number[], minp: number): number {
  const v = xs.filter((x) => !Number.isNaN(x)).sort((a, b) => a - b);
  if (v.length < minp) return NaN;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** pandas: rolling(n, min_periods).median() 을 i 시점에서 (i-n+1..i, 시작 전은 없음) */
const rollMedian = (x: number[], i: number, n: number, minp: number) => (i < 0 ? NaN : median(x.slice(Math.max(0, i - n + 1), i + 1), minp));

/** 직전 20일(오늘 제외) 중앙값에서 MAD 몇 배 벗어났는지 — features._robust_z */
function robustZ(x: number[], t: number, n = 20): number {
  const med = (j: number) => rollMedian(x, j - 1, n, 10); // shift(1) 후 rolling
  const medT = med(t);
  const e: number[] = [];
  for (let j = t - n + 1; j <= t; j++) {
    if (j < 0) continue;
    const prev = j - 1 >= 0 ? x[j - 1] : NaN;
    e.push(Math.abs(prev - med(j)));
  }
  const mad = median(e, 10);
  if (Number.isNaN(mad) || mad === 0) return NaN;
  return (x[t] - medT) / (1.4826 * mad);
}

/** 오늘까지 같은 부호가 며칠 연속인지 (+/−, 0이면 0) */
function streak(sign: number[], t: number): number {
  const s = sign[t];
  if (s === 0) return 0;
  let n = 0;
  for (let i = t; i >= 0 && sign[i] === s; i--) n++;
  return s * n;
}

/** pandas ewm(alpha=1/n, adjust=False, min_periods=n) 기반 RSI의 마지막 값 */
function rsi(a: number[], n = 14): number {
  let up = NaN;
  let dn = NaN;
  let count = 0;
  for (let i = 1; i < a.length; i++) {
    const d = a[i] - a[i - 1];
    const u = Math.max(d, 0);
    const w = Math.max(-d, 0);
    if (count === 0) {
      up = u;
      dn = w;
    } else {
      up = (1 - 1 / n) * up + (1 / n) * u;
      dn = (1 - 1 / n) * dn + (1 / n) * w;
    }
    count++;
  }
  if (count < n || dn === 0) return NaN;
  return 100 - 100 / (1 + up / dn);
}

export function std(xs: number[]): number {
  const m = xs.reduce((s, v) => s + v, 0) / xs.length;
  return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / (xs.length - 1));
}

/** pandas rank(pct=True), 동점은 평균 순위, 결측 제외 */
function pctRank(vals: (number | null)[]): (number | null)[] {
  const idx = vals.map((v, i) => [v, i] as const).filter(([v]) => v != null && !Number.isNaN(v)) as [number, number][];
  idx.sort((a, b) => a[0] - b[0]);
  const out: (number | null)[] = vals.map(() => null);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[idx[k][1]] = avg / idx.length;
    i = j + 1;
  }
  return out;
}

export function computeFeatures(days: DaySnapshot[], flows: FlowSnapshot[], rankCols: string[]): FeatureRow[] {
  const target = days[days.length - 1];
  const flowByDay = new Map(flows.map((f) => [f.basDd, new Map(f.rows.map((r) => [r.code, r]))]));
  // 종목별 시계열 (그 종목이 있는 날만)
  const series = new Map<string, { dd: string; r: KrxDailyRow }[]>();
  for (const d of days) {
    for (const r of d.rows) {
      if (!r.close || r.close <= 0) continue;
      const s = series.get(r.code) ?? [];
      s.push({ dd: d.basDd, r });
      series.set(r.code, s);
    }
  }

  const out: FeatureRow[] = [];
  const krxReturns: (number | null)[] = [];
  for (const row of target.rows) {
    const s = series.get(row.code);
    if (!s || s[s.length - 1].dd !== target.basDd) continue;
    const L = s.length;
    const t = L - 1;
    const close = s.map((e) => e.r.close);
    const fill = (v: number | undefined, i: number) => (v != null && v > 0 ? v : close[i]);
    const open = s.map((e, i) => fill(e.r.open, i));
    const high = s.map((e, i) => fill(e.r.high, i));
    const low = s.map((e, i) => fill(e.r.low, i));
    const ret = s.map((e) => (Number.isFinite(e.r.changePct) ? e.r.changePct / 100 : 0));
    const value = s.map((e) => e.r.tradeValue ?? 0);
    const A: number[] = [];
    ret.forEach((r, i) => A.push(i === 0 ? close[0] : A[i - 1] * (1 + r)));
    const adj = (p: number[], i: number) => (p[i] * A[i]) / close[i];

    const x: Record<string, number | null> = {};
    for (const k of [1, 5, 20, 60]) x[`ret_${k}`] = t - k >= 0 ? A[t] / A[t - k] - 1 : NaN;
    for (const k of [5, 20, 60]) {
      x[`ma_gap_${k}`] = t - k + 1 >= 0 ? A[t] / (A.slice(t - k + 1, t + 1).reduce((a, b) => a + b, 0) / k) - 1 : NaN;
    }
    x.body = (adj(close, t) - adj(open, t)) / adj(open, t);
    x.range = t >= 1 ? (adj(high, t) - adj(low, t)) / A[t - 1] : NaN;
    x.gap = t >= 1 ? adj(open, t) / A[t - 1] - 1 : NaN;
    x.rsi14 = rsi(A);
    x.vol20 = t >= 19 ? std(ret.slice(t - 19, t + 1)) : NaN;
    const base = rollMedian(value, t - 1, 20, 10);
    x.value_ratio = Math.log1p(value[t]) - Math.log1p(base);
    x.log_mktcap = Math.log(Math.max(row.mktcap ?? NaN, 1));
    const sign = ret.map((r) => Math.sign(r));
    x.streak = streak(sign, t);
    // 모델 학습 당시 정의(③ > ①의 시가) 그대로 — 화면 반등 패턴(종가선)과 다르지만, 바꾸면 재학습 필요
    x.reversal =
      t >= 2 && ret[t - 2] <= -BIG_BODY && ret[t - 1] < 0 && -ret[t - 1] < -ret[t - 2] && ret[t] > 0 && A[t] > adj(open, t - 2) ? 1 : 0;

    // 이상 강도
    const zs: number[] = [];
    x.z_value = robustZ(value.map((v) => Math.log1p(v)), t);
    x.z_range = robustZ(s.map((_, i) => (adj(high, i) - adj(low, i)) / A[i]), t);
    x.z_absret = robustZ(ret.map((r) => Math.abs(r)), t);
    zs.push(x.z_value, x.z_range, x.z_absret);
    // 수급
    const inv = { ind: "individual", frg: "foreign", inst: "institution" } as const;
    for (const [k, key] of Object.entries(inv) as [keyof typeof inv, (typeof inv)[keyof typeof inv]][]) {
      const v = s.map((e) => flowByDay.get(e.dd)?.get(row.code)?.[key]?.[0] ?? 0);
      const intensity = v.map((vv, i) => (value[i] === 0 ? NaN : vv / value[i]));
      x[`z_${k}`] = robustZ(intensity, t);
      zs.push(x[`z_${k}`] as number);
      x[`${k}_int`] = intensity[t];
      x[`${k}_sum5_cap`] = t >= 4 ? v.slice(t - 4, t + 1).reduce((a, b) => a + b, 0) / (row.mktcap ?? NaN) : NaN;
      x[`${k}_streak`] = streak(v.map((vv) => Math.sign(vv)), t);
    }
    const valid = zs.filter((z) => !Number.isNaN(z)).map(Math.abs);
    x.anomaly_stat = valid.length ? Math.max(...valid) : NaN;

    // 연구 대상: 스팩·우선주·거래정지·거래대금 1억 미만 제외
    if (!researchStock(row)) continue;
    for (const k of Object.keys(x)) x[k] = Number.isFinite(x[k] as number) ? nan(x[k] as number) : null;
    for (const k of Object.keys(x)) if (x[k] != null && Number.isNaN(x[k])) x[k] = null;
    krxReturns.push(t >= 1 ? ret[t] : null);
    out.push({ code: row.code, market: row.market, name: row.name, value: value[t], close: row.close, x });
  }

  // 같은 날 단면 순위 (대상 종목 안에서)
  for (const c of rankCols) {
    const r = pctRank(out.map((o) => o.x[c]));
    out.forEach((o, i) => (o.x[`${c}_rk`] = r[i]));
  }
  // 새 ML2 후보 및 ML3·4. 수정종가의 나눗셈 오차로 같은 등락률이 서로 다른 순위를 받지 않게 한다.
  const krxRanks = pctRank(krxReturns);
  out.forEach((o, i) => (o.x.krx_ret_1_rk = krxRanks[i]));
  return out;
}

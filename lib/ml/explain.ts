// ML 판단을 사람 말로 (서버·브라우저 공용, 순수 함수).
// 1) 피처별 기여(lib/ml/gbm.ts contributions)를 '주제'(단기 흐름·한 달 흐름·과열·거래량·외국인…)로 묶고
// 2) 판단 방향(상위=올린 쪽, 주의=내린 쪽)으로 가장 크게 움직인 주제 두 개를 골라
// 3) 그 주제의 실제 수치를 문장으로 쓴다 — 모델이 실제로 무게를 둔 것만 말하고, 지어내지 않는다.

export const THEMES = ["short", "trend", "heat", "volume", "volatility", "foreign", "inst", "indiv", "size", "unusual"] as const;
export type Theme = (typeof THEMES)[number];

/** 주제 목록 순서를 바꿀 때는 저장한 기여 번호의 버전도 바꾼다. */
export function strongest(values: number[]) {
  const i = values.reduce((best, v, j) => Math.abs(v) > Math.abs(values[best]) ? j : best, 0);
  return values[i] ? Math.sign(values[i]) * (i + 1) : 0;
}

/** 주제별 모델 피처 */
export const THEME_FEATURES: Record<Theme, string[]> = {
  short: ["ret_1", "ret_5", "ret_1_rk", "krx_ret_1_rk", "ret_5_rk", "body", "gap", "streak", "reversal", "z_absret", "ma_gap_5", "ma_gap_5_rk"],
  trend: ["ret_20", "ret_60", "ret_20_rk", "ret_60_rk", "ma_gap_20", "ma_gap_60", "ma_gap_20_rk", "ma_gap_60_rk"],
  heat: ["rsi14", "rsi14_rk"],
  volume: ["value_ratio", "value_ratio_rk", "z_value"],
  volatility: ["vol20", "vol20_rk", "range", "z_range"],
  foreign: ["frg_int", "frg_sum5_cap", "frg_streak", "z_frg"],
  inst: ["inst_int", "inst_sum5_cap", "inst_streak", "z_inst"],
  indiv: ["ind_int", "ind_sum5_cap", "ind_streak", "z_ind"],
  size: ["log_mktcap", "log_mktcap_rk"],
  unusual: ["anomaly_stat"],
};

/** 문장에 쓰는 수치 (피처 값에서 골라 저장) */
export const FACT_KEYS = ["ret_5", "ret_20", "streak", "reversal", "rsi14", "value_ratio", "vol20", "vol20_rk", "frg_streak", "frg_sum5_cap", "inst_streak", "inst_sum5_cap", "ind_streak", "ind_sum5_cap", "log_mktcap_rk", "anomaly_stat"] as const;
export type Facts = Partial<Record<(typeof FACT_KEYS)[number], number | null>>;

/** 피처별 기여 → 주제별 합 (THEMES 순서, 소수 4자리) */
export function themeSums(features: string[], c: number[]): number[] {
  const idx = new Map(features.map((f, i) => [f, i]));
  return THEMES.map((t) => Math.round(THEME_FEATURES[t].reduce((s, f) => s + (idx.has(f) ? c[idx.get(f)!] : 0), 0) * 1e4) / 1e4);
}

export function pickFacts(x: Record<string, number | null>): Facts {
  const out: Facts = {};
  for (const k of FACT_KEYS) {
    const v = x[k];
    // 5일 순매수(시가총액 대비)는 아주 작은 수라 방향만 남김
    out[k] = v == null || !Number.isFinite(v) ? null : k.endsWith("_sum5_cap") ? Math.sign(v) : Math.round(v * 1e4) / 1e4;
  }
  return out;
}

const pct = (v: number) => `${Math.abs(v * 100) >= 10 ? Math.round(Math.abs(v * 100)) : Math.abs(v * 100).toFixed(1)}%`;

const mult = (vr: number) => {
  const m = Math.exp(vr);
  return m >= 10 ? "10배 넘게" : `${m.toFixed(1)}배로`;
};

function investor(name: string, streak: number | null | undefined, sum5: number | null | undefined, sign: 1 | -1 | 0): string | null {
  let dir = 0;
  let fact: string;
  if (streak != null && Math.abs(streak) >= 2) {
    dir = Math.sign(streak);
    fact = `${name}이 ${Math.abs(streak)}일째 ${streak > 0 ? "사고" : "팔고"} 있`;
    if (dir > 0 && sign > 0) return `${fact}는 점을 좋게 봤어요`;
    if (dir < 0 && sign < 0) return `${fact}는 점을 안 좋게 봤어요`;
    return `${fact}어요`;
  }
  if (sum5 != null && sum5 !== 0) {
    dir = Math.sign(sum5);
    fact = `최근 5일 ${name}은 ${sum5 > 0 ? "사들이는" : "파는"} 쪽이`;
    if (dir > 0 && sign > 0) return `${fact}라 좋게 봤어요`;
    if (dir < 0 && sign < 0) return `${fact}라 안 좋게 봤어요`;
    return `${fact}에요`;
  }
  return null;
}

/**
 * 주제 하나 → 문장. sign: 이 주제가 점수를 올렸으면 +1, 내렸으면 -1 (0이면 사실만).
 * 사실(수치)과 모델이 그걸 어떻게 봤는지를 함께 말한다. 수치가 없으면 null.
 */
export function factSentence(theme: Theme, f: Facts, sign: 1 | -1 | 0 = 0): string | null {
  const good = sign > 0;
  const bad = sign < 0;
  switch (theme) {
    case "short": {
      if (f.reversal === 1) return good ? "크게 빠진 뒤 오늘 반등하는 모양이 나와 좋게 봤어요" : "크게 빠진 뒤 오늘 반등하는 모양이 나왔어요";
      const st = f.streak;
      if (st != null && Math.abs(st) >= 3) {
        const what = `${Math.abs(st)}일 연속 ${st > 0 ? "올랐" : "내렸"}`;
        if (st > 0 && bad) return `${what}는데, 단기적으로 쉬어갈 수 있다고 봤어요`;
        if (st < 0 && good) return `${what}는데, 반등할 여지가 있다고 봤어요`;
        return `${what}어요`;
      }
      const r5 = f.ret_5;
      if (r5 == null) return null;
      if (Math.abs(r5) < 0.01) return "최근 5일은 거의 제자리예요";
      const what = `최근 5일 동안 ${pct(r5)} ${r5 > 0 ? "올랐" : "빠졌"}`;
      if (r5 > 0 && bad) return `${what}는데, 단기적으로 쉬어갈 수 있다고 봤어요`;
      if (r5 < 0 && good) return `${what}는데, 반등할 여지가 있다고 봤어요`;
      if (r5 > 0 && good) return `${what}고, 힘이 붙었다고 봤어요`;
      if (r5 < 0 && bad) return `${what}고, 힘이 약하다고 봤어요`;
      return `${what}어요`;
    }
    case "trend": {
      const r = f.ret_20;
      if (r == null) return null;
      if (Math.abs(r) < 0.03) return "최근 한 달은 거의 제자리예요";
      const what = `최근 한 달 동안 ${pct(r)} ${r > 0 ? "올랐" : "빠졌"}`;
      if (r > 0 && bad) return `${what}는데, 많이 오른 만큼 부담이 있다고 봤어요`;
      if (r < 0 && good) return `${what}는데, 많이 빠진 만큼 되돌림이 나올 수 있다고 봤어요`;
      if (r > 0 && good) return `${what}고, 오르는 흐름이 이어질 수 있다고 봤어요`;
      if (r < 0 && bad) return `${what}고, 내리는 흐름이 이어질 수 있다고 봤어요`;
      return `${what}어요`;
    }
    case "heat": {
      if (f.rsi14 == null) return null;
      const r = Math.round(f.rsi14);
      if (r >= 70) return bad ? `단기 과열 신호(RSI ${r})가 부담이라고 봤어요` : `단기 과열 신호가 있어요(RSI ${r})`;
      if (r <= 30) return good ? `많이 눌린 상태(RSI ${r})라 반등 여지가 있다고 봤어요` : `많이 눌린 상태예요(RSI ${r})`;
      return `과열도 침체도 아닌 상태예요(RSI ${r})`;
    }
    case "volume": {
      if (f.value_ratio == null) return null;
      const m = Math.exp(f.value_ratio);
      if (m >= 1.5) {
        const what = `오늘 거래가 평소의 ${mult(f.value_ratio)} 붙었`;
        if (good) return `${what}는데, 관심이 몰린 걸 좋게 봤어요`;
        if (bad) return `${what}는데, 갑자기 몰린 거래라 조심스럽게 봤어요`;
        return `${what}어요`;
      }
      if (m <= 0.7) return `거래가 평소보다 한산해요(평소의 ${m.toFixed(1)}배)`;
      return "거래량은 평소 수준이에요";
    }
    case "volatility": {
      if (f.vol20 == null) return null;
      const v = `±${(f.vol20 * 100).toFixed(1)}%`;
      const calm = f.vol20_rk != null && f.vol20_rk <= 0.4;
      const wild = f.vol20_rk != null && f.vol20_rk >= 0.7;
      if (good && calm) return `하루 ${v} 정도로 차분하게 움직여서 안정적인 편이라고 봤어요`;
      if (bad && wild) return `하루 ${v}씩 크게 출렁여서 위험이 크다고 봤어요`;
      return `하루에 보통 ${v}씩 움직이는 종목이에요`;
    }
    case "foreign":
      return investor("외국인", f.frg_streak, f.frg_sum5_cap, sign);
    case "inst":
      return investor("기관", f.inst_streak, f.inst_sum5_cap, sign);
    case "indiv":
      return investor("개인", f.ind_streak, f.ind_sum5_cap, sign);
    case "size": {
      if (f.log_mktcap_rk == null) return null;
      if (f.log_mktcap_rk >= 0.7) return good ? "대형주라 안정적인 편이라고 봤어요" : "대형주예요";
      if (f.log_mktcap_rk <= 0.3) return bad ? "덩치가 작은 종목이라 출렁임이 클 수 있다고 봤어요" : "덩치가 작은 종목이에요";
      return "중간 크기 종목이에요";
    }
    case "unusual":
      if (f.anomaly_stat == null) return null;
      if (f.anomaly_stat >= 3) return bad ? "평소와 다른 거래가 있어서 조심스럽게 봤어요" : "평소와 다른 거래가 있었어요";
      return "거래 모습은 평소와 비슷해요";
  }
}

export interface Explanation {
  headline: string; // "좋은 편이에요" 등
  reason: string | null; // 이유 문장들
  odds: string | null; // "100번 중 56번 …"
  recent?: string | null; // 최근 실제 성적 한 줄 (API가 붙임)
}

const MIN_EFFECT = 0.005; // 이보다 작은 주제 기여는 이유로 쓰지 않음 (로짓)

/**
 * g: 1 상위 / -1 주의 / 0 보통, sums: 주제별 기여(THEMES 순서), facts: 수치, med: '다른 종목보다 나을' 보정 확률(없으면 null)
 */
export function explain(g: 1 | -1 | 0, sums: number[] | undefined, facts: Facts | undefined, med: number | null): Explanation {
  const headline = g === 1 ? "좋은 편이에요" : g === -1 ? "조심하는 게 좋아요" : "뚜렷한 신호는 없어요";
  let reason: string | null = null;
  if (sums && facts) {
    const ranked = THEMES.map((t, i) => ({ t, v: sums[i] ?? 0 }));
    /** 이 방향(+1 올림 / -1 내림)으로 크게 움직인 주제부터, '왜 그렇게 봤는지'가 들어간 문장만 n개 */
    const judged = (dir: 1 | -1, n: number): string[] => {
      const list = ranked.filter((x) => x.v * dir > MIN_EFFECT).sort((a, b) => b.v * dir - a.v * dir);
      const out: string[] = [];
      const used = new Set<Theme>();
      for (const x of list) {
        if (out.length >= n || used.has(x.t)) continue;
        // 대형주 + 차분함이 둘 다 올렸으면 한 문장으로
        const pair = x.t === "size" ? "volatility" : x.t === "volatility" ? "size" : null;
        const other = pair ? list.find((y) => y.t === pair) : undefined;
        if (dir > 0 && other && (facts.log_mktcap_rk ?? 0) >= 0.7 && (facts.vol20_rk ?? 1) <= 0.4 && facts.vol20 != null) {
          out.push(`대형주이고 하루 ±${(facts.vol20 * 100).toFixed(1)}% 정도로 차분하게 움직여서 안정적인 편이라고 봤어요`);
          used.add("size").add("volatility");
          continue;
        }
        const s = factSentence(x.t, facts, dir);
        used.add(x.t);
        if (s && s.endsWith("봤어요")) out.push(s);
      }
      return out;
    };
    if (g !== 0) {
      const lines = judged(g, 2);
      if (lines.length) reason = `${lines.join(". ")}.`;
    } else {
      const [p] = judged(1, 1);
      const [n] = judged(-1, 1);
      if (p && n) reason = `좋게 본 점과 걸리는 점이 섞여 있어요. ${p}. 반면 ${n}.`;
      else if (p || n) reason = `${p ?? n}.`;
    }
  }
  let odds: string | null = null;
  if (med != null) {
    const k = Math.min(95, Math.max(5, Math.round(med * 100)));
    odds =
      g === 1
        ? `과거에 점수가 비슷했던 종목들은 5거래일 뒤 전체 종목 중 위쪽 절반에 든 경우가 100번 중 ${k}번이었어요 (아무 종목이나 고르면 50번).`
        : g === -1
          ? `과거에 점수가 비슷했던 종목들은 5거래일 뒤 전체 종목 중 위쪽 절반에 든 경우가 100번 중 ${k}번뿐이었어요 (아무 종목이나 고르면 50번).`
          : `과거에 점수가 비슷했던 종목들은 5거래일 뒤 전체 종목 중 위쪽 절반에 든 경우가 100번 중 ${k}번 정도였어요 (아무 종목이나 고르면 50번).`;
    // '다른 종목보다 나았어요'가 무슨 뜻인지 모르겠다 (2026-12-16) → 그날 중간 종목보다 낫다 = 위쪽 절반에 든다로
  }
  return { headline, reason, odds };
}

/** 최근 성적 (lib/krx/snapshot.ts MlRecent와 같은 모양 — 여기서는 필요한 값만) */
export interface RecentPerf {
  from: string;
  to: string;
  days: number;
  top: number;
  bottom: number;
}

const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(1)}%`;
const mdOf = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6))}`;

/** '최근 성적' 한 줄 — 잘 맞을 때도 틀릴 때도 그대로. 3번 미만이면 없음 */
export function recentLine(g: 1 | -1 | 0, r: RecentPerf | null | undefined): string | null {
  if (!r || r.days < 3) return null;
  const when = `최근 ${mdOf(r.from)}~${mdOf(r.to)}에`;
  if (g === 1) return `${when} ML이 좋게 본 종목들은 5일 뒤 평균보다 ${signed(r.top)}였어요.${r.top < 0 ? " 요즘은 잘 안 맞고 있어요." : ""}`;
  if (g === -1) return `${when} ML이 조심하라고 한 종목들은 5일 뒤 평균보다 ${signed(r.bottom)}였어요.${r.bottom > 0 ? " 요즘은 잘 안 맞고 있어요." : ""}`;
  return `${when} ML 상위 종목은 5일 뒤 평균보다 ${signed(r.top)}, 주의 종목은 ${signed(r.bottom)}였어요.`;
}

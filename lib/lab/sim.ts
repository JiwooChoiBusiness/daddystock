// 한 종목에 전략 입히기: 살 때 식이 맞은 날 → 사고, 팔 때 식·손절·익절·최대 보유일 중 먼저 오는 것에 팜. 한 번에 한 번만 들고 있음(전액)
import { Evaluator, FormulaError, parse, type Bars, type PosState } from "./formula";

export interface Rule {
  buy: string;
  sell: string | null;
  /** 살 때: 신호 다음 날 시가 / 신호 날 종가 */
  entry: "nextOpen" | "close";
  /** 팔 때 식이 맞으면: 다음 날 시가 / 그날 종가 */
  exit: "nextOpen" | "close";
  stopLossPct: number | null;
  takeProfitPct: number | null;
  maxHoldDays: number | null;
}

export const DEFAULT_RULE: Omit<Rule, "buy"> = { sell: null, entry: "nextOpen", exit: "nextOpen", stopLossPct: null, takeProfitPct: null, maxHoldDays: null };
export const COST_PCT = 0.25; // 왕복 수수료+세금

export interface SimTrade {
  entryDd: string;
  entry: number;
  exitDd: string | null;
  exit: number; // 보유 중이면 마지막 종가
  retPct: number;
  days: number;
  reason: "규칙" | "손절" | "익절" | "기간" | "보유 중";
}

export interface SimStats {
  trades: number; // 끝난 거래
  wins: number;
  winRate: number;
  avgRet: number;
  best: number;
  worst: number;
  totalRet: number; // 전략 (보유 중이면 마지막 종가로 평가)
  holdRet: number; // 그냥 들고 있었으면
  mdd: number;
  exposure: number; // 들고 있던 날 비율 %
  holding: boolean;
  signalToday: boolean; // 마지막 날 살 신호 (다음 날 시가에 살 차례)
  sellToday: boolean;
}

export interface SimResult {
  from: string;
  to: string;
  trades: SimTrade[];
  stats: SimStats;
  /** 계좌 곡선: 날짜, 전략, 그냥 보유 (시작 = 1) */
  equity: [string, number, number][];
}

/** 식 확인 (틀리면 FormulaError) */
export function checkRule(r: Rule): void {
  parse(r.buy);
  if (r.sell) parse(r.sell, { allowPos: true });
  if (!r.sell && !r.stopLossPct && !r.takeProfitPct && !r.maxHoldDays) throw new FormulaError("언제 팔지 정해야 해요 (팔 때 조건·손절·익절·보유 기간 중 하나)");
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** start = 사고팔기 시작하는 위치 (그 전은 지표 준비 구간) */
export function simulate(bars: Bars, rule: Rule, start: number, ev = new Evaluator(bars)): SimResult {
  const n = bars.close.length;
  start = Math.max(1, Math.min(start, n - 1));
  const buy = ev.compile(parse(rule.buy));
  const sell = rule.sell ? ev.compile(parse(rule.sell, { allowPos: true })) : null;
  const truth = (v: number) => v === v && v !== 0;
  const cost = 1 - COST_PCT / 100;
  const { open: O, high: H, low: L, close: Cl, dates } = bars;

  const trades: SimTrade[] = [];
  const equity: [string, number, number][] = [];
  let eq = 1; // 현금 기준 (들고 있으면 산 시점 금액)
  type Pos = PosState & { idx: number; dd: string; firstCheck: number };
  let pos = null as Pos | null; // close()/enter() 안에서 바뀜
  let pendingBuy = false;
  let pendingSell = false;
  let held = 0;

  const close = (t: number, price: number, reason: SimTrade["reason"]) => {
    const p = pos!;
    const ret = (price / p.entry) * cost - 1;
    eq *= 1 + ret;
    trades.push({ entryDd: p.dd, entry: p.entry, exitDd: dates[t], exit: price, retPct: r2(ret * 100), days: t - p.idx + (rule.entry === "nextOpen" ? 1 : 0), reason });
    pos = null;
    pendingSell = false;
  };
  const enter = (t: number, price: number, firstCheck: number) => {
    pos = { entry: price, held: 0, peak: price, idx: t, dd: dates[t], firstCheck };
  };

  for (let t = start; t < n; t++) {
    let exitedAtClose = false;
    // 1) 어제 팔 신호 → 오늘 시가
    if (pos && pendingSell) close(t, O[t], "규칙");
    // 2) 어제 살 신호 → 오늘 시가
    if (!pos && pendingBuy && O[t] > 0) enter(t, O[t], t);
    pendingBuy = false;
    // 3) 장중 손절·익절 (같은 날 둘 다면 손절 먼저)
    if (pos && t >= pos.firstCheck) {
      const p = pos as PosState & { idx: number };
      const sl = rule.stopLossPct ? p.entry * (1 - rule.stopLossPct / 100) : null;
      const tp = rule.takeProfitPct ? p.entry * (1 + rule.takeProfitPct / 100) : null;
      const gapOk = t > p.idx; // 산 날 시가 갭은 이미 산 값
      if (sl != null && L[t] <= sl) close(t, gapOk && O[t] < sl ? O[t] : sl, "손절");
      else if (tp != null && H[t] >= tp) close(t, gapOk && O[t] > tp ? O[t] : tp, "익절");
    }
    // 4) 종가: 보유 일수·팔 때 식
    if (pos) {
      const p = pos as PosState & { idx: number };
      p.held = t - p.idx + (rule.entry === "nextOpen" ? 1 : 0);
      p.peak = Math.max(p.peak, Cl[t]);
      const canCheck = rule.entry === "nextOpen" || t > p.idx;
      if (canCheck && rule.maxHoldDays && p.held >= rule.maxHoldDays) {
        close(t, Cl[t], "기간");
        exitedAtClose = true;
      } else if (canCheck && sell && truth(sell(t, p))) {
        if (rule.exit === "close") {
          close(t, Cl[t], "규칙");
          exitedAtClose = true;
        } else pendingSell = true;
      }
    }
    // 5) 종가: 살 신호
    if (!pos && !exitedAtClose && truth(buy(t))) {
      if (rule.entry === "close") enter(t, Cl[t], t + 1);
      else pendingBuy = true;
    }
    if (pos) held++;
    const p = pos as (PosState & { idx: number }) | null;
    equity.push([dates[t], p ? eq * (Cl[t] / p.entry) : eq, Cl[t] / Cl[start]]);
  }

  let holding = false;
  if (pos) {
    const p = pos as PosState & { idx: number; dd: string };
    holding = true;
    trades.push({ entryDd: p.dd, entry: p.entry, exitDd: null, exit: Cl[n - 1], retPct: r2(((Cl[n - 1] / p.entry) * cost - 1) * 100), days: p.held, reason: "보유 중" });
  }
  const done = trades.filter((x) => x.reason !== "보유 중");
  const rets = done.map((x) => x.retPct);
  let peak = 0;
  let mdd = 0;
  for (const [, v] of equity) {
    peak = Math.max(peak, v);
    mdd = Math.min(mdd, v / peak - 1);
  }
  const last = equity[equity.length - 1];
  return {
    from: dates[start],
    to: dates[n - 1],
    trades: trades.reverse(),
    equity,
    stats: {
      trades: done.length,
      wins: rets.filter((v) => v > 0).length,
      winRate: done.length ? Math.round((rets.filter((v) => v > 0).length / done.length) * 1000) / 10 : 0,
      avgRet: done.length ? r2(rets.reduce((a, b) => a + b, 0) / done.length) : 0,
      best: done.length ? Math.max(...rets) : 0,
      worst: done.length ? Math.min(...rets) : 0,
      totalRet: r2(((last?.[1] ?? 1) - 1) * 100),
      holdRet: r2(((last?.[2] ?? 1) - 1) * 100),
      mdd: r2(mdd * 100),
      exposure: Math.round((held / Math.max(1, n - start)) * 100),
      holding,
      signalToday: pendingBuy,
      sellToday: pendingSell,
    },
  };
}

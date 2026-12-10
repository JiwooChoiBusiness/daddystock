// 전략 계산식 — AI가 말을 이 식으로 바꾸고, 우리 엔진이 직접 읽어 계산한다 (AI가 쓴 코드를 실행하지 않음).
// 예: cross_up(ma(5), ma(20)) and value >= 50 / 팔 때: close < ma(20) or profit_pct <= -5
export type BinOp = "+" | "-" | "*" | "/" | ">" | ">=" | "<" | "<=" | "==" | "!=" | "and" | "or";
export type Node =
  | { k: "num"; v: number }
  | { k: "var"; name: string }
  | { k: "call"; fn: string; args: Node[] }
  | { k: "not"; a: Node }
  | { k: "neg"; a: Node }
  | { k: "bin"; op: BinOp; a: Node; b: Node };

export class FormulaError extends Error {}

/** 일봉에서 바로 나오는 값 */
export const BAR_VARS: Record<string, string> = {
  open: "시가",
  high: "고가",
  low: "저가",
  close: "종가",
  volume: "거래량",
  value: "거래대금(억)",
  change: "등락률(%)",
  foreign: "외국인 순매수(억)",
  inst: "기관 순매수(억)",
  indiv: "개인 순매수(억)",
  kospi: "코스피",
  kosdaq: "코스닥",
  kospi_change: "코스피 등락률(%)",
  kosdaq_change: "코스닥 등락률(%)",
  month: "월",
  day: "날짜(일)",
  weekday: "요일(1=월)",
  first_day_of_month: "매달 첫 거래일",
  last_day_of_month: "매달 마지막 거래일",
};
/** 들고 있을 때만 있는 값 (팔 때 식에서만) */
export const POS_VARS: Record<string, string> = {
  profit_pct: "산 뒤 수익률(%)",
  held_days: "보유 일수",
  peak: "산 뒤 최고 종가",
  entry_price: "산 가격",
};
export const FLOW_VARS = new Set(["foreign", "inst", "indiv"]);
export const INDEX_VARS = new Set(["kospi", "kosdaq", "kospi_change", "kosdaq_change"]);

const FN_ARGS: Record<string, [number, number]> = {
  ma: [1, 2],
  ema: [1, 2],
  rsi: [0, 2],
  highest: [2, 2],
  lowest: [2, 2],
  prev: [1, 2],
  sum: [2, 2],
  std: [2, 2],
  roc: [1, 2],
  streak: [1, 1],
  count: [2, 2],
  cross_up: [2, 2],
  cross_down: [2, 2],
  abs: [1, 1],
  min: [2, 2],
  max: [2, 2],
  bb_upper: [1, 2],
  bb_lower: [1, 2],
  macd: [0, 0],
  macd_signal: [0, 0],
  atr: [0, 1],
};
const MAX_WINDOW = 500;
const MAX_NODES = 150;

// ───────── 읽기 (토큰 → 트리) ─────────
type Tok = { t: "num"; v: number } | { t: "id"; v: string } | { t: "op"; v: string };
function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([A-Za-z_][A-Za-z0-9_]*)|(>=|<=|==|!=|&&|\|\||[-+*/(),<>!=&|]))/y;
  let i = 0;
  const s = src.trim();
  while (i < s.length) {
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m || m[0].length === 0) throw new FormulaError(`읽을 수 없는 글자: "${s.slice(i, i + 8)}"`);
    i = re.lastIndex;
    if (m[1] != null) out.push({ t: "num", v: Number(m[1]) });
    else if (m[2] != null) {
      const w = m[2].toLowerCase();
      if (w === "and" || w === "or" || w === "not") out.push({ t: "op", v: w });
      else out.push({ t: "id", v: w });
    } else {
      const o = m[3];
      out.push({ t: "op", v: o === "&&" || o === "&" ? "and" : o === "||" || o === "|" ? "or" : o === "!" ? "not" : o === "=" ? "==" : o });
    }
    while (i < s.length && /\s/.test(s[i])) i++;
  }
  return out;
}

export function parse(src: string, opts: { allowPos?: boolean } = {}): Node {
  if (!src || !src.trim()) throw new FormulaError("식이 비어 있어요");
  if (src.length > 500) throw new FormulaError("식이 너무 길어요");
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const eat = (v: string) => {
    if (!isOp(v)) throw new FormulaError(`'${v}'가 있어야 해요`);
    p++;
  };
  const or = (): Node => {
    let a = and();
    while (isOp("or")) {
      p++;
      a = { k: "bin", op: "or", a, b: and() };
    }
    return a;
  };
  const and = (): Node => {
    let a = not();
    while (isOp("and")) {
      p++;
      a = { k: "bin", op: "and", a, b: not() };
    }
    return a;
  };
  const not = (): Node => {
    if (isOp("not")) {
      p++;
      return { k: "not", a: not() };
    }
    return cmp();
  };
  const CMP = [">=", "<=", "==", "!=", ">", "<"];
  const cmp = (): Node => {
    const a = add();
    const t = peek();
    if (t?.t === "op" && CMP.includes(t.v)) {
      p++;
      return { k: "bin", op: t.v as BinOp, a, b: add() };
    }
    return a;
  };
  const add = (): Node => {
    let a = mul();
    while (isOp("+") || isOp("-")) {
      const op = (toks[p++] as { v: string }).v as BinOp;
      a = { k: "bin", op, a, b: mul() };
    }
    return a;
  };
  const mul = (): Node => {
    let a = unary();
    while (isOp("*") || isOp("/")) {
      const op = (toks[p++] as { v: string }).v as BinOp;
      a = { k: "bin", op, a, b: unary() };
    }
    return a;
  };
  const unary = (): Node => {
    if (isOp("-")) {
      p++;
      const a = unary();
      return a.k === "num" ? { k: "num", v: -a.v } : { k: "neg", a };
    }
    if (isOp("+")) {
      p++;
      return unary();
    }
    return primary();
  };
  const primary = (): Node => {
    const t = peek();
    if (!t) throw new FormulaError("식이 중간에 끝났어요");
    if (t.t === "num") {
      p++;
      return { k: "num", v: t.v };
    }
    if (t.t === "op" && t.v === "(") {
      p++;
      const e = or();
      eat(")");
      return e;
    }
    if (t.t === "id") {
      p++;
      if (isOp("(")) {
        p++;
        const args: Node[] = [];
        if (!isOp(")")) {
          args.push(or());
          while (isOp(",")) {
            p++;
            args.push(or());
          }
        }
        eat(")");
        return { k: "call", fn: t.v, args };
      }
      if (t.v === "true") return { k: "num", v: 1 };
      if (t.v === "false") return { k: "num", v: 0 };
      return { k: "var", name: t.v };
    }
    throw new FormulaError(`'${t.v}' 자리가 이상해요`);
  };
  const tree = or();
  if (p < toks.length) throw new FormulaError(`'${(toks[p] as { v: unknown }).v}' 뒤를 읽지 못했어요`);
  const norm = normalize(tree, !!opts.allowPos);
  if (countNodes(norm) > MAX_NODES) throw new FormulaError("식이 너무 복잡해요");
  return norm;
}

const C = (name: string): Node => ({ k: "var", name });
const N = (v: number): Node => ({ k: "num", v });

function windowArg(n: Node, fn: string): number {
  if (n.k !== "num" || !Number.isInteger(n.v) || n.v < 1 || n.v > MAX_WINDOW) throw new FormulaError(`${fn}()의 기간은 1~${MAX_WINDOW} 사이 정수여야 해요`);
  return n.v;
}

/** 기본값 채우고 이름 확인 → ma(20) 은 ma(close, 20) 으로 */
function normalize(n: Node, allowPos: boolean): Node {
  switch (n.k) {
    case "num":
      return n;
    case "var":
      if (BAR_VARS[n.name]) return n;
      if (POS_VARS[n.name]) {
        if (!allowPos) throw new FormulaError(`'${n.name}'(보유 중 값)은 팔 때 식에서만 써요`);
        return n;
      }
      throw new FormulaError(`모르는 이름: ${n.name}`);
    case "not":
      return { k: "not", a: normalize(n.a, allowPos) };
    case "neg":
      return { k: "neg", a: normalize(n.a, allowPos) };
    case "bin":
      return { k: "bin", op: n.op, a: normalize(n.a, allowPos), b: normalize(n.b, allowPos) };
    case "call": {
      const spec = FN_ARGS[n.fn];
      if (!spec) throw new FormulaError(`모르는 함수: ${n.fn}()`);
      const [lo, hi] = spec;
      if (n.args.length < lo || n.args.length > hi) throw new FormulaError(`${n.fn}()에 넣는 값 개수가 틀렸어요`);
      const a = n.args.map((x) => normalize(x, allowPos));
      let args: Node[];
      switch (n.fn) {
        case "ma":
        case "ema":
          args = a.length === 1 ? [C("close"), N(windowArg(a[0], n.fn))] : [a[0], N(windowArg(a[1], n.fn))];
          break;
        case "rsi":
          args = a.length === 0 ? [C("close"), N(14)] : a.length === 1 ? [C("close"), N(windowArg(a[0], n.fn))] : [a[0], N(windowArg(a[1], n.fn))];
          break;
        case "roc":
          args = a.length === 1 ? [C("close"), N(windowArg(a[0], n.fn))] : [a[0], N(windowArg(a[1], n.fn))];
          break;
        case "prev":
          args = [a[0], N(a.length === 2 ? windowArg(a[1], n.fn) : 1)];
          break;
        case "highest":
        case "lowest":
        case "sum":
        case "std":
        case "count":
          args = [a[0], N(windowArg(a[1], n.fn))];
          break;
        case "bb_upper":
        case "bb_lower": {
          const k = a.length === 2 ? a[1] : N(2);
          if (k.k !== "num" || !(k.v > 0 && k.v <= 5)) throw new FormulaError("볼린저 배수는 0~5 사이 숫자예요");
          args = [N(windowArg(a[0], n.fn)), k];
          break;
        }
        case "atr":
          args = [N(a.length ? windowArg(a[0], n.fn) : 14)];
          break;
        default:
          args = a;
      }
      const out: Node = { k: "call", fn: n.fn, args };
      // 보유 중 값은 한 점씩 계산되는 함수(abs·min·max) 안에서만
      if (!["abs", "min", "max"].includes(n.fn) && args.some(usesPos)) throw new FormulaError(`${n.fn}() 안에는 보유 중 값(수익률 등)을 못 넣어요`);
      return out;
    }
  }
}

function countNodes(n: Node): number {
  switch (n.k) {
    case "num":
    case "var":
      return 1;
    case "not":
    case "neg":
      return 1 + countNodes(n.a);
    case "bin":
      return 1 + countNodes(n.a) + countNodes(n.b);
    case "call":
      return 1 + n.args.reduce((s, x) => s + countNodes(x), 0);
  }
}

export function usesPos(n: Node): boolean {
  switch (n.k) {
    case "num":
      return false;
    case "var":
      return !!POS_VARS[n.name];
    case "not":
    case "neg":
      return usesPos(n.a);
    case "bin":
      return usesPos(n.a) || usesPos(n.b);
    case "call":
      return n.args.some(usesPos);
  }
}

/** 식에 쓰인 이름들 (수급·지수 데이터를 불러올지 정할 때) */
export function varsOf(n: Node, out = new Set<string>()): Set<string> {
  if (n.k === "var") out.add(n.name);
  else if (n.k === "not" || n.k === "neg") varsOf(n.a, out);
  else if (n.k === "bin") {
    varsOf(n.a, out);
    varsOf(n.b, out);
  }
  else if (n.k === "call") {
    n.args.forEach((x) => varsOf(x, out));
    if (n.fn === "atr" || n.fn === "bb_upper" || n.fn === "bb_lower" || n.fn === "macd" || n.fn === "macd_signal") out.add("close");
  }
  return out;
}

/** 지표가 자리 잡는 데 필요한 날 수 (대략) */
export function lookback(n: Node): number {
  switch (n.k) {
    case "num":
    case "var":
      return 0;
    case "not":
    case "neg":
      return lookback(n.a);
    case "bin":
      return Math.max(lookback(n.a), lookback(n.b));
    case "call": {
      const inner = Math.max(0, ...n.args.map(lookback));
      const w = n.fn === "macd" || n.fn === "macd_signal" ? 35 : n.fn === "streak" ? 20 : n.fn === "cross_up" || n.fn === "cross_down" ? 1 : n.fn === "bb_upper" || n.fn === "bb_lower" || n.fn === "atr" ? (n.args[0] as { v: number }).v : n.args[1]?.k === "num" ? n.args[1].v : 0;
      return inner + w;
    }
  }
}

/** 차트에 함께 그릴 이평선 (종가 기준 ma/ema) */
export function maLinesOf(n: Node, out = new Map<string, { kind: "ma" | "ema"; n: number }>()): Map<string, { kind: "ma" | "ema"; n: number }> {
  if (n.k === "call") {
    if ((n.fn === "ma" || n.fn === "ema") && n.args[0].k === "var" && n.args[0].name === "close") {
      const w = (n.args[1] as { v: number }).v;
      out.set(`${n.fn}${w}`, { kind: n.fn, n: w });
    }
    n.args.forEach((x) => maLinesOf(x, out));
  } else if (n.k === "bin") {
    maLinesOf(n.a, out);
    maLinesOf(n.b, out);
  }
  else if (n.k === "not" || n.k === "neg") maLinesOf(n.a, out);
  return out;
}

// ───────── 계산 ─────────
export interface Bars {
  dates: string[]; // YYYYMMDD
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
  value: number[]; // 억원
  foreign?: number[]; // 억원 (없는 날 NaN)
  inst?: number[];
  indiv?: number[];
  kospi?: number[];
  kosdaq?: number[];
}

export interface PosState {
  entry: number;
  held: number;
  peak: number;
}

type Arr = Float64Array;
const truth = (v: number) => v === v && v !== 0;

export class Evaluator {
  private memo = new Map<string, Arr>();
  readonly n: number;
  constructor(readonly bars: Bars) {
    this.n = bars.close.length;
  }

  /** 식 → (t, 보유 상태) → 값. 보유 상태가 없는 부분은 한 번에 계산해 둠 */
  compile(node: Node): (t: number, pos?: PosState) => number {
    if (!usesPos(node)) {
      const s = this.series(node);
      return (t) => s[t];
    }
    switch (node.k) {
      case "var": {
        const name = node.name;
        return (t, p) => {
          if (!p) return NaN;
          if (name === "profit_pct") return (this.bars.close[t] / p.entry - 1) * 100;
          if (name === "held_days") return p.held;
          if (name === "peak") return p.peak;
          return p.entry;
        };
      }
      case "neg": {
        const a = this.compile(node.a);
        return (t, p) => -a(t, p);
      }
      case "not": {
        const a = this.compile(node.a);
        return (t, p) => {
          const v = a(t, p);
          return v !== v ? NaN : v === 0 ? 1 : 0;
        };
      }
      case "bin": {
        const a = this.compile(node.a);
        const b = this.compile(node.b);
        const f = binFn(node.op);
        return (t, p) => f(a(t, p), b(t, p));
      }
      case "call": {
        const xs = node.args.map((x) => this.compile(x));
        if (node.fn === "abs") return (t, p) => Math.abs(xs[0](t, p));
        if (node.fn === "min") return (t, p) => Math.min(xs[0](t, p), xs[1](t, p));
        if (node.fn === "max") return (t, p) => Math.max(xs[0](t, p), xs[1](t, p));
        throw new FormulaError(`${node.fn}() 안에는 보유 중 값을 못 넣어요`);
      }
      default:
        return () => NaN;
    }
  }

  series(node: Node): Arr {
    const key = JSON.stringify(node);
    const hit = this.memo.get(key);
    if (hit) return hit;
    const s = this.calc(node);
    this.memo.set(key, s);
    return s;
  }

  private filled(v: number): Arr {
    return new Float64Array(this.n).fill(v);
  }

  private raw(name: string): Arr {
    const b = this.bars;
    const n = this.n;
    const from = (xs?: number[]) => (xs ? Float64Array.from(xs, (v) => (v == null ? NaN : v)) : this.filled(NaN));
    switch (name) {
      case "change": {
        const out = this.filled(NaN);
        for (let t = 1; t < n; t++) out[t] = (b.close[t] / b.close[t - 1] - 1) * 100;
        return out;
      }
      case "kospi_change":
      case "kosdaq_change": {
        const x = name === "kospi_change" ? b.kospi : b.kosdaq;
        const out = this.filled(NaN);
        if (x) for (let t = 1; t < n; t++) out[t] = (x[t] / x[t - 1] - 1) * 100;
        return out;
      }
      case "month":
        return Float64Array.from(b.dates, (d) => Number(d.slice(4, 6)));
      case "day":
        return Float64Array.from(b.dates, (d) => Number(d.slice(6, 8)));
      case "weekday":
        return Float64Array.from(b.dates, (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))).getUTCDay());
      case "first_day_of_month":
        return Float64Array.from(b.dates, (d, t) => (t === 0 ? NaN : d.slice(0, 6) !== b.dates[t - 1].slice(0, 6) ? 1 : 0));
      case "last_day_of_month":
        return Float64Array.from(b.dates, (d, t) => (t === n - 1 ? NaN : d.slice(0, 6) !== b.dates[t + 1].slice(0, 6) ? 1 : 0));
      default:
        return from((b as unknown as Record<string, number[] | undefined>)[name]);
    }
  }

  private calc(node: Node): Arr {
    const n = this.n;
    switch (node.k) {
      case "num":
        return this.filled(node.v);
      case "var":
        return this.raw(node.name);
      case "neg":
        return this.series(node.a).map((v) => -v);
      case "not":
        return this.series(node.a).map((v) => (v !== v ? NaN : v === 0 ? 1 : 0));
      case "bin": {
        const a = this.series(node.a);
        const b = this.series(node.b);
        const f = binFn(node.op);
        const out = new Float64Array(n);
        for (let t = 0; t < n; t++) out[t] = f(a[t], b[t]);
        return out;
      }
      case "call":
        return this.call(node.fn, node.args);
    }
  }

  private call(fn: string, args: Node[]): Arr {
    const n = this.n;
    const w = (i: number) => (args[i] as { v: number }).v;
    const S = (i: number) => this.series(args[i]);
    switch (fn) {
      case "ma":
        return rollMean(S(0), w(1));
      case "ema":
        return ema(S(0), w(1));
      case "rsi":
        return rsi(S(0), w(1));
      case "highest":
        return rollExt(S(0), w(1), true);
      case "lowest":
        return rollExt(S(0), w(1), false);
      case "prev": {
        const x = S(0);
        const k = w(1);
        const out = new Float64Array(n).fill(NaN);
        for (let t = k; t < n; t++) out[t] = x[t - k];
        return out;
      }
      case "sum": {
        const m = rollMean(S(0), w(1));
        return m.map((v) => v * w(1));
      }
      case "std":
        return rollStd(S(0), w(1));
      case "roc": {
        const x = S(0);
        const k = w(1);
        const out = new Float64Array(n).fill(NaN);
        for (let t = k; t < n; t++) out[t] = (x[t] / x[t - k] - 1) * 100;
        return out;
      }
      case "streak": {
        const c = S(0);
        const out = new Float64Array(n);
        for (let t = 0; t < n; t++) out[t] = c[t] !== c[t] ? NaN : truth(c[t]) ? (t > 0 && out[t - 1] === out[t - 1] ? out[t - 1] : 0) + 1 : 0;
        return out;
      }
      case "count": {
        const c = S(0).map((v) => (v !== v ? NaN : truth(v) ? 1 : 0));
        return rollMean(c, w(1)).map((v) => Math.round(v * w(1)));
      }
      case "cross_up":
      case "cross_down": {
        const a = S(0);
        const b = S(1);
        const out = new Float64Array(n).fill(NaN);
        for (let t = 1; t < n; t++) {
          if ([a[t], b[t], a[t - 1], b[t - 1]].some((v) => v !== v)) continue;
          out[t] = fn === "cross_up" ? (a[t] > b[t] && a[t - 1] <= b[t - 1] ? 1 : 0) : a[t] < b[t] && a[t - 1] >= b[t - 1] ? 1 : 0;
        }
        return out;
      }
      case "abs":
        return S(0).map(Math.abs);
      case "min":
      case "max": {
        const a = S(0);
        const b = S(1);
        return a.map((v, t) => (fn === "min" ? Math.min(v, b[t]) : Math.max(v, b[t])));
      }
      case "bb_upper":
      case "bb_lower": {
        const c = this.raw("close");
        const m = rollMean(c, w(0));
        const sd = rollStd(c, w(0));
        const k = w(1);
        return m.map((v, t) => (fn === "bb_upper" ? v + k * sd[t] : v - k * sd[t]));
      }
      case "macd":
      case "macd_signal": {
        const c = this.raw("close");
        const e12 = ema(c, 12);
        const e26 = ema(c, 26);
        const line = e12.map((v, t) => v - e26[t]);
        return fn === "macd" ? line : ema(line, 9);
      }
      case "atr": {
        const b = this.bars;
        const tr = new Float64Array(n).fill(NaN);
        for (let t = 1; t < n; t++) tr[t] = Math.max(b.high[t] - b.low[t], Math.abs(b.high[t] - b.close[t - 1]), Math.abs(b.low[t] - b.close[t - 1]));
        return wilder(tr, w(0));
      }
    }
    throw new FormulaError(`모르는 함수: ${fn}()`);
  }
}

function binFn(op: BinOp): (a: number, b: number) => number {
  const nan = (a: number, b: number) => a !== a || b !== b;
  switch (op) {
    case "+":
      return (a, b) => a + b;
    case "-":
      return (a, b) => a - b;
    case "*":
      return (a, b) => a * b;
    case "/":
      return (a, b) => (b === 0 ? NaN : a / b);
    case ">":
      return (a, b) => (nan(a, b) ? NaN : a > b ? 1 : 0);
    case ">=":
      return (a, b) => (nan(a, b) ? NaN : a >= b ? 1 : 0);
    case "<":
      return (a, b) => (nan(a, b) ? NaN : a < b ? 1 : 0);
    case "<=":
      return (a, b) => (nan(a, b) ? NaN : a <= b ? 1 : 0);
    case "==":
      return (a, b) => (nan(a, b) ? NaN : Math.abs(a - b) < 1e-9 ? 1 : 0);
    case "!=":
      return (a, b) => (nan(a, b) ? NaN : Math.abs(a - b) >= 1e-9 ? 1 : 0);
    case "and":
      return (a, b) => (truth(a) && truth(b) ? 1 : 0);
    case "or":
      return (a, b) => (truth(a) || truth(b) ? 1 : 0);
  }
}

/** 구간 평균 (구간 안에 빈 값이 있으면 빈 값) */
function rollMean(x: Arr, k: number): Arr {
  const n = x.length;
  const out = new Float64Array(n).fill(NaN);
  let sum = 0;
  let bad = 0;
  for (let t = 0; t < n; t++) {
    if (x[t] !== x[t]) bad++;
    else sum += x[t];
    if (t >= k) {
      if (x[t - k] !== x[t - k]) bad--;
      else sum -= x[t - k];
    }
    if (t >= k - 1 && bad === 0) out[t] = sum / k;
  }
  return out;
}
function rollStd(x: Arr, k: number): Arr {
  const m = rollMean(x, k);
  const out = new Float64Array(x.length).fill(NaN);
  for (let t = k - 1; t < x.length; t++) {
    if (m[t] !== m[t]) continue;
    let s = 0;
    for (let i = t - k + 1; i <= t; i++) s += (x[i] - m[t]) ** 2;
    out[t] = Math.sqrt(s / k);
  }
  return out;
}
function rollExt(x: Arr, k: number, hi: boolean): Arr {
  const out = new Float64Array(x.length).fill(NaN);
  for (let t = k - 1; t < x.length; t++) {
    let v = hi ? -Infinity : Infinity;
    let ok = true;
    for (let i = t - k + 1; i <= t; i++) {
      if (x[i] !== x[i]) {
        ok = false;
        break;
      }
      v = hi ? Math.max(v, x[i]) : Math.min(v, x[i]);
    }
    if (ok) out[t] = v;
  }
  return out;
}
function ema(x: Arr, k: number): Arr {
  const out = new Float64Array(x.length).fill(NaN);
  const a = 2 / (k + 1);
  let prev = NaN;
  let start = 0;
  for (let t = 0; t < x.length; t++) {
    if (x[t] !== x[t]) {
      prev = NaN;
      start = t + 1;
      continue;
    }
    if (prev !== prev) {
      if (t - start + 1 < k) continue;
      let s = 0;
      for (let i = t - k + 1; i <= t; i++) s += x[i];
      prev = s / k;
    } else prev = a * x[t] + (1 - a) * prev;
    out[t] = prev;
  }
  return out;
}
/** Wilder 평활 (RSI·ATR) */
function wilder(x: Arr, k: number): Arr {
  const out = new Float64Array(x.length).fill(NaN);
  let prev = NaN;
  let cnt = 0;
  let sum = 0;
  for (let t = 0; t < x.length; t++) {
    if (x[t] !== x[t]) continue;
    if (prev !== prev) {
      sum += x[t];
      if (++cnt === k) prev = sum / k;
      else continue;
    } else prev = (prev * (k - 1) + x[t]) / k;
    out[t] = prev;
  }
  return out;
}
function rsi(x: Arr, k: number): Arr {
  const n = x.length;
  const up = new Float64Array(n).fill(NaN);
  const dn = new Float64Array(n).fill(NaN);
  for (let t = 1; t < n; t++) {
    const d = x[t] - x[t - 1];
    if (d !== d) continue;
    up[t] = Math.max(d, 0);
    dn[t] = Math.max(-d, 0);
  }
  const au = wilder(up, k);
  const ad = wilder(dn, k);
  return au.map((u, t) => (u !== u ? NaN : ad[t] === 0 ? 100 : 100 - 100 / (1 + u / ad[t])));
}

// ───────── 사람 말로 ─────────
const NAMES: Record<string, string> = { ...BAR_VARS, ...POS_VARS };
const fmt = (v: number) => v.toLocaleString("ko-KR", { maximumFractionDigits: 2 });

/** 받침이 있으면 a(이/을), 없으면 b(가/를) */
export function josa(word: string, a: string, b: string): string {
  const s = word.replace(/[\s)'"’‘\]]+$/u, "").replace(/\([^)]*$/u, "");
  const ch = s[s.length - 1] ?? "";
  const code = ch.charCodeAt(0);
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 ? a : b;
  if (/[0-9]/.test(ch)) return "013678".includes(ch) ? a : b;
  if (ch === "%") return b;
  return b;
}
const iga = (w: string) => w + josa(w, "이", "가");
const eulreul = (w: string) => w + josa(w, "을", "를");

const SIGN_WORDS: Record<string, [string, string]> = {
  change: ["상승", "하락"],
  foreign: ["외국인 순매수", "외국인 순매도"],
  inst: ["기관 순매수", "기관 순매도"],
  indiv: ["개인 순매수", "개인 순매도"],
  kospi_change: ["코스피 상승", "코스피 하락"],
  kosdaq_change: ["코스닥 상승", "코스닥 하락"],
};
/** 단순한 조건이면 한 단어 (등락률>0 → 상승, 종가<전날 종가 → 하락) */
function simpleCond(n: Node): string | null {
  if (n.k !== "bin") return null;
  if (n.a.k === "var" && n.b.k === "num" && n.b.v === 0 && SIGN_WORDS[n.a.name]) {
    if (n.op === ">") return SIGN_WORDS[n.a.name][0];
    if (n.op === "<") return SIGN_WORDS[n.a.name][1];
  }
  if (n.a.k === "var" && n.a.name === "close" && n.b.k === "call" && n.b.fn === "prev" && n.b.args[0].k === "var" && n.b.args[0].name === "close" && (n.b.args[1] as { v: number }).v === 1) {
    if (n.op === ">") return "상승";
    if (n.op === "<") return "하락";
  }
  return null;
}
const condWord = (n: Node) => simpleCond(n) ?? `‘${say(n)}’`;
const isPrev1 = (n: Node): n is Extract<Node, { k: "call" }> => n.k === "call" && n.fn === "prev" && (n.args[1] as { v: number }).v === 1;
/** prev(x) 비교 0 → '하락'처럼 (전날 기준 조건) */
function shiftedSimple(n: Node): string | null {
  if (n.k !== "bin" || !isPrev1(n.a)) return null;
  return simpleCond({ ...n, a: n.a.args[0] });
}
const CHANGE_SUBJ: Record<string, string> = { change: "그날", kospi_change: "코스피가 그날", kosdaq_change: "코스닥이 그날" };

function say(n: Node, parentPrec = 0): string {
  switch (n.k) {
    case "num":
      return fmt(n.v);
    case "var":
      return NAMES[n.name] ?? n.name;
    case "neg":
      return `−${say(n.a, 9)}`;
    case "not":
      return `${condWord(n.a)} 아님`;
    case "call":
      return sayCall(n.fn, n.args);
    case "bin": {
      const { op, a, b } = n;
      if (op === "and" || op === "or") {
        const prec = op === "or" ? 1 : 2;
        const s = `${say(a, prec)} ${op === "and" ? "그리고" : "또는"} ${say(b, prec)}`;
        return parentPrec > prec ? `(${s})` : s;
      }
      if (op === "+" || op === "-" || op === "*" || op === "/") {
        const prec = op === "+" || op === "-" ? 4 : 5;
        const sym = { "+": "+", "-": "−", "*": "×", "/": "÷" }[op];
        const s = `${say(a, prec)} ${sym} ${say(b, prec + 1)}`;
        return parentPrec > prec ? `(${s})` : s;
      }
      return sayCmp(n);
    }
  }
}

function sayCmp(n: Extract<Node, { k: "bin" }>): string {
  const { op, a, b } = n;
  const simple = simpleCond(n);
  if (simple) return simple;
  const num = b.k === "num" ? b.v : null;
  // 그날 등락률 비교 → 그날 5% 넘게 상승 / 3% 이상 하락
  if (a.k === "var" && CHANGE_SUBJ[a.name] && num != null && num !== 0) {
    const up = num > 0;
    const k = fmt(Math.abs(num));
    if ((up && (op === ">" || op === ">=")) || (!up && (op === "<" || op === "<="))) return `${CHANGE_SUBJ[a.name]} ${k}% ${op === ">" || op === "<" ? "넘게" : "이상"} ${up ? "상승" : "하락"}`;
  }
  // 전날까지 연속: prev(streak(c)) >= k 또는 streak(prev(c)) >= k
  const streakOf = (x: Node): { c: Node; before: boolean } | null => {
    if (x.k === "call" && x.fn === "streak") {
      const sh = shiftedSimple(x.args[0]);
      return sh ? { c: (x.args[0] as Extract<Node, { k: "bin" }>), before: true } : { c: x.args[0], before: false };
    }
    if (isPrev1(x) && x.args[0].k === "call" && x.args[0].fn === "streak") return { c: x.args[0].args[0], before: true };
    return null;
  };
  const sk = streakOf(a);
  if (sk && num != null && (op === ">=" || op === ">" || op === "==")) {
    const w = sk.before ? (shiftedSimple(sk.c) ?? condWord(sk.c)) : condWord(sk.c);
    const k = fmt(op === ">" ? num + 1 : num);
    return `${sk.before ? "전날까지 " : ""}${op === "==" ? `정확히 ${k}일` : `${k}일 이상`} 연속 ${w}`;
  }
  // streak(c) >= k → k일 이상 연속 c
  if (a.k === "call" && a.fn === "streak" && num != null) {
    const w = condWord(a.args[0]);
    if (op === ">=") return `${fmt(num)}일 이상 연속 ${w}`;
    if (op === ">") return `${fmt(num + 1)}일 이상 연속 ${w}`;
    if (op === "==") return `정확히 ${fmt(num)}일 연속 ${w}`;
  }
  if (a.k === "call" && a.fn === "count" && num != null && (op === ">=" || op === ">")) {
    return `최근 ${fmt((a.args[1] as { v: number }).v)}일 중 ${fmt(op === ">" ? num + 1 : num)}일 이상 ${condWord(a.args[0])}`;
  }
  // x >= y * k → x가 y의 k배 이상
  if (b.k === "bin" && b.op === "*" && (b.b.k === "num" || b.a.k === "num") && [">", ">=", "<", "<="].includes(op)) {
    const k = b.b.k === "num" ? b.b.v : (b.a as { v: number }).v;
    const y = b.b.k === "num" ? b.a : b.b;
    const tail = { ">": "배보다 높음", ">=": "배 이상", "<": "배보다 낮음", "<=": "배 이하" }[op as ">"];
    return `${iga(say(a, 3))} ${say(y, 3)}의 ${fmt(k)}${tail}`;
  }
  const A = iga(say(a, 3));
  const B = say(b, 3);
  switch (op) {
    case ">":
      return `${A} ${B}보다 높음`;
    case ">=":
      return `${A} ${B} 이상`;
    case "<":
      return `${A} ${B}보다 낮음`;
    case "<=":
      return `${A} ${B} 이하`;
    case "==":
      return `${A} ${B}`;
    default:
      return `${A} ${B} 아님`;
  }
}

function sayCall(fn: string, args: Node[]): string {
  const w = (i: number) => (args[i] as { v: number }).v;
  const isClose = (x: Node) => x.k === "var" && x.name === "close";
  switch (fn) {
    case "ma":
      return isClose(args[0]) ? `${w(1)}일선` : `${say(args[0], 9)} ${w(1)}일 평균`;
    case "ema":
      return isClose(args[0]) ? `${w(1)}일 지수이평` : `${say(args[0], 9)} ${w(1)}일 지수평균`;
    case "rsi":
      return isClose(args[0]) ? (w(1) === 14 ? "RSI" : `RSI(${w(1)})`) : `${say(args[0], 9)} RSI(${w(1)})`;
    case "highest":
      return `${w(1)}일 최고 ${say(args[0], 9)}`;
    case "lowest":
      return `${w(1)}일 최저 ${say(args[0], 9)}`;
    case "prev":
      return w(1) === 1 ? `전날 ${say(args[0], 9)}` : `${w(1)}일 전 ${say(args[0], 9)}`;
    case "sum":
      return `최근 ${w(1)}일 ${say(args[0], 9)} 합`;
    case "std":
      return `${say(args[0], 9)} ${w(1)}일 표준편차`;
    case "roc":
      return `${w(1)}일 ${isClose(args[0]) ? "주가" : say(args[0], 9)} 변화율(%)`;
    case "streak":
      return `${condWord(args[0])} 연속 일수`;
    case "count":
      return `최근 ${w(1)}일 중 ${condWord(args[0])} 날 수`;
    case "cross_up":
      return `${iga(say(args[0], 9))} ${eulreul(say(args[1], 9))} 위로 돌파`;
    case "cross_down":
      return `${iga(say(args[0], 9))} ${say(args[1], 9)} 아래로 내려감`;
    case "abs":
      return `${say(args[0], 9)}의 크기`;
    case "min":
      return `${say(args[0], 9)}·${say(args[1], 9)} 중 작은 값`;
    case "max":
      return `${say(args[0], 9)}·${say(args[1], 9)} 중 큰 값`;
    case "bb_upper":
      return `볼린저 상단(${w(0)}일${w(1) !== 2 ? `, ${fmt(w(1))}배` : ""})`;
    case "bb_lower":
      return `볼린저 하단(${w(0)}일${w(1) !== 2 ? `, ${fmt(w(1))}배` : ""})`;
    case "macd":
      return "MACD";
    case "macd_signal":
      return "MACD 시그널";
    case "atr":
      return `ATR(${w(0)})`;
  }
  return fn;
}

/** 식 → 사람 말 줄들 (맨 위 '그리고'는 줄을 나눔) */
export function describe(n: Node): string[] {
  if (n.k === "bin" && n.op === "and") return [...describe(n.a), ...describe(n.b)];
  return [say(n)];
}

/** 식 글자 → 사람 말 (못 읽으면 식 그대로) */
export function describeSrc(src: string | null | undefined, allowPos = false): string[] {
  if (!src) return [];
  try {
    return describe(parse(src, { allowPos }));
  } catch {
    return [src];
  }
}

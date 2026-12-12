// 모의 계좌 계산 (순수 함수 — 저장·네트워크 없음). 가상 1억으로 사고팔기.
// 주문은 체결일(다음 개장일, 09시 전 주문이면 그날) 시가에 체결되고, 저녁에 그날 실제 시세로 정산한다.
// 하루 순서: 액면분할 등 보정 → 체결일이 된 주문(팔기 먼저, 그다음 사기) 시가 체결 → 장중 손절·익절(고가·저가, 같은 날 둘 다면 손절, 갭이면 시가)
//          → 종가로 평가금액 기록. 비용: 사기 0.025%, 팔기 0.225%(수수료+세금) — 왕복 0.25% (실험실과 같음)
export const START_CASH = 100_000_000;
export const BUY_FEE = 0.00025;
export const SELL_FEE = 0.00225;
const KEEP_DONE_ORDERS = 50;
const KEEP_TRADES = 300;
const KEEP_EQUITY = 400;
export const MAX_PENDING = 30;

export interface Holding {
  code: string;
  name: string;
  market: string;
  qty: number;
  avg: number; // 한 주 평균 단가 (사기 수수료 포함)
  lastClose: number; // 마지막 정산일 종가
  since: string; // 처음 산 날 YYYYMMDD
  sl?: number; // 자동 손절 % (평균 단가 대비, 예: 5 → −5%)
  tp?: number; // 자동 익절 %
}

export interface Order {
  id: string;
  side: "buy" | "sell";
  code: string;
  name: string;
  market: string;
  qty?: number; // 주수
  amount?: number; // 금액 (사기만)
  all?: boolean; // 전량 (팔기만)
  sl?: number; // 사기: 체결되면 보유에 걸 손절 %
  tp?: number;
  placedAt: number;
  dd: string; // 체결 예정일 YYYYMMDD (거래정지면 다음 날로 밀림)
  status: "pending" | "filled" | "cancelled" | "rejected";
  price?: number; // 체결가
  filledQty?: number;
  doneDd?: string;
  note?: string;
}

export interface Trade {
  id: string;
  dd: string;
  side: "buy" | "sell";
  why: "order" | "stop" | "take";
  code: string;
  name: string;
  qty: number;
  price: number; // 체결가 (비용 빼기 전)
  fee: number; // 원
  pnl?: number; // 팔기: 손익(원, 비용 포함)
  pnlPct?: number;
}

/** 판 종목 (종목마다 마지막으로 판 것 하나 — 화면 '판 종목' 목록, X로 지우면 여기서만 빠짐) */
export interface SoldItem {
  code: string;
  name: string;
  market: string;
  dd: string; // 마지막으로 판 날
  price: number; // 그때 판 값
  qty: number;
  pnl: number; // 그 매도 손익 (원, 비용 포함)
  pnlPct: number;
  why: Trade["why"];
}
const KEEP_SOLD = 100;

export interface Account {
  v: 1;
  rev: number; // 쓸 때마다 +1 (동시에 고칠 때 확인용)
  start: number;
  cash: number;
  createdAt: number;
  settled: string; // 마지막으로 정산한 날 YYYYMMDD (만든 날 = 그 전 마지막 거래일)
  holdings: Holding[];
  orders: Order[]; // 대기 중 + 최근 끝난 것
  trades: Trade[]; // 최근 먼저
  equity: [string, number, number | null][]; // [날짜, 평가금액, 코스피]
  sold?: SoldItem[]; // 최근 판 것 먼저 (2026-12-12부터)
}

export interface DayBar {
  open: number;
  high: number;
  low: number;
  close: number;
  changePct: number;
}

export interface Day {
  dd: string;
  bars: Map<string, DayBar>;
  kospi?: number | null;
}

const won = (v: number) => Math.round(v);

export function newAccount(now: number, settled: string, kospi: number | null = null): Account {
  return { v: 1, rev: 0, start: START_CASH, cash: START_CASH, createdAt: now, settled, holdings: [], orders: [], trades: [], equity: [[settled, START_CASH, kospi]] };
}

export const holdingsValue = (a: Account) => a.holdings.reduce((t, h) => t + h.qty * h.lastClose, 0);
export const totalValue = (a: Account) => won(a.cash + holdingsValue(a));

/** 대기 중인 사기 주문에 묶일 돈 (주수 주문은 마지막 종가로 어림, 위아래 움직임 여유 5%) */
export function reservedCash(a: Account, priceOf: (code: string) => number | undefined): number {
  return a.orders
    .filter((o) => o.status === "pending" && o.side === "buy")
    .reduce((t, o) => t + (o.amount ?? (o.qty ?? 0) * (priceOf(o.code) ?? 0) * 1.05 * (1 + BUY_FEE)), 0);
}

const pendingSellQty = (a: Account, code: string) =>
  a.orders.filter((o) => o.status === "pending" && o.side === "sell" && o.code === code).reduce((t, o) => t + (o.all ? Infinity : (o.qty ?? 0)), 0);

export interface OrderInput {
  side: "buy" | "sell";
  code: string;
  name: string;
  market: string;
  qty?: number;
  amount?: number;
  all?: boolean;
  sl?: number;
  tp?: number;
}

/** 주문 넣기 — 틀리면 이유 글을 던진다 */
export function placeOrder(a: Account, input: OrderInput, ctx: { id: string; now: number; dd: string; lastPrice: number; priceOf: (code: string) => number | undefined }): Order {
  if (a.orders.filter((o) => o.status === "pending").length >= MAX_PENDING) throw new Error(`대기 주문은 ${MAX_PENDING}개까지예요`);
  const qty = input.qty != null ? Math.floor(input.qty) : undefined;
  const amount = input.amount != null ? won(input.amount) : undefined;
  const pct = (v: number | undefined, max: number, label: string) => {
    if (v == null) return undefined;
    if (!(v > 0 && v <= max)) throw new Error(`${label}은 0~${max}% 사이로 정해 주세요`);
    return Math.round(v * 10) / 10;
  };
  const base = { id: ctx.id, code: input.code, name: input.name, market: input.market, placedAt: ctx.now, dd: ctx.dd, status: "pending" as const };
  if (input.side === "buy") {
    const unit = ctx.lastPrice * (1 + BUY_FEE);
    if (qty == null && amount == null) throw new Error("금액이나 주수를 정해 주세요");
    if (qty != null && qty < 1) throw new Error("1주 이상 정해 주세요");
    if (amount != null && amount < unit) throw new Error("금액이 1주 값보다 작아요");
    const need = amount ?? (qty ?? 0) * unit;
    const free = a.cash - reservedCash(a, ctx.priceOf);
    if (need > free) throw new Error(`주문 가능한 돈이 부족해요 (가능 ${won(Math.max(0, free)).toLocaleString("ko-KR")}원)`);
    return { ...base, side: "buy", ...(amount != null ? { amount } : { qty }), sl: pct(input.sl, 50, "손절"), tp: pct(input.tp, 300, "익절") };
  }
  const h = a.holdings.find((x) => x.code === input.code);
  if (!h) throw new Error("갖고 있지 않은 종목이에요");
  const left = h.qty - pendingSellQty(a, input.code);
  if (left <= 0) throw new Error("이미 전부 팔기 주문을 넣었어요");
  if (!input.all) {
    if (qty == null || qty < 1) throw new Error("1주 이상 정해 주세요");
    if (qty > left) throw new Error(`팔 수 있는 주수는 ${left}주예요`);
  }
  return { ...base, side: "sell", ...(input.all ? { all: true } : { qty }) };
}

function sell(a: Account, h: Holding, qty: number, price: number, dd: string, why: Trade["why"], id: string): Trade {
  const gross = qty * price;
  const fee = won(gross * SELL_FEE);
  const pnl = won(gross - fee - qty * h.avg);
  a.cash = won(a.cash + gross - fee);
  h.qty -= qty;
  if (h.qty <= 0) a.holdings = a.holdings.filter((x) => x !== h);
  const pnlPct = Math.round((pnl / (qty * h.avg)) * 10000) / 100;
  a.sold = [{ code: h.code, name: h.name, market: h.market, dd, price, qty, pnl, pnlPct, why }, ...(a.sold ?? []).filter((x) => x.code !== h.code)].slice(0, KEEP_SOLD);
  return { id, dd, side: "sell", why, code: h.code, name: h.name, qty, price, fee, pnl, pnlPct };
}

/** 하루 정산 (a를 직접 고침). 돌려주는 값: 그날 생긴 거래 */
export function settleDay(a: Account, day: Day, newId: () => string): Trade[] {
  const { dd, bars } = day;
  if (dd <= a.settled) return [];
  const trades: Trade[] = [];
  const live = (code: string) => {
    const b = bars.get(code);
    return b && b.open > 0 && b.close > 0 ? b : null;
  };

  // 0) 액면분할·병합 등: 등락률로 이어 본 값과 실제 종가가 5% 넘게 다르면 주수·단가를 그 비율로
  for (const h of a.holdings) {
    const b = live(h.code);
    if (!b || !(h.lastClose > 0)) continue;
    const ratio = (h.lastClose * (1 + b.changePct / 100)) / b.close;
    if (Math.abs(ratio - 1) > 0.05) {
      h.qty = Math.max(1, Math.round(h.qty * ratio));
      h.avg = h.avg / ratio;
    }
  }

  // 1) 체결일이 된 주문 — 팔기 먼저 (판 돈으로 살 수 있게)
  const due = a.orders.filter((o) => o.status === "pending" && o.dd <= dd).sort((x, y) => (x.side === y.side ? x.placedAt - y.placedAt : x.side === "sell" ? -1 : 1));
  for (const o of due) {
    const b = live(o.code);
    if (!b) {
      o.dd = nextDd(dd); // 거래정지 등 — 다음 정산일에 다시
      o.note = "그날 거래가 없어 다음 거래일로 넘겼어요";
      continue;
    }
    const done = (patch: Partial<Order>) => Object.assign(o, { doneDd: dd, ...patch });
    if (o.side === "sell") {
      const h = a.holdings.find((x) => x.code === o.code);
      if (!h) {
        done({ status: "rejected", note: "팔 주식이 없었어요" });
        continue;
      }
      const qty = o.all ? h.qty : Math.min(o.qty ?? 0, h.qty);
      const t = sell(a, h, qty, b.open, dd, "order", newId());
      trades.push(t);
      done({ status: "filled", price: b.open, filledQty: qty, note: undefined });
      continue;
    }
    const unit = b.open * (1 + BUY_FEE);
    let qty = o.qty ?? Math.floor((o.amount ?? 0) / unit);
    const afford = Math.floor(a.cash / unit);
    let note: string | undefined;
    if (qty > afford) {
      qty = afford;
      note = "돈이 모자라 살 수 있는 만큼만 샀어요";
    }
    if (qty < 1) {
      done({ status: "rejected", note: o.amount != null && o.amount < unit ? "시가가 올라 금액이 1주 값보다 작았어요" : "돈이 모자랐어요" });
      continue;
    }
    const fee = won(qty * b.open * BUY_FEE);
    const cost = qty * b.open + fee;
    a.cash = won(a.cash - cost);
    const h = a.holdings.find((x) => x.code === o.code);
    if (h) {
      h.avg = (h.qty * h.avg + cost) / (h.qty + qty);
      h.qty += qty;
      if (o.sl != null) h.sl = o.sl;
      if (o.tp != null) h.tp = o.tp;
    } else {
      a.holdings.push({ code: o.code, name: o.name, market: o.market, qty, avg: cost / qty, lastClose: b.open, since: dd, ...(o.sl != null ? { sl: o.sl } : {}), ...(o.tp != null ? { tp: o.tp } : {}) });
    }
    trades.push({ id: newId(), dd, side: "buy", why: "order", code: o.code, name: o.name, qty, price: b.open, fee });
    done({ status: "filled", price: b.open, filledQty: qty, note });
  }

  // 2) 장중 자동 손절·익절 (같은 날 둘 다 닿으면 손절, 시가부터 넘어서 있으면 시가)
  for (const h of [...a.holdings]) {
    const b = live(h.code);
    if (!b) continue;
    const slP = h.sl ? h.avg * (1 - h.sl / 100) : null;
    const tpP = h.tp ? h.avg * (1 + h.tp / 100) : null;
    if (slP != null && b.low <= slP) trades.push(sell(a, h, h.qty, won(b.open < slP ? b.open : slP), dd, "stop", newId()));
    else if (tpP != null && b.high >= tpP) trades.push(sell(a, h, h.qty, won(b.open > tpP ? b.open : tpP), dd, "take", newId()));
  }

  // 3) 종가로 평가
  for (const h of a.holdings) {
    const b = bars.get(h.code);
    if (b && b.close > 0) h.lastClose = b.close;
  }
  a.equity = [...a.equity.filter((e) => e[0] !== dd), [dd, totalValue(a), day.kospi ?? null] as [string, number, number | null]].slice(-KEEP_EQUITY);
  a.trades = [...trades.slice().reverse(), ...a.trades].slice(0, KEEP_TRADES);
  const pending = a.orders.filter((o) => o.status === "pending");
  const done = a.orders.filter((o) => o.status !== "pending").sort((x, y) => (y.doneDd ?? "").localeCompare(x.doneDd ?? "") || y.placedAt - x.placedAt);
  a.orders = [...pending, ...done.slice(0, KEEP_DONE_ORDERS)];
  a.settled = dd;
  return trades;
}

/** 다음 날짜 (정지 종목 주문을 하루 미룰 때 — 실제 다음 거래일 판정은 정산 날짜 목록이 함) */
function nextDd(dd: string): string {
  const d = new Date(`${dd.slice(0, 4)}-${dd.slice(4, 6)}-${dd.slice(6, 8)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

/** 판 종목 목록에서 지우기 (거래 내역·손익은 그대로) */
export function removeSold(a: Account, code: string): void {
  if (!(a.sold ?? []).some((x) => x.code === code)) throw new Error("목록에 없는 종목이에요");
  a.sold = (a.sold ?? []).filter((x) => x.code !== code);
}

/** 대기 주문 취소 */
export function cancelOrder(a: Account, id: string): void {
  const o = a.orders.find((x) => x.id === id && x.status === "pending");
  if (!o) throw new Error("취소할 주문이 없어요");
  o.status = "cancelled";
  o.note = "취소했어요";
}

/** 보유 종목 자동 손절·익절 바꾸기 (null = 끄기) */
export function setStops(a: Account, code: string, sl: number | null, tp: number | null): void {
  const h = a.holdings.find((x) => x.code === code);
  if (!h) throw new Error("갖고 있지 않은 종목이에요");
  if (sl != null && !(sl > 0 && sl <= 50)) throw new Error("손절은 0~50% 사이로 정해 주세요");
  if (tp != null && !(tp > 0 && tp <= 300)) throw new Error("익절은 0~300% 사이로 정해 주세요");
  if (sl == null) delete h.sl;
  else h.sl = Math.round(sl * 10) / 10;
  if (tp == null) delete h.tp;
  else h.tp = Math.round(tp * 10) / 10;
}

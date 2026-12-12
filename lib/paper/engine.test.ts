import { describe, expect, it } from "vitest";
import { BUY_FEE, cancelOrder, newAccount, placeOrder, removeSold, reservedCash, SELL_FEE, setStops, settleDay, START_CASH, totalValue, type Account, type DayBar } from "./engine";
import { orderFillDate } from "@/lib/market/krxCalendar";

let n = 0;
const id = () => `t${n++}`;
/** changePct = 전날 종가 대비 (액면분할 판정에 씀 — 실제 데이터처럼 맞춰 줘야 함) */
const bar = (open: number, high: number, low: number, close: number, changePct = 0): DayBar => ({ open, high, low, close, changePct });
const day = (dd: string, bars: Record<string, DayBar>, kospi = 2500) => ({ dd, bars: new Map(Object.entries(bars)), kospi });
const ctx = (a: Account, dd: string, lastPrice: number) => ({ id: id(), now: Date.now(), dd, lastPrice, priceOf: () => lastPrice });
const S = { code: "005930", name: "삼성전자", market: "KOSPI" };

describe("모의 계좌", () => {
  it("금액 주문은 체결일 시가로 살 수 있는 만큼, 비용 포함", () => {
    const a = newAccount(0, "20261211");
    a.orders.push(placeOrder(a, { side: "buy", ...S, amount: 1_000_000 }, ctx(a, "20261214", 50_000)));
    expect(reservedCash(a, () => 50_000)).toBe(1_000_000);
    settleDay(a, day("20261214", { "005930": bar(49_000, 51_000, 48_500, 50_500) }), id);
    const h = a.holdings[0];
    expect(h.qty).toBe(20); // 1,000,000 / (49,000 × 1.00025) = 20.4
    expect(a.cash).toBe(START_CASH - Math.round(20 * 49_000 + 20 * 49_000 * BUY_FEE));
    expect(h.lastClose).toBe(50_500);
    expect(a.orders[0]).toMatchObject({ status: "filled", price: 49_000, filledQty: 20 });
    expect(a.equity.at(-1)).toEqual(["20261214", totalValue(a), 2500]);
    expect(a.settled).toBe("20261214");
  });

  it("체결일 전 날 정산엔 안 걸리고, 같은 날 두 번 정산해도 그대로", () => {
    const a = newAccount(0, "20261211");
    a.orders.push(placeOrder(a, { side: "buy", ...S, qty: 10 }, ctx(a, "20261215", 50_000)));
    settleDay(a, day("20261214", { "005930": bar(50_000, 50_000, 50_000, 50_000) }), id);
    expect(a.holdings).toHaveLength(0);
    settleDay(a, day("20261215", { "005930": bar(50_000, 50_000, 50_000, 50_000) }), id);
    settleDay(a, day("20261215", { "005930": bar(10, 10, 10, 10) }), id);
    expect(a.holdings[0].qty).toBe(10);
  });

  it("주문 가능한 돈·팔 수 있는 주수를 넘으면 거절", () => {
    const a = newAccount(0, "20261211");
    expect(() => placeOrder(a, { side: "buy", ...S, amount: START_CASH + 1 }, ctx(a, "20261214", 50_000))).toThrow("부족");
    a.orders.push(placeOrder(a, { side: "buy", ...S, amount: 90_000_000 }, ctx(a, "20261214", 50_000)));
    expect(() => placeOrder(a, { side: "buy", ...S, amount: 20_000_000 }, ctx(a, "20261214", 50_000))).toThrow("부족");
    expect(() => placeOrder(a, { side: "sell", ...S, qty: 1 }, ctx(a, "20261214", 50_000))).toThrow("갖고 있지 않은");
    settleDay(a, day("20261214", { "005930": bar(50_000, 50_000, 50_000, 50_000) }), id);
    const held = a.holdings[0].qty;
    expect(() => placeOrder(a, { side: "sell", ...S, qty: held + 1 }, ctx(a, "20261215", 50_000))).toThrow(`${held}주`);
    a.orders.push(placeOrder(a, { side: "sell", ...S, all: true }, ctx(a, "20261215", 50_000)));
    expect(() => placeOrder(a, { side: "sell", ...S, qty: 1 }, ctx(a, "20261215", 50_000))).toThrow("이미 전부");
  });

  it("팔기는 시가에 체결, 손익은 사고판 비용 포함", () => {
    const a = newAccount(0, "20261211");
    a.orders.push(placeOrder(a, { side: "buy", ...S, qty: 10 }, ctx(a, "20261214", 50_000)));
    settleDay(a, day("20261214", { "005930": bar(50_000, 50_000, 50_000, 50_000) }), id);
    a.orders.push(placeOrder(a, { side: "sell", ...S, all: true }, ctx(a, "20261215", 50_000)));
    const t = settleDay(a, day("20261215", { "005930": bar(55_000, 56_000, 54_000, 55_500, 11) }), id);
    expect(a.holdings).toHaveLength(0);
    expect(t[0]).toMatchObject({ side: "sell", why: "order", qty: 10, price: 55_000 });
    const expected = Math.round(550_000 - Math.round(550_000 * SELL_FEE) - (500_000 + Math.round(500_000 * BUY_FEE)));
    expect(t[0].pnl).toBe(expected);
    expect(a.cash).toBe(START_CASH + expected);
    // 판 종목: 종목마다 마지막 판 것 하나, X로 지우면 목록에서만 빠짐
    expect(a.sold).toEqual([{ code: "005930", name: "삼성전자", market: "KOSPI", dd: "20261215", price: 55_000, qty: 10, pnl: expected, pnlPct: t[0].pnlPct, why: "order" }]);
    removeSold(a, "005930");
    expect(a.sold).toEqual([]);
    expect(a.trades.some((x) => x.side === "sell")).toBe(true);
    expect(() => removeSold(a, "005930")).toThrow("목록에 없는");
  });

  it("자동 손절·익절: 장중 고가·저가로, 같은 날 둘 다면 손절, 갭이면 시가", () => {
    const mk = () => {
      const a = newAccount(0, "20261211");
      a.orders.push(placeOrder(a, { side: "buy", ...S, qty: 10, sl: 5, tp: 10 }, ctx(a, "20261214", 10_000)));
      settleDay(a, day("20261214", { "005930": bar(10_000, 10_100, 9_900, 10_000) }), id);
      return a;
    };
    const avg = 10_000 * (1 + BUY_FEE);
    let a = mk();
    expect(a.holdings[0]).toMatchObject({ sl: 5, tp: 10 });
    let t = settleDay(a, day("20261215", { "005930": bar(10_000, 11_500, 9_000, 10_500, 5) }), id);
    expect(t[0]).toMatchObject({ why: "stop", price: Math.round(avg * 0.95) }); // 둘 다 닿음 → 손절
    a = mk();
    t = settleDay(a, day("20261215", { "005930": bar(10_000, 11_500, 9_900, 11_000, 10) }), id);
    expect(t[0]).toMatchObject({ why: "take", price: Math.round(avg * 1.1) });
    a = mk();
    t = settleDay(a, day("20261215", { "005930": bar(9_000, 9_200, 8_800, 9_100, -9) }), id);
    expect(t[0]).toMatchObject({ why: "stop", price: 9_000 }); // 시가부터 손절가 아래
    a = mk();
    setStops(a, "005930", null, null);
    expect(settleDay(a, day("20261215", { "005930": bar(9_000, 9_200, 8_800, 9_100, -9) }), id)).toHaveLength(0);
  });

  it("거래정지(시가 0·봉 없음)면 주문을 다음 날로, 취소도 됨", () => {
    const a = newAccount(0, "20261211");
    a.orders.push(placeOrder(a, { side: "buy", ...S, qty: 1 }, ctx(a, "20261214", 50_000)));
    settleDay(a, day("20261214", { "005930": bar(0, 0, 0, 50_000) }), id);
    expect(a.orders[0]).toMatchObject({ status: "pending", dd: "20261215" });
    settleDay(a, day("20261215", {}), id);
    expect(a.orders[0].status).toBe("pending");
    cancelOrder(a, a.orders[0].id);
    settleDay(a, day("20261216", { "005930": bar(50_000, 50_000, 50_000, 50_000) }), id);
    expect(a.holdings).toHaveLength(0);
    expect(a.orders[0].status).toBe("cancelled");
  });

  it("돈이 모자라면 살 수 있는 만큼만", () => {
    const a = newAccount(0, "20261211");
    a.orders.push(placeOrder(a, { side: "buy", ...S, amount: 99_000_000 }, ctx(a, "20261214", 50_000)));
    settleDay(a, day("20261214", { "005930": bar(200_000, 200_000, 200_000, 200_000) }), id); // 시가가 4배로 (가정)
    expect(a.holdings[0].qty).toBe(Math.floor(99_000_000 / (200_000 * (1 + BUY_FEE))));
    expect(a.cash).toBeGreaterThanOrEqual(0);
  });

  it("액면분할(1→5): 주수 ×5, 단가 ÷5 — 평가금액은 그대로", () => {
    const a = newAccount(0, "20261211");
    a.orders.push(placeOrder(a, { side: "buy", ...S, qty: 10 }, ctx(a, "20261214", 50_000)));
    settleDay(a, day("20261214", { "005930": bar(50_000, 50_000, 50_000, 50_000) }), id);
    const before = totalValue(a);
    settleDay(a, day("20261215", { "005930": bar(10_000, 10_000, 10_000, 10_000, 0) }), id);
    expect(a.holdings[0].qty).toBe(50);
    expect(a.holdings[0].avg).toBeCloseTo((50_000 * (1 + BUY_FEE)) / 5, 2);
    expect(totalValue(a)).toBe(before);
  });

  it("체결일: 개장일 09시 전 주문은 그날, 그 뒤·주말은 다음 개장일", () => {
    expect(orderFillDate(new Date("2026-12-11T08:30:00+09:00"))).toBe("2026-12-11"); // 금 08:30
    expect(orderFillDate(new Date("2026-12-11T10:00:00+09:00"))).toBe("2026-12-14"); // 금 10시 → 월
    expect(orderFillDate(new Date("2026-12-12T09:00:00+09:00"))).toBe("2026-12-14"); // 토
  });
});

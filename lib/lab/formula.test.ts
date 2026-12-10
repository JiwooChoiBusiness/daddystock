import { describe as group, expect, it } from "vitest";
import { describeSrc, Evaluator, FormulaError, parse, type Bars } from "./formula";
import { checkRule, DEFAULT_RULE, simulate } from "./sim";

function bars(close: number[], extra: Partial<Bars> = {}): Bars {
  return {
    dates: close.map((_, i) => `2026${String(Math.floor(i / 20) + 1).padStart(2, "0")}${String((i % 20) + 1).padStart(2, "0")}`),
    open: close.map((c, i) => (i ? close[i - 1] : c)),
    high: close.map((c) => c * 1.01),
    low: close.map((c) => c * 0.99),
    close,
    volume: close.map(() => 1000),
    value: close.map(() => 100),
    ...extra,
  };
}

group("전략 계산식", () => {
  it("사람 말로 바꿈", () => {
    expect(describeSrc("cross_up(ma(5), ma(20)) and value >= 50")).toEqual(["5일선이 20일선을 위로 돌파", "거래대금(억)이 50 이상"]);
    expect(describeSrc("streak(change < 0) >= 3")).toEqual(["3일 이상 연속 하락"]);
    expect(describeSrc("volume >= ma(volume, 20) * 2")).toEqual(["거래량이 거래량 20일 평균의 2배 이상"]);
    expect(describeSrc("streak(foreign > 0) >= 3 and close > ma(20)")).toEqual(["3일 이상 연속 외국인 순매수", "종가가 20일선보다 높음"]);
    expect(describeSrc("close < ma(20) or profit_pct <= -5", true)).toEqual(["종가가 20일선보다 낮음 또는 산 뒤 수익률(%)이 -5 이하"]);
    expect(describeSrc("first_day_of_month")).toEqual(["매달 첫 거래일"]);
    expect(describeSrc("prev(streak(change < 0)) >= 3 and change > 5")).toEqual(["전날까지 3일 이상 연속 하락", "그날 5% 넘게 상승"]);
    expect(describeSrc("streak(prev(change) < 0) >= 2")).toEqual(["전날까지 2일 이상 연속 하락"]);
    expect(describeSrc("change <= -3 and kospi_change >= 1")).toEqual(["그날 3% 이상 하락", "코스피가 그날 1% 이상 상승"]);
  });

  it("틀린 식은 알려 줌", () => {
    expect(() => parse("ma(close, 5) >")).toThrow(FormulaError);
    expect(() => parse("foo > 1")).toThrow(/모르는 이름/);
    expect(() => parse("profit_pct > 5")).toThrow(/팔 때 식에서만/);
    expect(() => parse("ma(profit_pct, 3) > 1", { allowPos: true })).toThrow(FormulaError);
    expect(() => parse("ma(close, 0) > 1")).toThrow(/기간/);
    expect(() => checkRule({ ...DEFAULT_RULE, buy: "close > 1" })).toThrow(/언제 팔지/);
  });

  it("지표 값", () => {
    const b = bars([1, 2, 3, 4, 5, 6]);
    const ev = new Evaluator(b);
    expect(Array.from(ev.series(parse("ma(3)")))).toEqual([NaN, NaN, 2, 3, 4, 5]);
    expect(Array.from(ev.series(parse("highest(close, 2)"))).slice(1)).toEqual([2, 3, 4, 5, 6]);
    expect(ev.series(parse("prev(close, 2)"))[5]).toBe(4);
    expect(Array.from(ev.series(parse("streak(close > prev(close))")))).toEqual([NaN, 1, 2, 3, 4, 5]);
    expect(ev.series(parse("rsi(3)"))[5]).toBe(100);
  });
});

group("한 종목 시뮬레이션", () => {
  // 0~19 하락, 20~39 상승, 40~59 하락
  const c = [...Array.from({ length: 20 }, (_, i) => 100 - i), ...Array.from({ length: 20 }, (_, i) => 81 + i * 2), ...Array.from({ length: 20 }, (_, i) => 119 - i * 2)];

  it("골든크로스에 사고 데드크로스에 팜 (다음 날 시가)", () => {
    const r = simulate(bars(c), { ...DEFAULT_RULE, buy: "cross_up(ma(3), ma(10))", sell: "cross_down(ma(3), ma(10))" }, 10);
    expect(r.stats.trades).toBe(1);
    const t = r.trades[0];
    expect(t.reason).toBe("규칙");
    expect(t.entryDd < t.exitDd!).toBe(true);
    expect(t.retPct).toBeGreaterThan(5);
    expect(r.stats.holdRet).toBeCloseTo((c[59] / c[10] - 1) * 100, 1);
  });

  it("장중 손절이 먼저, 손절가에 팜", () => {
    const b = bars(c);
    b.low[25] = 50; // 산 뒤 크게 빠지는 날
    b.high[25] = 200;
    const r = simulate(b, { ...DEFAULT_RULE, buy: "close > prev(close)", stopLossPct: 5, takeProfitPct: 10 }, 21);
    const t = r.trades[r.trades.length - 1];
    expect(t.reason).toBe("손절");
    expect(t.exit).toBeCloseTo(t.entry * 0.95, 6);
  });

  it("최대 보유일: 산 날 포함 3일째 종가에 팜", () => {
    const r = simulate(bars(c), { ...DEFAULT_RULE, buy: "close > prev(close)", maxHoldDays: 3 }, 21);
    const t = r.trades[r.trades.length - 1];
    expect(t.reason).toBe("기간");
    expect(t.days).toBe(3);
  });

  it("팔 때 식에 보유 중 값 (고점 대비 −5%)", () => {
    const r = simulate(bars(c), { ...DEFAULT_RULE, buy: "cross_up(ma(3), ma(10))", sell: "close <= peak * 0.95" }, 10);
    expect(r.trades.some((t) => t.reason === "규칙")).toBe(true);
  });
});

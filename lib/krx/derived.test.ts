import { describe, expect, it } from "vitest";
import { computeDerived, rsi } from "./derived";
import type { KrxSnapshot } from "./snapshot";

const snap = (i: number, rows: { code: string; close: number; changePct: number; tradeValue?: number }[]): KrxSnapshot => ({
  basDd: String(20260101 + i),
  savedAt: 0,
  rows: rows.map((r) => ({ market: "KOSPI", code: r.code, name: r.code, close: r.close, change: 0, changePct: r.changePct, sector: "", tradeValue: r.tradeValue ?? 1e9 })),
});

describe("매일 계산하는 종목 지표", () => {
  it("RSI: 계속 오르면 100, 계속 내리면 0 근처", () => {
    expect(rsi(Array.from({ length: 30 }, (_, i) => 100 + i))).toBe(100);
    expect(rsi(Array.from({ length: 30 }, (_, i) => 100 - i))).toBeLessThan(1);
    expect(rsi([1, 2, 3])).toBeUndefined();
  });

  it("액면분할(종가 1/5)이 있어도 수정주가로 수익률·이평선·52주 고가가 튀지 않음", () => {
    // 130일: 매일 +1%, 100일째에 1:5 분할 (종가는 1/5로 떨어지지만 등락률은 +1%)
    const days: KrxSnapshot[] = [];
    let raw = 10000;
    for (let i = 0; i < 130; i++) {
      if (i > 0) raw = raw * 1.01;
      const close = i >= 100 ? raw / 5 : raw;
      days.push(snap(i, [{ code: "A", close: Math.round(close), changePct: i === 0 ? 0 : 1, tradeValue: i === 129 ? 5e9 : 1e9 }]));
    }
    const d = computeDerived(days)!;
    const a = d.rows[0];
    expect(a.ret20).toBeCloseTo((1.01 ** 20 - 1) * 100, 0); // 분할과 무관하게 +22%
    expect(a.newHigh52).toBe(true); // 계속 올라 오늘이 최고 (분할 전 큰 숫자에 속지 않음)
    expect(a.ma20!).toBeLessThan(days[129].rows[0].close); // 상승 중이면 종가 > 20일선
    expect(a.tvRatio).toBe(5); // 오늘 거래대금 / 직전 20일 평균
    expect(a.rsi14).toBe(100);
    expect(a.days).toBe(130);
  });

  it("상장 기간이 짧으면 52주 신고가로 치지 않고, 빠진 날에서 멈춤", () => {
    const days = Array.from({ length: 30 }, (_, i) => snap(i, i < 10 ? [] : [{ code: "NEW", close: 1000 + i, changePct: 1 }]));
    const n = computeDerived(days)!.rows[0];
    expect(n.days).toBe(20);
    expect(n.newHigh52).toBe(false);
    expect(n.ma60).toBeUndefined();
  });

  it("52주 최고·최저는 장중 고가·저가 기준 (증권 앱과 같게)", () => {
    // 130일 횡보(종가 1000), 50일째 장중 고가 1200·저가 850 — 종가 기준이면 1000/1000
    const days = Array.from({ length: 130 }, (_, i) => {
      const s = snap(i, [{ code: "H", close: 1000, changePct: 0 }]);
      s.rows[0] = { ...s.rows[0], high: i === 50 ? 1200 : 1010, low: i === 50 ? 850 : 990 };
      return s;
    });
    const h = computeDerived(days)!.rows[0];
    expect(h.hi52).toBe(1200);
    expect(h.lo52).toBe(850);
    expect(h.newHigh52).toBe(false); // 오늘 고가 1010 < 1200
  });
});

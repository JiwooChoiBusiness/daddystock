import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { adjustedCloses, applyFlows, applyHistory, buildSeries, flowSortValue, gapPair, historyDaysNeeded, maChain, maPair, maxDrawdown, normSeq, trendFit } from "./historyConds";

/** 종가 배열 → 일봉 스냅샷들 (시가 = 전날 종가, 고가·저가 = 종가 ±1%) */
function days(series: Record<string, number[]>, extra: Record<string, Partial<KrxDailyRow>[]> = {}) {
  const n = Object.values(series)[0].length;
  return Array.from({ length: n }, (_, i) => ({
    rows: Object.entries(series).map(([code, c]) => {
      const prev = i ? c[i - 1] : c[i];
      return {
        market: "KOSPI" as const, code, name: code, close: c[i], change: c[i] - prev, changePct: i ? ((c[i] / prev) - 1) * 100 : 0, sector: "",
        open: prev, high: c[i] * 1.01, low: c[i] * 0.99, volume: 1000, tradeValue: 1e9, ...(extra[code]?.[i] ?? {}),
      };
    }),
  }));
}
const run = (d: ReturnType<typeof days>, a: Parameters<typeof applyHistory>[1]) => applyHistory(buildSeries(d, new Set(d[0].rows.map((r) => r.code))), a);

describe("만능 검색 이력 조건", () => {
  it("골든크로스: 오늘 5일선이 20일선을 위로", () => {
    const down = Array.from({ length: 30 }, (_, i) => 100 - i * 0.5); // 계속 내림
    const cross = [...down.slice(0, 28), 100, 106]; // 마지막 이틀 급등
    const r = run(days({ A: cross, B: down }), { maCross: "golden" });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.conds[0]).toContain("골든크로스");
  });

  it("이평선 기간은 2~120일 아무 값 — '5일 10일 골든크로스'가 5·20으로 바뀌지 않음 (2026-12-11 기록)", () => {
    expect(maPair(5, 10)).toEqual([5, 10]);
    expect(maPair(3, 5)).toEqual([3, 5]);
    expect(maPair(20, 5)).toEqual([5, 20]);
    expect(maPair(undefined, undefined)).toEqual([5, 20]);
    expect(maPair(20, undefined)).toEqual([20, 60]);
    expect(maPair(10, 10)).toEqual([10, 20]);
    expect(maPair(1, 500)).toEqual([5, 20]);
    const down = Array.from({ length: 30 }, (_, i) => 100 - i * 0.5);
    const c = [...down.slice(0, 28), 87.5, 97]; // 5일선이 10일선은 뚫었지만 20일선은 아직
    const r510 = run(days({ A: c }), { maCross: "golden", maFast: 5, maSlow: 10 });
    expect([...r510.keep]).toEqual(["A"]);
    expect(r510.conds[0]).toContain("5일선이 10일선을");
    expect([...run(days({ A: c }), { maCross: "golden", maFast: 5, maSlow: 20 }).keep]).toEqual([]);
  });

  it("저점 대비: 최근 N일 최저가(장중 저가)보다 오늘 종가가 X% 위 + 그 저점이 며칠 전 (2026-12-11 기록)", () => {
    const c = [100, 98, 95, 90, 92, 96, 99]; // 저점 90 × 0.99 = 89.1 (3거래일 전), 오늘 99 → +11.1%
    const keep = (a: Parameters<typeof applyHistory>[1]) => [...run(days({ A: c }), { lowDays: 7, ...a }).keep];
    expect(keep({ minFromLowPct: 10 })).toEqual(["A"]);
    expect(keep({ minFromLowPct: 12 })).toEqual([]);
    expect(keep({ minLowDaysAgo: 3, maxLowDaysAgo: 3 })).toEqual(["A"]);
    expect(keep({ maxLowDaysAgo: 2 })).toEqual([]);
    const r = run(days({ A: c }), { lowDays: 7, minFromLowPct: 10, minLowDaysAgo: 3, maxLowDaysAgo: 3 });
    expect(r.conds[0]).toBe("오늘 종가가 최근 7거래일 최저가보다 10% 이상 위 · 최근 7거래일 최저가가 3거래일 전");
    expect(r.extra.get("7일저점대비%")?.get("A")).toBe(11.1);
  });

  it("고점 대비: '고점에서 15% 넘게 빠진'", () => {
    const c = [100, 110, 120, 108, 100]; // 고점 120 × 1.01 = 121.2 → 오늘 −17.5%
    expect([...run(days({ A: c }), { highDays: 5, maxFromHighPct: -15 }).keep]).toEqual(["A"]);
    expect([...run(days({ A: c }), { highDays: 5, maxFromHighPct: -20 }).keep]).toEqual([]);
  });

  it("봉 순서: 음음양 · 마지막 봉이 첫 봉 몸통 위를 넘음 · 도지", () => {
    expect(normSeq("음봉 음봉 양봉", "양음도*")).toBe("음음양");
    expect(normSeq("음 ? 양", "양음도*")).toBe("음*양");
    expect(normSeq("abc", "양음도*")).toBeNull();
    // 시가 = 전날 종가라서 봉 색 = 전날 대비 방향
    expect([...run(days({ A: [100, 98, 96, 99] }), { candleSeq: "음음양" }).keep]).toEqual(["A"]);
    expect([...run(days({ A: [100, 98, 96, 99] }), { candleSeq: "음음양", seqBreaksFirst: true }).keep]).toEqual([]); // 99 < 첫 음봉 시가 100
    expect([...run(days({ A: [100, 98, 96, 101] }), { candleSeq: "음음양", seqBreaksFirst: true }).keep]).toEqual(["A"]);
    expect([...run(days({ A: [100, 98, 96, 99] }), { candleSeq: "양음양" }).keep]).toEqual([]);
    const doji = days({ A: [100, 98, 96, 96.1] }, { A: [{}, {}, {}, { open: 96.0 }] }); // 몸통 0.1, 고가−저가 약 1.9
    expect([...run(doji, { candleSeq: "음음도" }).keep]).toEqual(["A"]);
    expect(run(doji, { candleSeq: "음음도" }).conds[0]).toBe("봉 순서 음봉 → 음봉 → 도지(오늘)");
  });

  it("등락 순서: 2일 연속 하락 후 2일 연속 5~10% 상승", () => {
    expect([...run(days({ A: [100, 97, 94, 99.6, 106] }), { changeSeq: "하하상상", seqUpMinPct: 5, seqUpMaxPct: 10 }).keep]).toEqual(["A"]);
    expect([...run(days({ A: [100, 97, 94, 99.6, 102.6] }), { changeSeq: "하하상상", seqUpMinPct: 5, seqUpMaxPct: 10 }).keep]).toEqual([]); // 마지막 날 +3%
  });

  it("상승 장악형: 어제 음봉 몸통을 오늘 양봉이 완전히 덮음", () => {
    expect([...run(days({ A: [100, 100, 97, 101] }), { engulfing: "bullish" }).keep]).toEqual(["A"]); // 어제 100→97, 오늘 97→101
    expect([...run(days({ A: [100, 100, 97, 99] }), { engulfing: "bullish" }).keep]).toEqual([]); // 99 < 어제 시가 100
  });

  it("우상향: 추세선에 붙어 꾸준히 오른 종목만 — 출렁이다 오른 종목은 빠짐 (2026-12-12 기록)", () => {
    const steady = Array.from({ length: 30 }, (_, i) => 100 * 1.01 ** i); // 매일 +1%
    const zig = [...Array.from({ length: 10 }, (_, i) => 100 + i), ...Array.from({ length: 8 }, (_, i) => 109 - (i + 1) * 3), ...Array.from({ length: 12 }, (_, i) => 85 + (i + 1) * 4.5)]; // 끝은 +39%지만 중간에 −22%
    expect(trendFit(steady).r2).toBeCloseTo(1, 5);
    expect(trendFit(zig).r2).toBeLessThan(0.3);
    expect(maxDrawdown(zig)).toBeCloseTo((1 - 85 / 109) * 100, 5);
    const d = days({ A: steady, B: zig });
    expect([...run(d, { trend: "up", trendDays: 30 }).keep]).toEqual(["A"]);
    expect([...run(d, { maxDrawdownPct: 15, trendDays: 30 }).keep]).toEqual(["A"]);
    expect(run(d, { trend: "up", trendDays: 30 }).conds[0]).toBe("최근 30거래일 꾸준히 상승(우상향) — 추세선에 붙은 정도 70% 이상");
    expect([...run(days({ A: [...steady].reverse() }), { trend: "up", trendDays: 30 }).keep]).toEqual([]);
  });

  it("이평선 정배열: 종가 > 5일 > 20일 > 60일 > 120일", () => {
    const up = Array.from({ length: 130 }, (_, i) => 100 * 1.005 ** i);
    const d = days({ A: up, B: [...up].reverse() });
    expect([...run(d, { maAligned: "bull" }).keep]).toEqual(["A"]);
    expect([...run(d, { maAligned: "bear" }).keep]).toEqual(["B"]);
  });

  it("N일 하락 후 오늘 반등: 어제까지 5일 −20% 이하 + (오늘 조건은 기존 오늘 등락 조건과 함께)", () => {
    const a = [100, 100, 100, 100, 95, 90, 85, 80, 78, 84]; // 어제까지 5일 −22%
    const b = [100, 100, 100, 100, 99, 98, 97, 96, 95, 100];
    const r = run(days({ A: a, B: b }), { priorDays: 5, maxPriorReturnPct: -20 });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.extra.get("앞5일%")!.get("A")).toBeLessThan(-20);
  });

  it("어제까지 3일 이상 연속 하락", () => {
    const r = run(days({ A: [10, 10, 9, 8, 7, 8], B: [10, 10, 9, 10, 9, 10] }), { priorDownStreak: 3 });
    expect([...r.keep]).toEqual(["A"]);
  });

  it("오늘이 10일 중 최저 (장중 저가)", () => {
    const r = run(days({ A: [20, 19, 18, 17, 16, 15, 14, 13, 12, 11], B: [10, 11, 12, 13, 14, 15, 16, 17, 18, 19] }), { lowestInDays: 10 });
    expect([...r.keep]).toEqual(["A"]);
  });

  it("윗꼬리 (장중 올랐다 밀림) + 어제 음봉", () => {
    const d = days({ A: [100, 98, 99], B: [100, 102, 103] }, { A: [{}, {}, { high: 110 }] });
    const r = run(d, { minUpperWickPct: 5, prevCandle: "bearish" });
    expect([...r.keep]).toEqual(["A"]);
  });

  it("시가 대비 저가 −5% · 고가 대비 종가 −5% (꼬리와 다른 조건, 부호를 잘못 줘도 '낮음'으로)", () => {
    // A: 시가 100 → 저가 94 → 종가 99 (아랫꼬리는 5% 남짓이지만 시가 대비 저가 −6%)
    // B: 시가 100 → 고가 108 → 종가 101 (고가 대비 종가 −6.5%)
    const d = days({ A: [100, 100, 99], B: [100, 100, 101] }, { A: [{}, {}, { open: 100, low: 94, high: 100 }], B: [{}, {}, { open: 100, high: 108, low: 100 }] });
    expect([...run(d, { maxLowVsOpenPct: -5 }).keep]).toEqual(["A"]);
    expect([...run(d, { maxLowVsOpenPct: 5 }).keep]).toEqual(["A"]);
    expect([...run(d, { maxCloseVsHighPct: -5 }).keep]).toEqual(["B"]);
    expect(run(d, { maxLowVsOpenPct: -5 }).conds[0]).toContain("장중 저가가 시가보다 5% 이상 낮음");
  });

  it("아랫꼬리가 몸통의 3배 이상 (망치형)", () => {
    // A: 시가 100 종가 101(몸통 1) 저가 96(아랫꼬리 4) → 4배 / B: 시가 100 종가 104(몸통 4) 저가 98(아랫꼬리 2) → 0.5배
    const d = days({ A: [100, 100, 101], B: [100, 100, 104] }, { A: [{}, {}, { open: 100, low: 96, high: 101 }], B: [{}, {}, { open: 100, low: 98, high: 104 }] });
    const r = run(d, { minLowerWickToBody: 3 });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.extra.get("아랫꼬리/몸통")!.get("A")).toBe(4);
  });

  it("거래량 배수 범위 + 거래량 연속 감소", () => {
    const vol = (xs: number[]) => xs.map((v) => ({ volume: v, tradeValue: v * 1e6 }));
    const d = days({ A: Array(25).fill(100), B: Array(25).fill(100) }, { A: vol([...Array(24).fill(100), 700]), B: vol([...Array(22).fill(100), 90, 80, 70]) });
    expect([...run(d, { minVolRatio: 5, maxVolRatio: 9, volumeBasis: "volume" }).keep]).toEqual(["A"]);
    expect([...run(d, { volumeDownDays: 3 }).keep]).toEqual(["B"]);
  });

  it("외국인·기관 동시 순매수 금액", () => {
    const f = (code: string, fo: number, ins: number) => ({ market: "KOSPI" as const, code, name: code, foreign: [fo * 1e8, 0] as [number, number], institution: [ins * 1e8, 0] as [number, number] });
    const flows = [{ basDd: "1", savedAt: 0, rows: [f("A", 120, 110), f("B", 300, 20)] }];
    const r = applyFlows(flows, { minForeignNetEok: 100, minInstNetEok: 100 });
    expect([...r.keep]).toEqual(["A"]);
    expect(applyFlows(flows, { minForeignInstNetEok: 300 }).keep.has("B")).toBe(true);
  });

  // ── 2026-12-12 검토 반영 ──
  const fl = (code: string, fo: number, ins = 0) => ({ market: "KOSDAQ" as const, code, name: code, foreign: [fo * 1e8, 0] as [number, number], institution: [ins * 1e8, 0] as [number, number] });

  it("수급: 요청 기간보다 자료가 모자라거나 시세보다 늦으면 결과 대신 문제를 알림", () => {
    const dates = Array.from({ length: 20 }, (_, i) => `202611${String(i + 1).padStart(2, "0")}`);
    const three = dates.slice(-3).map((d) => ({ basDd: d, savedAt: 0, rows: [fl("A", 50)] }));
    const short = applyFlows(three, { minForeignNetEok: 10, netDays: 20 }, dates);
    expect(short.problem).toBe("최근 20거래일 중 3거래일의 수급 자료만 있어서 정확한 합계를 계산할 수 없어요");
    expect(short.keep.size).toBe(0);
    const late = applyFlows([{ basDd: "20261127", savedAt: 0, rows: [fl("A", 50)] }], { minForeignNetEok: 10 }, ["20261127", "20261130"]);
    expect(late.problem).toContain("수급 자료가 11/27까지만 있어서 11/30 기준으로");
    const ok = applyFlows([{ basDd: "20261130", savedAt: 0, rows: [fl("A", 50)] }], { minForeignNetEok: 10 }, ["20261127", "20261130"]);
    expect(ok.problem).toBeUndefined();
    expect([...ok.keep]).toEqual(["A"]);
  });

  it("수급 금액순 정렬값: 조건에 쓴 투자자 기준 (외국인·기관을 같이 걸면 합)", () => {
    const x = { f: 158e8, i: 20e8, p: -5e8 };
    expect(flowSortValue({ minForeignNetEok: 10 }, x)).toBe(158e8);
    expect(flowSortValue({ minInstNetEok: 10 }, x)).toBe(20e8);
    expect(flowSortValue({ minForeignNetEok: 10, minInstNetEok: 10 }, x)).toBe(178e8);
    expect(flowSortValue({ minIndividualNetEok: -10 }, x)).toBe(-5e8);
    const r = applyFlows([{ basDd: "1", savedAt: 0, rows: [fl("A", 21), fl("B", 158), fl("C", 51)] }], { minForeignNetEok: 10 });
    const order = [...r.keep].sort((p, q) => flowSortValue({ minForeignNetEok: 10 }, r.sums.get(q)!) - flowSortValue({ minForeignNetEok: 10 }, r.sums.get(p)!));
    expect(order).toEqual(["B", "C", "A"]);
  });

  it("시가=종가인 봉은 양봉도 음봉도 아님 (수정 비율 곱셈 오차로 판정이 바뀌던 것)", () => {
    const c = [100, 97.3, 95.1, 98.7]; // 등락률이 1이 아닌 비율로 이어져도
    const d = days({ A: c }, { A: [{}, {}, {}, { open: 98.7 }] });
    expect([...run(d, { candle: "bullish" }).keep]).toEqual([]);
    expect([...run(d, { candle: "bearish" }).keep]).toEqual([]);
    expect([...run(d, { candleSeq: "음음도" }).keep]).toEqual(["A"]);
    // 가운데 날(수정 비율 ≠ 1)도: 시가=종가면 '양'·'음' 어느 쪽도 아님
    const mid = days({ A: [100, 97.3, 95.1, 98.7] }, { A: [{}, {}, { open: 95.1 }, {}] });
    expect([...run(mid, { candleSeq: "음양" }).keep]).toEqual([]);
    expect([...run(mid, { candleSeq: "양양" }).keep]).toEqual([]);
    expect([...run(mid, { candleSeq: "도양" }).keep]).toEqual(["A"]);
  });

  it("수정 종가: 1→5 액면분할이 있어도 실제 변동 0%", () => {
    const A = adjustedCloses([50_000, 50_000, 10_000], [0, 0, 0]);
    expect(A).toEqual([10_000, 10_000, 10_000]);
    expect((A[2] / A[0] - 1) * 100).toBe(0);
  });
});

describe("2026-12-14 아버지 기록에서 나온 조건", () => {
  it("N일 하락 후 M일 상승: 앞 구간이 M거래일 전에서 끝남 (뒤 상승과 안 겹침)", () => {
    const c = [...Array.from({ length: 21 }, (_, i) => 100 - 1.25 * i), 80, 86, 92]; // 20일 -25% 뒤 3일 상승
    const d = days({ A: c });
    expect(run(d, { priorDays: 20, maxPriorReturnPct: -20, priorEndDaysAgo: 3 }).keep.has("A")).toBe(true);
    expect(run(d, { priorDays: 20, maxPriorReturnPct: -20 }).keep.has("A")).toBe(false); // 어제까지면 상승 이틀이 섞여 -11.8%
    expect(run(d, { priorDays: 20, maxPriorReturnPct: -20, priorEndDaysAgo: 3 }).conds[0]).toBe("3거래일 전까지 20거래일 등락 -20% 이하");
    expect(historyDaysNeeded({ priorDays: 20, maxPriorReturnPct: -20, priorEndDaysAgo: 3 })).toBe(25);
  });

  it("이평선 여러 개 차례로 교차: 오늘 5 > 20 > 60이고 마지막 교차가 최근", () => {
    const v = (k: number) => {
      const c: number[] = [];
      let x = 100;
      for (let i = 0; i < 80; i++) {
        c.push(x);
        x *= 0.995;
      }
      for (let i = 0; i < k; i++) c.push((x *= 1.02));
      return c;
    };
    const a = { maCross: "golden" as const, maCrossList: [60, 5, 20], crossWithinDays: 5 };
    expect(run(days({ A: v(16) }), a).keep.has("A")).toBe(true); // 20일선이 60일선을 막 넘음
    expect(run(days({ A: v(10) }), a).keep.has("A")).toBe(false); // 아직 20일선 < 60일선
    expect(run(days({ A: v(16) }), a).conds[0]).toBe("5일선 > 20일선 > 60일선 차례로 올라섬 — 그 교차(골든크로스) 중 마지막이 최근 5거래일 안");
    expect(maChain([5])).toBeNull();
    expect(maChain([20, 5, 5, 1, 60])).toEqual([5, 20, 60]);
  });

  it("이평선 간격: 5일선이 9일선보다 N% / 1이면 종가 (이격도)", () => {
    const d = days({ A: [...Array(20).fill(100), ...Array(5).fill(70)], B: Array(25).fill(100) });
    const r = run(d, { maGapFast: 5, maGapSlow: 9, maxMaGapPct: -15 });
    expect([...r.keep]).toEqual(["A"]); // 70 ÷ 83.3 → -16%
    expect(r.extra.get("5일선/9일선%")?.get("A")).toBe(-16);
    expect(run(d, { maGapFast: 5, maGapSlow: 9, maxMaGapPct: -20 }).keep.size).toBe(0);
    expect(run(d, { maGapFast: 1, maGapSlow: 20, maxMaGapPct: -20 }).conds[0]).toBe("오늘 종가가 20일선보다 -20% 이하");
    expect(gapPair(20, 1)).toEqual([1, 20]);
    expect(gapPair(9, 5)).toEqual([5, 9]);
    expect(gapPair(20, 20)).toEqual([1, 20]);
  });

  it("어제 망치형 (어제 아랫꼬리 ÷ 몸통)", () => {
    const c = [100, 100, 100, 101, 103];
    const d = days({ A: c, B: c }, { A: [{}, {}, {}, { low: 95 }, {}] }); // 어제 시가 100·종가 101·저가 95 → 꼬리 5배
    const r = run(d, { prevMinLowerWickToBody: 2, candle: "bullish" });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.conds).toContain("어제 아랫꼬리가 몸통의 2배 이상");
  });

  it("FVG: 첫 봉 고가 < 셋째 봉 저가, 기본은 아직 안 메운 것만", () => {
    const fresh = days({ A: [...Array(10).fill(100), 105, 110] }); // 고가 101 < 저가 108.9
    const r = run(fresh, { fvg: "bullish" });
    expect(r.keep.has("A")).toBe(true);
    expect(r.extra.get("FVG%")?.get("A")).toBe(7.8);
    expect(r.extra.get("FVG며칠전")?.get("A")).toBe(0);
    const filled = days({ A: [...Array(10).fill(100), 105, 110, 100] }); // 다음 날 100으로 내려와 메움
    expect(run(filled, { fvg: "bullish" }).keep.has("A")).toBe(false);
    expect(run(filled, { fvg: "bullish", fvgFilledOk: true }).keep.has("A")).toBe(true);
    expect(run(fresh, { fvg: "bearish" }).keep.has("A")).toBe(false);
    expect(run(fresh, { fvg: "bullish", minFvgPct: 10 }).keep.has("A")).toBe(false);
  });

  it("저점 상승: 최근 20일 저점이 그 앞(5개월 안) 저점보다 X% 높음 — 오늘 종가가 저점보다 오른 폭과 다름", () => {
    const up = [...Array(40).fill(100), 90, ...Array(44).fill(100), ...Array(21).fill(115)]; // 앞 저점 89.1, 최근 저점 113.85
    const flat = Array(106).fill(100);
    const d = days({ A: up, B: flat });
    const r = run(d, { minLowRisePct: 10, maxLowRisePct: 50 });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.extra.get("저점상승%")?.get("A")).toBe(27.8);
    expect(r.conds[0]).toBe("최근 20거래일 저점이 그 앞(최대 105거래일 전까지) 저점보다 10%~50% 높음");
    expect(historyDaysNeeded({ minLowRisePct: 10 })).toBe(106);
  });
});

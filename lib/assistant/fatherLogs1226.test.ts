// 2026-12-24~26 아버지 질문 기록에서 나온 것: 조회 없이 지어낸 답, 그날 순매수, 하락 뒤 봉 순서, N연속 음봉, 망치형, 전일 종가보다 빠졌다 오름, 평균의 주어
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ask, fixAverageSubject, fixCandleRuns, fixHammer, fixInvestorDays, fixLowHighDays, fixPrevDayDrop, fixStockFacts, inventedResult, missedTurnSearch, needsLookup, reversalInTrend, staleCarry, streakToToday,
} from "./gemini";
import { applyFlows, applyHistory, buildSeries, type HistArgs, historyDaysNeeded, oneDayOnly } from "./historyConds";
import * as tools from "./tools";
import { fixScreenArgs, investorToday, TOOL_IMPL, withPriorEnd, type Ctx } from "./tools";

const S = "screen_stocks";
type Bar = { open: number; close: number; high: number; low: number; changePct: number };
const bar = (open: number, close: number, changePct: number, low = Math.min(open, close), high = Math.max(open, close)): Bar => ({ open, close, high, low, changePct });
const mk = (bars: Bar[]) => bars.map((b) => ({ rows: [{ market: "KOSDAQ" as const, code: "A", name: "가", change: 0, sector: "", tradeValue: 1e9, volume: 1, mktcap: 1, ...b }] }));
const hit = (bars: Bar[], a: HistArgs) => applyHistory(buildSeries(mk(bars), new Set(["A"])), a);

describe("조회 없이 지어낸 결과", () => {
  const made = "12월 24일(목) 마감 기준\n이렇게 찾았어요: 최근 60거래일 우하향 추세 + 반등 패턴\n- 총 3개 종목이 반등 패턴을 기록했어요.\n- 8.84% 오른 갤럭시아머니트리";
  it("찾은 결과처럼 쓴 글은 질문이 어떤 말이든 되돌림", () => {
    expect(inventedResult(made)).toBe(true);
    expect(needsLookup("하락추세에서 반등", made, 0)).toBe(true);
    expect(needsLookup("오늘 이동평균 5,20일선의 교차", "코스피 22개, 코스닥 29개로 총 51개예요.", 0)).toBe(true);
    expect(needsLookup("20거래일 저가에서 망치형캔들", "망치형은 12개 종목이에요.", 0)).toBe(true);
    expect(needsLookup("하락추세에서 반등", made, 1)).toBe(false);
  });
  it("못 한다는 답·뜻풀이·되묻기는 결과가 아님", () => {
    expect(inventedResult("12월 24일(목) 마감 기준, 순매수금액이 1.5~2배라는 조건은 도구로 확인할 수 있는 기능이 없어 찾을 수 없어요.")).toBe(false);
    expect(inventedResult("12월 24일 마감 기준, 5% 하락 조건은 걸 수 없어요.")).toBe(false);
    expect(needsLookup("망치형캔들이 뭐야?", "아랫꼬리가 몸통의 2배 이상인 봉이에요. 예를 들어 1,000원에서 900원까지 빠졌다가 돌아온 봉이에요.", 0)).toBe(false);
    expect(needsLookup("하락추세에서 반등", "며칠 동안의 하락을 볼까요?", 0)).toBe(false);
  });
  it("MACD는 이제 찾을 수 있으니 앞 대화처럼 '지원하지 않아요'라 하면 되돌림", () => {
    for (const q of ["Macd 교차", "MACD교차점", "Mscd교차", "OBV 상승 전환"]) expect(missedTurnSearch(q, "MACD 교차 조건은 걸 수 없어 찾을 수 없어요.")).toBe(true);
    expect(missedTurnSearch("MACD 데드크로스", "하락 전환은 아직 찾을 수 없어요.")).toBe(false);
    expect(missedTurnSearch("골든크로스", "찾을 수 없어요.")).toBe(false);
    expect(missedTurnSearch("Macd 교차", "MACD ▲ 종목은 19개예요.")).toBe(false);
  });
});

describe("며칠인지 말 없는 순매수는 그날 하루", () => {
  it("연속 일수가 없으면 그날 순매수 조건으로", () => {
    expect(fixScreenArgs({ investor: "foreignInst", investorSide: "buy", netDays: 1, todayChange: "up" })).toEqual({ minForeignNetEok: 0, minInstNetEok: 0, netDays: 1, todayChange: "up" });
    expect(investorToday({ investor: "foreign", investorSide: "sell" })).toEqual({ maxForeignNetEok: 0 });
    expect(investorToday({ investor: "individual" })).toEqual({ minIndividualNetEok: 0 });
    const streak = { investor: "foreign", investorSide: "buy", investorDays: 3 };
    expect(investorToday(streak)).toBe(streak);
  });
  it("AI가 채운 연속 일수는 새로 산 종목을 물을 때만 뺌", () => {
    const a = { investor: "foreignInst", investorSide: "buy", investorDays: 2 };
    const bare = { investor: "foreignInst", investorSide: "buy" };
    for (const q of ["외국인 기관이 순매수 하고 오른종목", "저점이고 외국인순매수", "외국인이 산 종목", "12월 24일 외국인 순매수", "3일 전 기관이 산 종목"]) expect(fixInvestorDays(S, a, q)).toEqual(bare);
    for (const q of ["외국인이 3일 연속 산 종목", "사흘 동안 외국인이 산", "외국인이 요즘 계속 사는 종목", "그중 외국인이 산 종목", "그럼 기관이 산 종목은?", "기관으로 해줘", "외국인 3일 순매수"]) expect(fixInvestorDays(S, a, q)).toBe(a);
  });
  it("연속 순매수 도구를 골라도 그날로", () => {
    expect(streakToToday("find_investor_streaks", { investor: "foreign", side: "buy", days: 2, market: "KOSPI" }, "외국인이 산 종목"))
      .toEqual({ name: S, args: { investor: "foreign", market: "KOSPI", investorSide: "buy", sortBy: "investorNet" } });
    expect(streakToToday("find_investor_streaks", { investor: "foreign", side: "buy", days: 3 }, "외국인이 3일 연속 산 종목").name).toBe("find_investor_streaks");
  });
  it("0억 이상은 산 종목만 (0원은 빼고), 글도 '순매수'", () => {
    const fl = (code: string, f: number, i: number, p = 0) => ({ market: "KOSPI" as const, code, name: code, foreign: [f, 0], institution: [i, 0], individual: [p, 0] });
    const flows = [{ basDd: "20261224", savedAt: 0, rows: [fl("A", 5e8, 1e8), fl("B", 0, 1e8), fl("C", 3e7, 2e7), fl("D", -1e8, -2e8, 3e8)] }] as never;
    const both = applyFlows(flows, { minForeignNetEok: 0, minInstNetEok: 0 });
    expect([...both.keep]).toEqual(["A", "C"]);
    expect(both.conds).toEqual(["오늘 외국인 순매수", "오늘 기관 순매수"]);
    const sell = applyFlows(flows, { maxForeignNetEok: 0 });
    expect([...sell.keep]).toEqual(["D"]);
    expect(sell.conds).toEqual(["오늘 외국인 순매도"]);
    const own = applyFlows(flows, { minIndividualNetEok: 0 });
    expect([...own.keep]).toEqual(["D"]);
    expect([...own.extra.keys()]).toEqual(["개인억", "외국인억", "기관억"]);
    expect(applyFlows(flows, { minForeignNetEok: 5 }).conds).toEqual(["오늘 외국인 순매수 5억 이상"]);
  });
  it("검색 전체: 어제도 산 종목이든 아니든 오늘 산 종목이 다 나옴", async () => {
    const price = (code: string, changePct: number) => ({ market: "KOSPI" as const, code, name: `회사${code}`, close: 1000, change: 0, changePct, sector: "", open: 990, high: 1010, low: 980, tradeValue: 2e9 });
    const fl = (code: string, v: number) => ({ market: "KOSPI" as const, code, name: code, foreign: [v, 1], institution: [v, 1], individual: [-2 * v, 1] });
    const dds = ["20261222", "20261223", "20261224"];
    const codes = ["100010", "100020", "100030"];
    const net: Record<string, number[]> = { "100010": [1e9, 1e9, 1e9], "100020": [-1e9, -1e9, 1e9], "100030": [1e9, 1e9, -1e9] };
    const ctx = {
      days: dds.map((basDd) => ({ basDd, savedAt: 0, rows: codes.map((c) => price(c, 1)) })),
      flows: dds.map((basDd, i) => ({ basDd, savedAt: 0, rows: codes.map((c) => fl(c, net[c][i])) })), ml: null,
    } as unknown as Ctx;
    const r = await TOOL_IMPL.screen_stocks(ctx, { investor: "foreignInst", investorSide: "buy", netDays: 1, todayChange: "up" });
    expect(r.cards!.items.map((x) => x.code).sort()).toEqual(["100010", "100020"]);
    const d = r.data as { conditions: string[]; stats: Record<string, unknown> };
    expect(d.conditions).toEqual(["오늘 외국인 순매수", "오늘 기관 순매수", "오늘 상승"]);
    expect(d.stats).toMatchObject({ count: 2, 찾은종목_평균등락pct: 1, 찾은종목_하락비율: "0%" });
    const streak = await TOOL_IMPL.screen_stocks(ctx, { investor: "foreignInst", investorSide: "buy", investorDays: 3 });
    expect(streak.cards!.items.map((x) => x.code)).toEqual(["100010"]);
  });
});

describe("하락 뒤 봉 순서", () => {
  it("'5거래일 이상하락 후 양봉 양봉' — 하락은 양봉 둘 앞에서 끝남", () => {
    expect(withPriorEnd({ priorDownStreak: 5, priorEndDaysAgo: 1, candleSeq: "양양" })).toMatchObject({ priorEndDaysAgo: 2 });
    expect(withPriorEnd({ priorDownStreak: 3, priceDirection: "up", priceDays: 2 })).toMatchObject({ priorEndDaysAgo: 2 });
    expect(withPriorEnd({ priorUpStreak: 3, candleSeq: "음음" })).toMatchObject({ priorEndDaysAgo: 2 });
    for (const a of [{ priorDownStreak: 3, candleSeq: "음음음양" }, { priorDownStreak: 3, candle: "bullish" }, { priorDownStreak: 3, candleSeq: "양" }]) expect(withPriorEnd(a)).toBe(a);
    const down = [100, 98, 96, 94, 92, 90].map((c, i) => bar(c + 1, c, i ? -2 : 0));
    const bars = [...down, bar(90, 92, 2.2), bar(92, 95, 3.3)];
    expect([...hit(bars, { priorDownStreak: 5, candleSeq: "양양" }).keep]).toEqual([]);
    const r = hit(bars, { priorDownStreak: 5, priorEndDaysAgo: 2, candleSeq: "양양" });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.conds).toEqual(["2거래일 전까지 5일 이상 연속 하락", "봉 순서 양봉 → 양봉(오늘)"]);
    expect([...hit(bars, { priorDownStreak: 6, priorEndDaysAgo: 2 }).keep]).toEqual([]);
    expect(historyDaysNeeded({ priorDownStreak: 20, priorEndDaysAgo: 5 })).toBe(27);
  });
  it("'3연속 음봉 후 양봉'은 봉 색", () => {
    expect(fixCandleRuns(S, { candle: "bullish", priorDownStreak: 3, limit: 10 }, "3연속 음봄 후 양봉")).toEqual({ limit: 10, candleSeq: "음음음양" });
    expect(fixCandleRuns(S, { priceDirection: "down", priceDays: 3 }, "3일 연속 음봉")).toEqual({ candleSeq: "음음음" });
    expect(fixCandleRuns(S, { priorDownStreak: 4, candle: "bullish", minTodayChangePct: 5 }, "음봉 4개 후 5% 이상 양봉")).toEqual({ candleSeq: "음음음음양", minTodayChangePct: 5 });
    expect(fixCandleRuns(S, {}, "음봉이 세번 연속 나온 뒤 양봉 양봉")).toEqual({ candleSeq: "음음음양양" });
    expect(fixCandleRuns(S, {}, "3일 연속 음봉 후 2일 연속 양봉")).toEqual({ candleSeq: "음음음양양" });
  });
  it("전날보다 내린 날·이미 맞는 것·이어지지 않은 봉은 그대로", () => {
    const same = { candleSeq: "음음음양" };
    expect(fixCandleRuns(S, same, "3연속 음봉 후 양봉")).toBe(same);
    const a = { priorDownStreak: 3, candle: "bullish" };
    for (const q of ["3일 연속 하락 후 양봉", "음봉 음봉 음봉 양봉", "10일 중 양봉 7개", "음봉 5일선 위", "20일 저점에서 5%양봉"]) expect(fixCandleRuns(S, a, q)).toBe(a);
  });
});

describe("망치형", () => {
  it("윗꼬리가 몸통의 절반 이하, 역망치형은 아랫꼬리가", () => {
    expect(fixHammer(S, { minLowerWickToBody: 2, market: "ALL" }, "망치형캔들")).toEqual({ minLowerWickToBody: 2, market: "ALL", maxUpperWickToBody: 0.5 });
    expect(fixHammer(S, { minUpperWickToBody: 2 }, "역 망치형")).toEqual({ minUpperWickToBody: 2, maxLowerWickToBody: 0.5 });
    expect(fixHammer(S, { prevMinLowerWickToBody: 2, candle: "bullish" }, "망치형 다음 양봉")).toEqual({ prevMinLowerWickToBody: 2, candle: "bullish", prevMaxUpperWickToBody: 0.5 });
    const plain = { minLowerWickToBody: 2 };
    expect(fixHammer(S, plain, "아랫꼬리가 몸통보다 2배")).toBe(plain);
  });
  it("계산: 윗꼬리가 길거나 몸통이 없으면 빠짐", () => {
    const h = { minLowerWickToBody: 2, maxUpperWickToBody: 0.5 };
    const y = bar(100, 100, 0);
    const good = hit([y, bar(100, 102, 2, 95, 103)], h);
    expect([...good.keep]).toEqual(["A"]);
    expect(good.conds).toEqual(["아랫꼬리가 몸통의 2배 이상", "윗꼬리는 몸통의 0.5배 이하"]);
    expect([...hit([y, bar(100, 102, 2, 95, 107)], h).keep]).toEqual([]); // 윗꼬리 5
    expect([...hit([y, bar(100, 100, 0, 95, 100)], h).keep]).toEqual([]); // 몸통 없음
    expect(oneDayOnly({ ...h, maxLowVsPrevPct: -5 })).toBe(true);
  });
  it("'20거래일 저가에서 망치형' — 최근 2일 최저가 아니라 20일 저점을 최근에", () => {
    // 저점 조건을 빠뜨린 경우 (lowDays만 있으면 아무것도 안 거름)
    const ham = { minLowerWickToBody: 2, maxUpperWickToBody: 0.5 };
    expect(fixLowHighDays(S, { ...ham, lowDays: 20 }, "20거래일 이후 저가에서 망치형캔들")).toEqual({ ...ham, lowDays: 20, maxLowDaysAgo: 3 });
    expect(fixLowHighDays(S, ham, "20일 저점에서 망치형")).toEqual({ ...ham, lowDays: 20, maxLowDaysAgo: 3 });
    expect(fixLowHighDays(S, { minFromLowPct: 5, lowDays: 20 }, "20일 저점에서 5%양봉")).toEqual({ minFromLowPct: 5, lowDays: 20 });
    expect(fixLowHighDays(S, { minCloseVsLowPct: 5 }, "20일 저가에서 5% 오른 종목")).toEqual({ minCloseVsLowPct: 5 });
    expect(fixLowHighDays(S, ham, "저가에서 망치형")).toEqual(ham);
    expect(fixLowHighDays(S, { lowDays: 20, lowestInDays: 1, minLowerWickToBody: 2 }, "20거래일 저가에서 망치형캔들")).toEqual({ lowDays: 20, maxLowDaysAgo: 3, minLowerWickToBody: 2 });
    expect(fixLowHighDays(S, { lowestInDays: 1, lowDays: 120 }, "120일중 저점이고 거래대금 100억 이상")).toEqual({ lowestInDays: 120 });
  });
});

describe("같은 저점이 두 번이면 가까운 날", () => {
  // 실제 봉 16개: 최저가 2,450원이 12/4와 12/22 두 번 — 등락률로 되짚은 값의 반올림 오차로 12/4만 저점이라 하던 것
  const rows = (last: number): Bar[] => ([
    [2835, 2785, -7.17, 2465, 2950], [2790, 2720, -2.33, 2450, 2990], [2715, 2880, 5.88, 2650, 2880], [2890, 3000, 4.17, 2815, 3070],
    [2990, 2610, -13, 2550, 2990], [2770, 2845, 9, 2690, 2900], [2830, 3000, 5.45, 2780, 3000], [2950, 2830, -5.67, 2795, 2950],
    [2850, 3090, 9.19, 2785, 3100], [3070, 3045, -1.46, 3000, 3275], [3045, 2925, -3.94, 2805, 3045], [2935, 2850, -2.56, 2805, 2935],
    [2885, 2810, -1.4, 2780, 2885], [2880, 2515, -10.5, last, 2880], [2580, 2775, 10.34, 2515, 2950], [2670, 2650, -4.5, 2535, 2670],
  ] as const).map(([o, c, p, l, h]) => bar(o, c, p, l, h));
  it("최근 3거래일 안의 저점으로 봄, 조금이라도 높으면 아님", () => {
    expect([...hit(rows(2450), { lowDays: 16, maxLowDaysAgo: 3 }).keep]).toEqual(["A"]);
    expect([...hit(rows(2455), { lowDays: 16, maxLowDaysAgo: 3 }).keep]).toEqual([]);
  });
});

describe("전일 종가보다 빠졌다 오름", () => {
  it("질문대로 두 조건, 갭·저가 대비는 아님", () => {
    expect(fixPrevDayDrop(S, { minTodayChangePct: 5 }, "전일종가보다  5%하락  하고 5%오른종목")).toEqual({ minTodayChangePct: 5, maxLowVsPrevPct: -5 });
    expect(fixPrevDayDrop(S, { changeSeq: "하상" }, "어제 종가 대비 3% 이상 빠졌다가 10% 이상 상승")).toEqual({ minTodayChangePct: 10, maxLowVsPrevPct: -3 });
    const a = { candle: "bullish" };
    for (const q of ["전일종가보다 5%갭하락  하고 양봉", "고가에서 5%하락 후 10%오름", "전일 종가보다 5% 하락한 저가에서 10% 오른"]) expect(fixPrevDayDrop(S, a, q)).toBe(a);
  });
  it("계산: 장중 저가 ÷ 전일 종가", () => {
    const days = [bar(100, 100, 0), bar(98, 106, 6, 94)];
    const r = hit(days, { maxLowVsPrevPct: -5 });
    expect([...r.keep]).toEqual(["A"]);
    expect(r.conds).toEqual(["장중 저가가 전일 종가보다 5% 이상 낮음"]);
    expect([...hit(days, { maxLowVsPrevPct: -7 }).keep]).toEqual([]);
    expect([...hit(days, { minHighVsPrevPct: 5 }).keep]).toEqual(["A"]);
    expect([...hit(days.slice(1), { maxLowVsPrevPct: -5 }).keep]).toEqual([]); // 상장 첫날은 전일 종가가 없음
  });
  it("새 질문이면 앞의 이 조건도 뗌", () => {
    const prev = { maxLowVsPrevPct: -5, minTodayChangePct: 5 };
    expect(staleCarry(prev, { ...prev, ml: "top", minTradeValueEok: 100 }, "ML상위 이고 거래대금 100억 이상")?.args).toEqual({ ml: "top", minTradeValueEok: 100 });
  });
});

describe("평균의 주어 (fixAverageSubject)", () => {
  it("찾은 종목의 평균을 시장 전체처럼 쓴 말", () => {
    const f = fixAverageSubject;
    expect(f("총 302개 종목이 나왔고, 오늘 전체 시장은 평균 1.32% 올랐어요.")).toBe("총 302개 종목이 나왔고, 오늘 찾은 종목은 평균 1.32% 올랐어요.");
    expect(f("전체 종목의 평균 등락률은 소폭 내림세(-0.03%)를 보였어요.")).toBe("찾은 종목의 평균 등락률은 소폭 내림세(-0.03%)를 보였어요.");
    expect(f("- 전체 종목의 12/24 평균 상승률은 2.68%예요.")).toBe("- 찾은 종목의 12/24 평균 상승률은 2.68%예요.");
    expect(f("- 전체 상승 종목들의 평균 상승률은 9.2%였어요.")).toBe("- 찾은 종목의 평균 상승률은 9.2%였어요.");
    expect(f("전체 종목의 기간 수익률 중간값은 6.5%예요.")).toBe("찾은 종목의 기간 수익률 중간값은 6.5%예요.");
    for (const ok of ["이 종목들의 평균 등락률은 +1.01%예요.", "전체 23개 종목이 이 조건에 해당했어요.", "전체 종목은 2,596개예요."]) expect(f(ok)).toBe(ok);
  });
});

describe("종목별 숫자 대조 (fixStockFacts)", () => {
  const items = [
    { name: "알체라", chg: 18.55, tv: 37, close: 1425, sub: "-9.2% → -3.1% → +18.6%" },
    { name: "제이케이시냅스", chg: 10.4, tv: 5, close: 552, sub: "-8.8% → -3.5% → +10.4%" },
    { name: "네오셈", chg: 8.03, tv: 183, close: 13450, sub: "-6.4% → -1.3% → +8.0%" },
    { name: "휴림로봇", chg: -0.6, tv: 96, close: 6660, sub: "오늘 -0.60%" },
    { name: "LS", chg: 5.8, tv: 387, close: 180000, sub: "오늘 +5.80% · 기간 +6.1%" },
    { name: "LS에코에너지", chg: 29.8, tv: 673, close: 51400, sub: "오늘 +29.80% · 20일 저점대비 +57.7%" },
  ];
  const f = (t: string, seen?: Map<string, number[]>) => fixStockFacts(t, items, seen);
  it("지어낸 등락률·종가·거래대금을 실제 값으로", () => {
    expect(f("- 눈에 띄는 종목으로는 15.2% 오른 알체라(14,200원, 거래대금 342억 원, ML 주의), 6.6% 오른 제이케이시냅스(4,500원), 6.7% 오른 네오셈(18,200원, 거래대금 591억 원) 등이 있어요."))
      .toBe("- 눈에 띄는 종목으로는 18.55% 오른 알체라(1,425원, 거래대금 37억 원, ML 주의), 10.4% 오른 제이케이시냅스(552원), 8.03% 오른 네오셈(13,450원, 거래대금 183억 원) 등이 있어요.");
    expect(f("8.89% 오른 휴림로봇(2,110원, 거래대금 116억 원)")).toBe("0.6% 내린 휴림로봇(6,660원, 거래대금 96억 원)");
    expect(f("- **네오셈**(KOSDAQ): 8.03% 상승, 종가 18,200원, 거래대금 591억 원")).toBe("- **네오셈**(KOSDAQ): 8.03% 상승, 종가 13,450원, 거래대금 183억 원");
    expect(f("네오셈(코스닥, +6.70%, 거래대금 591억원)")).toBe("네오셈(코스닥, +8.03%, 거래대금 183억원)");
  });
  it("맞는 숫자·다른 뜻의 숫자는 그대로", () => {
    for (const t of [
      "18.55% 오른 알체라(1,425원, 거래대금 37억 원), 8% 오른 네오셈(13,450원, 거래대금 약 183억 원)",
      "눈에 띄는 종목으로는 LS에코에너지(종가 51,400원, 거래대금 673억 원, 저점 대비 57.7% 상승) 등이 있어요.",
      "6.1% 오른 LS(KOSPI, 거래대금 387억 원)",
      "- **LS에코에너지**: 저점 대비 57.7% 상승, 평균 거래대금 120억 원",
      "이렇게 찾았어요: 5% 오른 네오셈(1원)",
      "5% 이상 오른 네오셈",
    ]) expect(f(t)).toBe(t);
    expect(f("3.3% 오른 네오셈", new Map([["네오셈", [3.3]]]))).toBe("3.3% 오른 네오셈"); // 조회 표에 있던 숫자
    expect(fixStockFacts("15.2% 오른 알체라", [{ name: "알체라", chg: 18.55 }])).toBe("15.2% 오른 알체라"); // 종가가 없는 목록(기간 순위 등)은 대조 안 함
  });
  it("'하락추세에서 반등'은 추세와 반등 패턴을 함께", () => {
    expect(reversalInTrend("find_reversal_patterns", { minDrop: 3, market: "KOSDAQ" }, "하락추세에서 반등")).toEqual({ name: S, args: { market: "KOSDAQ", trend: "down", reversalMinDrop: 5 } });
    expect(reversalInTrend("find_reversal_patterns", { minDrop: 3 }, "우상향 종목 중 3% 하락 후 반등")).toEqual({ name: S, args: { trend: "up", reversalMinDrop: 3 } });
    expect(reversalInTrend("find_reversal_patterns", { minDrop: 5 }, "반등 패턴 종목 알려줘").name).toBe("find_reversal_patterns");
  });
});

describe("질문 전체 흐름 (AI 응답 흉내)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const sse = (parts: unknown[]) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts } }], usageMetadata: { totalTokenCount: 10 } })}\n\n`, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  const start = (replies: unknown[][]) => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GEMINI_MODELS", "test-model");
    vi.spyOn(tools, "loadCtx").mockResolvedValue({ days: [{ basDd: "20261224", rows: [] }], flows: [], ml: null } as never);
    const conditions = ["최근 60거래일 우하향"];
    const screen = vi.spyOn(tools.TOOL_IMPL, "screen_stocks").mockImplementation(async () => ({ data: { basDd: "20261224", conditions }, cards: { title: "조건 (1종목)", items: [{ code: "1", name: "가", market: "KOSPI" as const, sub: "" }] } }) as never);
    const sent: { contents: { parts: { text?: string }[] }[]; toolConfig?: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, o: { body: string }) => {
      sent.push(JSON.parse(o.body));
      return sse(replies.shift() ?? [{ text: "끝" }]);
    }));
    return { screen, sent };
  };
  const made = [{ text: "12월 24일(목) 마감 기준\n이렇게 찾았어요: 우하향 + 반등\n총 3개 종목이고 갤럭시아머니트리는 8.84% 올랐어요." }];

  it("지어낸 답이면 다음엔 도구를 꼭 부르게 하고, 그다음은 다시 풀어 줌", async () => {
    const { screen, sent } = start([made, [{ functionCall: { name: S, args: { trend: "down" } } }], [{ text: "12월 24일 마감 기준\n총 1개 종목이에요." }]]);
    const reply = await ask([{ role: "user", text: "하락추세에서 반등" }]);
    expect(screen).toHaveBeenCalledTimes(1);
    expect(sent.map((b) => b.toolConfig)).toEqual([undefined, { functionCallingConfig: { mode: "ANY" } }, undefined]);
    expect(sent[1].contents.at(-1)!.parts[0].text).toContain("답할 질문: 하락추세에서 반등");
    expect(reply.text).toContain("총 1개 종목");
    expect(reply.text).not.toContain("갤럭시아머니트리");
  });
  it("그래도 조회 없이 결과를 말하면 내보내지 않음", async () => {
    const { screen } = start([made, made]);
    const reply = await ask([{ role: "user", text: "하락추세에서 반등" }]);
    expect(screen).not.toHaveBeenCalled();
    expect(reply.text).toBe("이번엔 자료를 조회하지 못해서 답을 보류했어요. 조건을 조금 바꿔서 다시 물어봐 주세요.");
    expect(reply.cards).toBeUndefined();
  });
  it("못 한다는 답은 도구를 억지로 부르지 않음", async () => {
    const no = [{ text: "12월 24일 마감 기준, 순매수금액이 1.5~2배라는 조건은 확인할 수 있는 기능이 없어 찾을 수 없어요." }];
    const { sent } = start([no, no]);
    const reply = await ask([{ role: "user", text: "순매수금액이 1.5~2배인 종목" }]);
    expect(sent.every((b) => b.toolConfig === undefined)).toBe(true);
    expect(reply.text).toContain("찾을 수 없어요");
  });
});

// 2026-12-27~2027-01-01 아버지 질문 기록: 고가에서 N% 이내, 하나씩 더한 조건, 평균거래량 배수, 거래대금 범위, 고가·저가 폭, 못 건 조건 밝히기
// 질문과 args 는 기록에 남은 그대로 (AI 가 실제로 넣은 조건)
import { afterEach, describe, expect, it, vi } from "vitest";
import * as tools from "./tools";
import { ask, fixNumbers } from "./gemini";
import { keepDate, keepPrev, staleCarry } from "./carry";
import { applyHistory, buildSeries, type HistArgs, oneDayOnly } from "./historyConds";
import { fixPriceRange, fixTodayRise, fixTotals, fixTradeRange, fixVolRatio, fixWithin, numbersIn, plain, unmetNotes } from "./saidConds";
import { TOOL_DECLS, TOOL_IMPL, type Ctx } from "./tools";

const S = "screen_stocks";
type Args = Record<string, unknown>;
const KNOWN = new Set(Object.keys(TOOL_DECLS.find((d) => d.name === S)!.parameters.properties));

describe("고가에서 N% 이내", () => {
  const f = (a: Args, q: string) => fixWithin(S, a, q);
  it("거꾸로 들어간 것('3% 이상 낮음')을 안쪽으로", () => {
    for (const q of ["고가에서 3%이내의 꼬리", "고가에서 3%이내로 하락", "고가에서 3 이내로 하락", "고가대비 3프로 이내", "고가에서 -3% 이내", "종가가 고가에서 3% 안쪽", "고가와 종가 차이가 3% 이내"])
      expect(f({ maxCloseVsHighPct: -3 }, q), q).toEqual({ minCloseVsHighPct: -3 });
  });
  it("말없이 빠진 것은 채움, 기간 최고가로 넣은 것도 그날 고가로", () => {
    expect(f({ minTodayChangePct: 7, maxTodayChangePct: 20 }, "12월23일 고가에서  1%이내 하락  후 7%~20%상승")).toEqual({ minTodayChangePct: 7, maxTodayChangePct: 20, minCloseVsHighPct: -1 });
    expect(f({ minTodayChangePct: 7, maxTodayChangePct: 20 }, "고가에서 2%이내의 하락 하고 7~20% 오른종목")).toMatchObject({ minCloseVsHighPct: -2, minTodayChangePct: 7 });
    expect(f({ minFromHighPct: 0, maxCloseVsHighPct: -3 }, "고가에서 3%이내로 하락")).toEqual({ minCloseVsHighPct: -3 });
  });
  it("1~3% 하락은 그 사이", () => {
    for (const q of ["고가에서 1~3%  이내로 하락  후 7~20%  오른종목", "12월29일 고가에서 1~3%하락후 7%~20%오르고  거래대금은 2배이상", "고가에서 1%~3% 하락", "고가에서 -1~-3%"])
      expect(f({ maxCloseVsHighPct: -1 }, q), q).toEqual({ minCloseVsHighPct: -3, maxCloseVsHighPct: -1 });
  });
  it("'5% 하락'·'5% 이상 하락'은 지금처럼 그보다 더 빠진 것", () => {
    for (const q of ["12월24일 고가에서 5%  하락 후 10%오른종목", "고가에서 5% 이상 하락", "고가에서 -5%", "고가에서 -5% 이하", "고가에서-5%종가"])
      expect(f({ maxCloseVsHighPct: -5 }, q), q).toEqual({ maxCloseVsHighPct: -5 });
    expect(f({ maxCloseVsHighPct: -5 }, "12월24일 고가에서 5%ㅇ")).toEqual({ maxCloseVsHighPct: -5 });
  });
  it("전일·20일·52주 고가, 고가 말이 없는 질문은 그날 고가 조건을 넣지 않음", () => {
    for (const q of ["전일 고가보다 3% 이내", "20일 고가에서 3% 이내", "52주 고가에서 3% 이내", "7~20% 오른 종목", "거래대금 100억 이내", "신고가 종목"])
      expect(f({ limit: 10 }, q), q).toEqual({ limit: 10 });
  });
  it("윗꼬리·아랫꼬리 N% 이내", () => {
    expect(f({ maxCloseVsHighPct: -3 }, "윗꼬리 3%이내")).toEqual({ maxUpperWickPct: 3 });
    expect(f({ minUpperWickPct: 1 }, "윗꼬리 1%이내 이고 7~15% 오른종목")).toEqual({ maxUpperWickPct: 1 });
    expect(f({}, "윗꼬리가 1~3%")).toEqual({ minUpperWickPct: 1, maxUpperWickPct: 3 });
    expect(f({}, "아랫꼬리 2% 이하")).toEqual({ maxLowerWickPct: 2 });
    expect(f({ minUpperWickPct: 5 }, "윗꼬리 5% 이상")).toEqual({ minUpperWickPct: 5 });
    expect(f({ minCloseVsHighPct: -3 }, "윗꼬리 3%이내")).toEqual({ minCloseVsHighPct: -3, maxUpperWickPct: 3 }); // 앞 질문에서 이어받은 조건은 둠
  });
  it("고점·저점의 '이내'도 방향만 바로잡음", () => {
    expect(f({ maxFromHighPct: -5, highDays: 20 }, "고점에서 5% 이내")).toEqual({ minFromHighPct: -5, highDays: 20 });
    expect(f({ minFromLowPct: 5, lowDays: 120 }, "6개월 저점에서 5% 안쪽")).toEqual({ maxFromLowPct: 5, lowDays: 120 });
    expect(f({ minFromLowPct: 10 }, "저점에서 10% 상승")).toEqual({ minFromLowPct: 10 });
  });
});

describe("조건 계산", () => {
  const bar = (code: string, open: number, high: number, low: number, close: number, changePct: number, volume = 1000) => ({ market: "KOSDAQ" as const, code, name: code, change: 0, sector: "", tradeValue: 1e9, mktcap: 1, open, high, low, close, changePct, volume });
  const flat = ["A", "B", "C", "D"].map((c) => bar(c, 100, 101, 99, 100, 0));
  // A: 고가 = 종가, B: 고가에서 3% 낮음, C: 2% 낮음, D: 5% 낮음
  const last = [bar("A", 100, 110, 100, 110, 10), bar("B", 100, 100, 95, 97, -3), bar("C", 100, 100, 95, 98, -2), bar("D", 100, 120, 100, 114, 14)];
  const run = (a: HistArgs, days = [...Array(6).fill({ rows: flat }), { rows: last }]) => applyHistory(buildSeries(days, new Set(["A", "B", "C", "D"])), a);
  it("고가에서 3% 이내(경계 포함)·1~3%", () => {
    expect([...run({ minCloseVsHighPct: -3 }).keep]).toEqual(["A", "B", "C"]);
    expect(run({ minCloseVsHighPct: -3 }).conds).toEqual(["종가가 장중 고가에서 3% 이내"]);
    expect([...run({ minCloseVsHighPct: -3, maxCloseVsHighPct: -1 }).keep]).toEqual(["B", "C"]);
    expect(run({ minCloseVsHighPct: -1, maxCloseVsHighPct: -3 }).conds).toEqual(["종가가 장중 고가보다 1~3% 낮음"]); // 거꾸로 줘도
    expect([...run({ maxCloseVsHighPct: -5 }).keep]).toEqual(["D"]);
    expect(oneDayOnly({ minCloseVsHighPct: -3 })).toBe(true);
  });
  it("윗꼬리 N% 이하", () => {
    expect([...run({ maxUpperWickPct: 1 }).keep]).toEqual(["A", "B", "C"]);
    expect(run({ minUpperWickPct: 1, maxUpperWickPct: 7 }).conds[0]).toContain("1%~7%");
  });
  it("최근 N거래일 고가·저가 폭 — 거래가 없던 날이 있으면 뺌", () => {
    // 앞 4일은 고가 101·저가 99, 마지막 날까지 A 110÷99, B·C 101÷95(6.32%), D 120÷99
    expect([...run({ rangeDays: 5, maxRangePct: 6.4 }).keep]).toEqual(["B", "C"]);
    expect([...run({ rangeDays: 5, maxRangePct: 6.3 }).keep]).toEqual([]);
    const halted = [...Array(5).fill({ rows: flat }), { rows: flat.map((b) => (b.code === "B" ? { ...b, volume: 0 } : b)) }, { rows: last }];
    expect([...run({ rangeDays: 5, maxRangePct: 6.4 }, halted).keep]).toEqual(["C"]);
    expect([...run({ rangeDays: 1, maxRangePct: 6 }, halted).keep]).toEqual(["B", "C"]);
  });
});

describe("기준을 잘못 고른 조건", () => {
  it("'7~20% 오른'은 그날 등락 — 기간을 말했거나 앞 질문이 기간이면 그대로", () => {
    const a = { minPeriodReturnPct: 7, periodDays: 20, maxPeriodReturnPct: 20, maxCloseVsHighPct: -3 };
    expect(fixTodayRise(S, a, "고가에서 3이내로 하락 후 7~20%오른종목")).toEqual({ maxCloseVsHighPct: -3, minTodayChangePct: 7, maxTodayChangePct: 20 });
    expect(fixTodayRise(S, a, "20일 동안 7~20% 오른 종목")).toBe(a);
    expect(fixTodayRise(S, a, "7~20% 오른 종목", { periodDays: 20, minPeriodReturnPct: 5 })).toBe(a);
    expect(fixTodayRise(S, a, "거래대금 100억")).toBe(a);
  });
  it("평균거래량·거래대금의 몇 배", () => {
    expect(fixVolRatio(S, { volumeBasis: "volume", volumeUpDays: 1, minTodayChangePct: 5 }, "20일 평균거래량의 2배")).toEqual({ volumeBasis: "volume", minTodayChangePct: 5, minVolRatio: 2 });
    expect(fixVolRatio(S, {}, "20일평균 거래대금 보다 2배 이상")).toEqual({ volumeBasis: "value", minVolRatio: 2 });
    expect(fixVolRatio(S, {}, "거래대금 20잏 평균 보다 2배이상")).toEqual({ volumeBasis: "value", minVolRatio: 2 });
    expect(fixVolRatio(S, { minTradeValueEok: 100 }, "거래대금 100억 이상이고 거래량 두배")).toEqual({ minTradeValueEok: 100, volumeBasis: "volume", minVolRatio: 2 });
    expect(fixVolRatio(S, {}, "평균 거래량보다 5~9배")).toEqual({ volumeBasis: "volume", minVolRatio: 5, maxVolRatio: 9 });
    for (const q of ["아랫꼬리가 몸통보다 3배", "순매수 거래량이 20일 평균 보다 5배 증가한 종목", "거래량이 3일 연속 증가", "거래대금 100억"]) expect(fixVolRatio(S, { limit: 5 }, q), q).toEqual({ limit: 5 });
  });
  it("거래대금 범위·위쪽 제한", () => {
    const a = { minTradeValueEok: 500, minTodayChangePct: 7 };
    for (const q of ["거래대금이 500억~1000억", "거래대금 500~1,000억", "거래대금 500억에서 1000억 사이", "거래대금 500억 이상 1000억 이하", "거래대금 500억~천억"])
      expect(fixTradeRange(S, a, q), q).toEqual({ ...a, maxTradeValueEok: 1000 });
    expect(fixTradeRange(S, { minTradeValueEok: 100 }, "거래대금 100억 이하")).toEqual({ maxTradeValueEok: 100 });
    for (const q of ["거래대금 1,000억", "500억이상", "거래대금 100억이상", "시가총액 500억~1000억", "외국인 순매수 10억~50억", "거래대금 50억 이상이고 5~15% 오른"]) expect(fixTradeRange(S, a, q), q).toBe(a);
  });
  it("고가와 저가의 폭", () => {
    expect(fixPriceRange(S, { limit: 10, market: "ALL", maxDrawdownPct: 5, periodDays: 5 }, "죄근5거래일중 고가와 저가의 폭이 작은종목")).toEqual({ limit: 10, market: "ALL", rangeDays: 5, sortBy: "rangeAsc" });
    expect(fixPriceRange(S, {}, "최근 10일 고가와 저가 차이가 5% 이내로 작은 종목")).toEqual({ rangeDays: 10, maxRangePct: 5, sortBy: "rangeAsc" });
    expect(fixPriceRange(S, {}, "최근 5거래일중 고가-저가 의 값이 가장 은날이")).toEqual({ rangeDays: 5, sortBy: "rangeAsc" });
    expect(fixPriceRange(S, {}, "오늘 고가 저가 폭이 큰 종목")).toEqual({ rangeDays: 1, sortBy: "rangeDesc" });
    expect(fixPriceRange(S, { rangeDays: 5, minGapPct: 5 }, "5% 갭상승")).toEqual({ minGapPct: 5 }); // 말하지 않은 폭
    expect(fixPriceRange(S, { rangeDays: 5, sortBy: "rangeAsc", minTradeValueEok: 100 }, "거래대금 100억", { rangeDays: 5 })).toMatchObject({ rangeDays: 5 });
  });
  it("말투 정리", () => {
    expect(plain("거래대금 1천억 두 배 10프로 1.5조")).toBe("거래대금1000억2배10%15000억");
    expect([...numbersIn("12월29일 거래대금이 20일평균 5배이고 200억이상")]).toEqual([5, 200]);
  });
});

describe("이어 묻기: 하나씩 더하는 조건", () => {
  const rise = { minTodayChangePct: 7, maxTodayChangePct: 20 };
  it("AI가 버린 앞 조건을 되살림", () => {
    expect(keepPrev(rise, { volumeBasis: "value", minVolRatio: 2, limit: 10, market: "ALL" }, "20일평균 거래대금 보다 2배 이상")?.args).toEqual({ ...rise, volumeBasis: "value", minVolRatio: 2, limit: 10, market: "ALL" });
    // '7~20%'의 위쪽만 빠진 것
    const prev = { ...rise, minVolRatio: 2, volumeBasis: "value", maxUpperWickPct: 3 };
    expect(keepPrev(prev, { minTodayChangePct: 7, maxUpperWickPct: 3, minTradeValueEok: 1000, minVolRatio: 2, volumeBasis: "value" }, "거래대금 1000억")?.args.maxTodayChangePct).toBe(20);
    expect(keepPrev({ ...rise, minTradeValueEok: 1000 }, { ...rise, minTradeValueEok: 500 }, "500억이상")).toBeNull(); // 빠진 게 없으면 그대로
  });
  it("조건이 둘 이상·새 신호·날짜·빼라는 말이면 AI 판단대로", () => {
    expect(keepPrev({ minTradeValueEok: 50 }, { ml: "top", minTodayChangePct: 5 }, "ML상위 이고 5% 오른")).toBeNull();
    expect(keepPrev(rise, { turnUp: "macd" }, "Macd교차")).toBeNull();
    expect(keepPrev(rise, { minLowerWickToBody: 2, maxUpperWickToBody: 0.5 }, "망치형캔들")).toBeNull();
    expect(keepPrev(rise, { minTradeValueEok: 100 }, "오늘 거래대금 100억 이상인 종목")).toBeNull();
    expect(keepPrev({ ...rise, minTradeValueEok: 50 }, { ...rise }, "거래대금은 빼고")).toBeNull();
    expect(keepPrev(null, { minTradeValueEok: 100 }, "거래대금 100억")).toBeNull();
    // 같은 값이라도 다시 말한 조건은 이번 질문의 조건 — 둘을 말했으니 새 질문
    expect(keepPrev({ ...rise, minVolRatio: 2 }, { ...rise, minCloseVsHighPct: -3, maxCloseVsHighPct: -1 }, "고가에서 1~3%  이내로 하락  후 7~20%  오른종목")).toBeNull();
  });
  it("같은 대화에서 새로 물은 질문에는 앞 조건을 붙이지 않음 (12월 초·중순 기록)", () => {
    const fresh: [Args, Args, string][] = [
      [{ minFromLowPct: 10, maxFromLowPct: 60, lowDays: 105 }, { volumeBasis: "volume", minVolRatio: 10 }, "거래량이 10배 이상 상승"],
      [{ minGapPct: 4 }, { todayChange: "up", limit: 10 }, "내일 상승하는  종목"],
      [{ minTradeValueEok: 100, priceDirection: "down", minTodayChangePct: 7, priceDays: 2 }, { maxLowVsOpenPct: -10 }, "시가보다 10%하락한 저가"],
      [{ minTodayChangePct: 5, maxTodayChangePct: 10 }, { minLowerWickPct: 5, maxUpperWickPct: 0.5 }, "윗꼬리가  없고 아랫꼬리가 5%이상"],
      [{ priceDays: 2, priceDirection: "up", investor: "foreignInst" }, { volumeBasis: "volume", minVolRatio: 3 }, "거래량이 3배 증가"],
      [{ minFromLowPct: 5, minTradeValueEok: 50 }, { lowestInDays: 63 }, "3개월중 최저가인 곳"],
    ];
    for (const [prev, args, q] of fresh) expect(keepPrev(prev, args, q), q).toBeNull();
    expect(keepPrev({ turnUp: "macd" }, { minTradeValueEok: 100 }, "거래대금 100억 이상")?.args).toEqual({ turnUp: "macd", minTradeValueEok: 100 });
  });
  it("질문이 말하지 않은 앞 조건을 AI가 바꿔 넣으면 앞 값으로", () => {
    const prev = { ...rise, minCloseVsHighPct: -3 };
    expect(keepPrev(prev, { minTodayChangePct: 7, maxCloseVsHighPct: -3, minTradeValueEok: 1000 }, "거래대금 1000억")?.args).toEqual({ ...prev, minTradeValueEok: 1000 });
    expect(keepPrev(prev, { minTodayChangePct: 29, minCloseVsHighPct: -3, minTradeValueEok: 100 }, "거래대금 100억 이상 상한가")).toBeNull();
  });
  it("'시장 전체'는 새 조건으로 세지 않음", () => {
    expect(staleCarry(rise, { ...rise, volumeBasis: "value", minVolRatio: 2, market: "ALL" }, "20일평균 거래대금 보다 2배 이상")).toBeNull();
  });
  it("'그중'이면 어떤 조건이든 이어 붙이고, '새로'면 앞 조건을 뗌", () => {
    expect(keepPrev(rise, { turnUp: "macd" }, "그중 MACD 교차")?.args).toEqual({ ...rise, turnUp: "macd" });
    expect(keepPrev(rise, { minTradeValueEok: 100 }, "새로 거래대금 100억")).toBeNull();
    expect(staleCarry(rise, { ...rise, minTradeValueEok: 100 }, "새로 거래대금 100억")?.args).toEqual({ minTradeValueEok: 100 });
  });
  it("'5배 이상 9배 이하'는 위쪽도 걺", () => {
    expect(fixVolRatio("screen_stocks", { volumeBasis: "value", minVolRatio: 5 }, "평균 거래대금 보나5배 이상 9배 이하")).toEqual({ volumeBasis: "value", minVolRatio: 5, maxVolRatio: 9 });
    expect(fixVolRatio("screen_stocks", { volumeBasis: "value", minVolRatio: 5, minTodayChangePct: 5 }, "거래대금이 5배 이상 5%이상 상승")).toEqual({ volumeBasis: "value", minVolRatio: 5, minTodayChangePct: 5 });
  });
  it("앞에서 말한 날짜는 유지, 날짜를 새로 말하거나 새 질문이면 그대로", () => {
    const prev = { ...rise, minTradeValueEok: 1000, asOfDate: "2026-12-23" };
    const args = { ...rise, minTradeValueEok: 500, asOfDate: "2026-12-24" };
    const said = ["12월23일 고가에서 1%이내 하락 후 7%~20%상승"];
    expect(keepDate(prev, args, "거래대금 500억", said).asOfDate).toBe("2026-12-23");
    expect(keepDate(prev, args, "오늘 거래대금 500억", said)).toBe(args);
    expect(keepDate(prev, args, "거래대금 500억", ["7~20% 상승"])).toBe(args); // AI가 채운 날짜
    expect(keepDate(prev, { minGapPct: 5 }, "5% 갭상승", said)).toEqual({ minGapPct: 5 });
    // 긴 대화라 날짜를 말한 첫 질문이 잘렸을 때: 최신 거래일보다 앞날이면 유지
    expect(keepDate(prev, args, "500억이상", ["거래대금 1000억"], "20261230").asOfDate).toBe("2026-12-23");
    expect(keepDate(prev, args, "500억이상", ["거래대금 1000억"], "20261223")).toBe(args);
  });
});

describe("못 건 조건은 답에 밝힘", () => {
  const u = (q: string, a: Args) => unmetNotes(q, a, KNOWN);
  it("빠진 조건·엉뚱한 기준", () => {
    expect(u("순매수 거래량이 20일 평균 보다 5배 증가한 종목", { minVolRatio: 5, volumeBasis: "volume" })).toEqual(["순매수가 평소의 몇 배인지는 아직 찾을 수 없어요. 여기서는 전체 거래량 기준이에요."]);
    expect(u("20일 평균 거래량이 최저인곳", { lowestInDays: 20, sortBy: "changeAsc" })).toEqual(["거래량 조건은 걸지 못하고 찾았어요."]);
    expect(u("오늘 거래량이  최저인곳", { todayChange: "down", volumeBasis: "volume" })).toEqual(["거래량 조건은 걸지 못하고 찾았어요."]);
    expect(u("최근5거래일중 고가와 저가의 폭이 작은종목", { rangeDays: 5, sortBy: "rangeAsc" })).toEqual([]);
    expect(u("고가에서 3% 이내", { minCloseVsHigh: -3 })).toEqual(["고가 조건은 걸지 못하고 찾았어요."]); // AI가 지어낸 이름
    expect(u("평균 거래대금 50억~100억", { minAvgTradeValueEok: 50 })).toEqual(["'100억' 조건은 걸지 못하고 찾았어요."]);
    expect(u("5일 평균 거래량의 2배", { minVolRatio: 2, volumeBasis: "volume" })).toEqual(["평균은 5일이 아니라 직전 20거래일로 계산했어요."]);
    expect(u("거래량이 전날보다 3배", { minVolRatio: 3, volumeBasis: "volume" })).toEqual(["전날이 아니라 직전 20거래일 평균과 비교했어요."]);
    expect(u("볼린저 하단 터치", { maxRsi: 30 })).toEqual(["볼린저밴드 조건은 걸지 못하고 찾았어요."]);
  });
  it("다 걸린 질문에는 아무 말도 안 붙임", () => {
    const ok: [string, Args][] = [
      ["12월24일 고가에서 5%  하락 후 10%오른종목", { minTodayChangePct: 10, asOfDate: "2026-12-24", maxCloseVsHighPct: -5 }],
      ["12월24일 5%갭상승  후 10%오른종목", { minTodayChangePct: 10, minGapPct: 5, asOfDate: "2026-12-24" }],
      ["평균거래대금50억 이고 5~15%오른종목", { maxTodayChangePct: 15, minTodayChangePct: 5, minAvgTradeValueEok: 50 }],
      ["20일평균 거래대금이 50%오른종목", { minVolRatio: 1.5, volumeBasis: "value" }],
      ["오늘 7~20%  오르고 거래대금이 천억이상", { maxTodayChangePct: 20, minTradeValueEok: 1000, minTodayChangePct: 7 }],
      ["외국인과 기관이 같이 순매수 한곳", { investor: "foreignInst", investorSide: "buy" }],
      ["저젬에서 이동평균 5,20일 교차 하고 거래대금이 10억이상", { maFast: 5, maSlow: 20, maCross: "golden", maxLowDaysAgo: 5, minTradeValueEok: 10, lowDays: 20 }],
      ["20거래일 저가에서 망치형캔들", { minLowerWickToBody: 2, maxUpperWickToBody: 0.5, maxLowDaysAgo: 3, lowDays: 20 }],
      ["Macd교차점", { turnUp: "macd" }],
      ["음봉  후 10~20%이내의 양봉", { minTodayChangePct: 10, maxTodayChangePct: 20, prevCandle: "bearish", candle: "bullish" }],
      ["15%양봉 음봉 음봉", { candleSeq: "양음음", seqPcts: "15,*,*" }],
      ["하락추세에서 반등", { trend: "down", reversalMinDrop: 5 }],
      ["20일 이평선이 저점인 종목", { maTurn: "up", maTurnPeriod: 20 }],
      ["거래대금 많은 순으로 상승 종목", { todayChange: "up", sortBy: "tradeValue" }],
      ["12월29일 거래대금이 20일평균 5배이고 200억이상", { minVolRatio: 5, volumeBasis: "value", minTradeValueEok: 200, asOfDate: "2026-12-29" }],
      ["5거래일 동안 -20% 하락 후 오늘 5% 이상 상승", { priorDays: 5, maxPriorReturnPct: -20, minTodayChangePct: 5 }],
      ["시가총액 1천억 이상", { minMktcapEok: 1000 }],
    ];
    for (const [q, a] of ok) expect(u(q, a), q).toEqual([]);
  });
});

describe("답 글의 숫자", () => {
  it("합계가 10배면 실제 합계로", () => {
    const t = "외국인과 기관이 같이 사들인 금액은 총 1,130억 원이에요. 바이넥스(외국인 +10억)";
    expect(fixTotals(t, [113, 4200])).toBe(t.replace("1,130억", "113억"));
    expect(fixTotals("거래대금은 총 18,172억 원", [18172])).toBe("거래대금은 총 18,172억 원");
    expect(fixTotals("총 1,130억 원", [])).toBe("총 1,130억 원");
  });
  it("'3,08억' → '308억', 이평선·범위 쉼표는 그대로", () => {
    expect(fixNumbers("거래대금 3,08억 원", [])).toBe("거래대금 308억 원");
    expect(fixNumbers("5,20일선 · 1,234억 · 10,000원", [])).toBe("5,20일선 · 1,234억 · 10,000원");
  });
});

describe("기록에 남은 대화를 그대로 다시 (AI 응답 흉내)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const sse = (parts: unknown[]) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts } }], usageMetadata: { totalTokenCount: 10 } })}\n\n`, { status: 200, headers: { "Content-Type": "text/event-stream" } });

  /** [질문, AI가 넣은 조건] 을 차례로 묻고, 실제로 검색에 쓴 조건과 답을 돌려줌 */
  async function chat(turns: [string, Args][], keep = Infinity) {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GEMINI_MODELS", "test-model");
    vi.spyOn(tools, "loadCtx").mockResolvedValue({ days: [{ basDd: "20261229", rows: [] }], flows: [], ml: null } as never);
    vi.spyOn(TOOL_IMPL, S).mockImplementation(async () => ({ data: { basDd: "20261229", count: 3, conditions: ["조건"] }, cards: { title: "조건 (3종목)", items: [] } }));
    const history: { role: "user" | "assistant"; text: string; lastQuery?: string }[] = [];
    const out: { args: Args; text: string }[] = [];
    for (const [q, args] of turns) {
      const replies = [sse([{ functionCall: { name: S, args } }]), sse([{ text: "12월 29일 마감 기준\n이렇게 찾았어요: 조건\n3개예요." }])];
      vi.stubGlobal("fetch", vi.fn(async () => replies.shift() ?? sse([{ text: "끝" }])));
      history.push({ role: "user", text: q });
      const r = await ask(history.slice(-Math.min(keep, history.length)));
      out.push({ args: JSON.parse(r.lastQuery!.slice(S.length + 1)) as Args, text: r.text });
      history.push({ role: "assistant", text: r.text, lastQuery: r.lastQuery });
    }
    return out;
  }
  const value2 = { volumeBasis: "value", minVolRatio: 2 };
  const rise = { minTodayChangePct: 7, maxTodayChangePct: 20 };

  it("12/28 밤: 2% 이내 → 2배 → 윗꼬리 3% → 1000억 → 500억", async () => {
    const r = await chat([
      ["고가에서 2%이내의 하락 하고 7~20% 오른종목", { ...rise }],
      ["20일평균 거래대금 보다 2배 이상", { ...value2, limit: 10, market: "ALL" }],
      ["고가에서 3%이내의 꼬리", { limit: 10, ...value2, maxCloseVsHighPct: -3, ...rise, market: "ALL" }],
      ["거래대금 1000억", { minTodayChangePct: 7, maxCloseVsHighPct: -3, minTradeValueEok: 1000, minVolRatio: 2, market: "ALL", volumeBasis: "value", limit: 10 }],
      ["500억이상", { minTradeValueEok: 500, minVolRatio: 2, market: "ALL", volumeBasis: "value", minTodayChangePct: 7, limit: 10 }],
    ]);
    expect(r[0].args).toEqual({ ...rise, minCloseVsHighPct: -2 });
    expect(r[1].args).toEqual({ ...rise, minCloseVsHighPct: -2, ...value2, limit: 10, market: "ALL" });
    expect(r[1].text).toContain("앞 질문 조건에 이어서 찾았어요");
    expect(r[2].args).toEqual({ ...rise, minCloseVsHighPct: -3, ...value2, limit: 10, market: "ALL" });
    expect(r[4].args).toMatchObject({ ...rise, minCloseVsHighPct: -3, ...value2, minTradeValueEok: 500 });
  });

  it("12/29 저녁: 이내 → 2배(한 번에 새로 물은 조건 위에) → 500억~1000억", async () => {
    const day = { asOfDate: "2026-12-29" };
    const r = await chat([
      ["고가에서 3이내로 하락 후 7~20%오른종목", { minPeriodReturnPct: 7, periodDays: 20, maxPeriodReturnPct: 20, maxCloseVsHighPct: -3 }],
      ["거래대금이 20일 평균  보다 2배이상", { minCloseVsHighPct: -3, ...value2 }],
      ["12월29일 고가에서 1~3%하락후 7%~20%오르고  거래대금은 2배이상", { ...value2, minTodayChangePct: 7, ...day, maxCloseVsHighPct: -1 }],
      ["거래대금이 500억~1000억", { ...day, ...rise, minTradeValueEok: 500 }],
    ]);
    expect(r[0].args).toEqual({ ...rise, minCloseVsHighPct: -3 });
    expect(r[1].args).toMatchObject({ ...rise, minCloseVsHighPct: -3, ...value2 });
    expect(r[1].args).not.toHaveProperty("periodDays");
    expect(r[2].args).toMatchObject({ minCloseVsHighPct: -3, maxCloseVsHighPct: -1, ...value2 });
    expect(r[3].args).toMatchObject({ minTradeValueEok: 500, maxTradeValueEok: 1000, minCloseVsHighPct: -3, maxCloseVsHighPct: -1, ...value2, ...day });
  });

  it("12/27: '20일 평균거래량의 2배'는 앞의 '평균거래대금 50억·5~15%'에 더함", async () => {
    const r = await chat([
      ["평균거래대금50억 이고 5~15%오른종목", { maxTodayChangePct: 15, minTodayChangePct: 5, minAvgTradeValueEok: 50 }],
      ["20일 평균거래량의 2배", { volumeBasis: "volume", volumeUpDays: 1, minTodayChangePct: 5 }],
    ]);
    expect(r[1].args).toEqual({ maxTodayChangePct: 15, minTodayChangePct: 5, minAvgTradeValueEok: 50, volumeBasis: "volume", minVolRatio: 2 });
  });

  it("5번째 질문이라 첫 질문의 날짜가 안 와도 그 날짜로 찾음 (2027-01-01 운영 확인 때 12/28 → 12/30)", async () => {
    const day = { asOfDate: "2026-12-28" };
    const base = { ...rise, ...value2, minCloseVsHighPct: -3 };
    const r = await chat([
      ["12월28일 고가에서 2%이내의 하락 하고 7~20% 오른종목", { ...rise, minCloseVsHighPct: -2, ...day }],
      ["20일평균 거래대금 보다 2배 이상", { ...rise, minCloseVsHighPct: -2, ...value2, ...day }],
      ["고가에서 3%이내의 꼬리", { ...base, ...day }],
      ["거래대금 1000억", { ...base, minTradeValueEok: 1000, ...day }],
      ["500억이상", { ...base, minTradeValueEok: 500, asOfDate: "2026-12-29" }],
    ], 8);
    expect(r[4].args).toEqual({ ...base, minTradeValueEok: 500, ...day });
  });

  it("요약이 늦어 목록만 보여 줄 때도 조건을 밝힘", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GEMINI_MODELS", "busy-model");
    vi.spyOn(tools, "loadCtx").mockResolvedValue({ days: [{ basDd: "20261229", rows: [] }], flows: [], ml: null } as never);
    vi.spyOn(TOOL_IMPL, S).mockResolvedValue({ data: { basDd: "20261229", count: 1, conditions: ["오늘 거래대금 500억 이상"] }, cards: { title: "x (1종목)", items: [{ code: "000001", name: "종목", market: "KOSPI", sub: "" }] } } as never);
    const replies = [sse([{ functionCall: { name: S, args: { minTradeValueEok: 500 } } }])];
    vi.stubGlobal("fetch", vi.fn(async () => replies.shift() ?? new Response("{}", { status: 429 })));
    const r = await ask([{ role: "user", text: "거래대금 500억 이상" }]);
    expect(r.conditions).toEqual(["오늘 거래대금 500억 이상"]);
    expect(r.text).toContain("이렇게 찾았어요: 오늘 거래대금 500억 이상");
  });

  it("못 건 조건은 조건 줄 바로 아래에 밝힘", async () => {
    const [r] = await chat([["순매수 거래량이 20일 평균 보다 5배 증가한 종목", { limit: 10, minVolRatio: 5, volumeBasis: "volume" }]]);
    expect(r.text).toMatch(/이렇게 찾았어요: 조건\n순매수가 평소의 몇 배인지는 아직 찾을 수 없어요\. 여기서는 전체 거래량 기준이에요\./);
  });
});

describe("만능 검색에 실제로 걸리는지", () => {
  const row = (code: string, tradeValueEok: number, high: number, close: number, volume = 1000) => ({ market: "KOSPI" as const, code, name: `종목${code}`, open: 100, high, low: 99, close, change: 0, changePct: 0, sector: "", tradeValue: tradeValueEok * 1e8, volume, mktcap: 1e11 });
  const days = Array.from({ length: 26 }, (_, i) => ({ basDd: String(20261101 + i), savedAt: 0, rows: [row("1", 400, 101, 100), row("2", 500, 103, 100), row("3", 1000, 110, 100), row("4", 1001, 100, 100, i === 24 ? 0 : 1000)] }));
  const ctx = { days, flows: [], ml: null } as unknown as Ctx;
  const find = async (a: Args) => {
    const r = await TOOL_IMPL[S](ctx, a);
    return { codes: r.cards!.items.map((x) => x.code), conds: (r.data as { conditions: string[] }).conditions, sub: r.cards!.items[0]?.sub };
  };
  it("거래대금 500억~1000억", async () => {
    expect(await find({ minTradeValueEok: 500, maxTradeValueEok: 1000 })).toMatchObject({ codes: ["2", "3"], conds: ["오늘 거래대금 500억 ~ 1000억"] });
    expect((await find({ maxTradeValueEok: 400 })).conds).toEqual(["오늘 거래대금 400억 이하"]);
  });
  it("5거래일 고가·저가 폭이 작은: 기본 4% 이하, 좁은 순, 거래 없던 날이 있는 종목은 빠짐", async () => {
    const r = await find({ rangeDays: 5, sortBy: "rangeAsc" });
    expect(r.codes).toEqual(["1"]);
    expect(r.conds).toEqual(["최근 5거래일 최고가와 최저가의 차이 4% 이하"]);
    expect(r.sub).toContain("고저폭 2.02%");
    expect((await find({ rangeDays: 5, maxRangePct: 5 })).codes).toEqual(["1", "2"]);
    expect((await find({ rangeDays: 5, minRangePct: 1, sortBy: "rangeDesc" })).codes).toEqual(["3", "2", "1"]);
  });
});

// 2026-12-20~23 아버지 질문 기록에서 나온 것: 그날 저가 대비, 봉마다 %, 거래대금은 그날, 따라붙은 앞 조건, '이렇게 찾았어요' 줄, 상장 첫날
import { afterEach, describe, expect, it, vi } from "vitest";
import { ask, fixFoundLine, fixNumbers, fixSeqPcts, fixTodayLow, staleCarry, todayTradeValue } from "./gemini";
import { applyHistory, buildSeries, normSeqPcts, oneDayOnly } from "./historyConds";
import * as tools from "./tools";
import { firstDayCodes } from "./tools";

const S = "screen_stocks";
const low = (args: Record<string, unknown>, q: string) => fixTodayLow(S, args, q);

describe("그날 저가 대비 (fixTodayLow)", () => {
  it("'오늘 저가보다'·'오늘 저점에서'는 그날 장중 저가", () => {
    expect(low({ lowDays: 1, minTradeValueEok: 100, minFromLowPct: 5 }, "오늘 저가 보다 5%이상 종가 이고 거래대금이  100억  이상")).toEqual({ minTradeValueEok: 100, minCloseVsLowPct: 5 });
    expect(low({ minFromLowPct: 10 }, "오늘 저점에서 10% 오른종목")).toEqual({ minCloseVsLowPct: 10 });
    expect(low({ minTodayChangePct: 10 }, "오늘 저점에서 10% 오른종목")).toEqual({ minCloseVsLowPct: 10 }); // AI가 등락률로 넣어도
    expect(low({ minFromLowPct: 10, asOfDate: "2026-12-18" }, "12월18일 저점에서 10% 오른")).toEqual({ asOfDate: "2026-12-18", minCloseVsLowPct: 10 });
    expect(low({ minFromLowPct: 5 }, "저가에서 5% 오른 종목")).toEqual({ minCloseVsLowPct: 5 }); // '고가에서 -5%'와 같은 말버릇
    expect(low({ minCloseVsLowPct: 10, minTodayChangePct: 15 }, "오늘 저점에서 10% 올라오고 15% 오른")).toEqual({ minCloseVsLowPct: 10, minTodayChangePct: 15 });
  });
  it("기간 저점은 그대로, AI가 그날 저가로 넣었으면 기간 저점으로", () => {
    for (const q of ["저점에서 10% 상승", "20일 저점에서 10% 오른", "최근 저점에서 10% 오른", "6개월 저점에서 5% 위", "신저가에서 10% 오른"]) expect(low({ minFromLowPct: 10, lowDays: 20 }, q)).toEqual({ minFromLowPct: 10, lowDays: 20 });
    expect(low({ minCloseVsLowPct: 10 }, "저점에서 10% 상승")).toEqual({ minFromLowPct: 10, lowDays: 20 });
    expect(low({ minCloseVsLowPct: 10 }, "60일 저점에서 10% 상승")).toEqual({ minFromLowPct: 10, lowDays: 60 });
  });
  it("저점이 앞에 있고 오늘이 뒤에 있으면 그날 저가가 아님", () => {
    const a = { lowDays: 20, candle: "bullish", maxLowDaysAgo: 3, minTodayChangePct: 10, prevCandle: "bearish" };
    expect(low(a, "저점에서 어제음봉 오늘 10%오른 양봉 이고 거래대금 200억")).toEqual(a);
    const b = { minLowerWickToBody: 2, lowDays: 20, maxLowDaysAgo: 3 };
    expect(low(b, "저가에서 긴 아래꼬리")).toEqual(b);
  });
});

describe("봉마다 % (fixSeqPcts)", () => {
  it("'15%양봉 음봉 음봉' — 첫 봉만 15%", () => {
    expect(fixSeqPcts(S, { candleSeq: "양음음" }, "15%양봉 음봉 음봉")).toEqual({ candleSeq: "양음음", seqPcts: "15,*,*" });
    expect(fixSeqPcts(S, { candleSeq: "양음음", minTodayChangePct: 15 }, "15%양봉 음봉 음봉")).toEqual({ candleSeq: "양음음", seqPcts: "15,*,*" }); // 오늘 등락으로 잘못 넣은 것
    expect(fixSeqPcts(S, { candleSeq: "양양음" }, "20%양봉 양봉 음봉")).toEqual({ candleSeq: "양양음", seqPcts: "20,*,*" });
    expect(fixSeqPcts(S, { prevCandle: "bullish", candle: "bearish" }, "10% 이상 앙봉 다음 5%음봉")).toEqual({ candleSeq: "양음", seqPcts: "10,5" });
  });
  it("%가 없거나, 이어 말한 봉이 아니면 그대로", () => {
    expect(fixSeqPcts(S, { candleSeq: "양음음" }, "양봉 음봉 음봉 순서")).toEqual({ candleSeq: "양음음" });
    const a = { candle: "bullish", prevCandle: "bearish", minTodayChangePct: 10 };
    expect(fixSeqPcts(S, a, "저점에서 어제음봉 오늘 10%오른 양봉")).toEqual(a);
    expect(fixSeqPcts(S, { candle: "bullish", minTodayChangePct: 10 }, "12월18일에 10%오른  양봉 이고 거래대금이 100억  이상")).toEqual({ candle: "bullish", minTodayChangePct: 10 });
  });
  it("계산: 양봉은 그날 +N% 이상, 음봉은 −N% 이하", () => {
    const day = (o: number, c: number, chg: number) => ({ open: o, close: c, high: Math.max(o, c), low: Math.min(o, c), changePct: chg });
    const mk = (bars: ReturnType<typeof day>[]) => bars.map((b) => ({ rows: [{ market: "KOSDAQ" as const, code: "A", name: "가", change: 0, sector: "", tradeValue: 1e9, volume: 1, mktcap: 1, ...b }] }));
    const days = mk([day(100, 100, 0), day(101, 118, 18), day(117, 115, -2.5), day(114, 110, -4.3)]);
    const run = (pcts: unknown) => applyHistory(buildSeries(days, new Set(["A"])), { candleSeq: "양음음", seqPcts: normSeqPcts(pcts, 3) ?? undefined });
    expect([...run("15,*,*").keep]).toEqual(["A"]);
    expect([...run("20,*,*").keep]).toEqual([]);
    expect([...run("15,*,4").keep]).toEqual(["A"]);
    expect([...run("15,*,5").keep]).toEqual([]);
    expect(run("15,*,4").conds).toEqual(["봉 순서 양봉(15% 이상 상승) → 음봉 → 음봉(4% 이상 하락)(오늘)"]);
    expect(normSeqPcts("15,*", 3)).toBeNull();
    expect(normSeqPcts("*,*,*", 3)).toBeNull();
    const lowHit = applyHistory(buildSeries(mk([day(100, 100, 0), { ...day(96, 104, 4), low: 90 }]), new Set(["A"])), { minCloseVsLowPct: 15 });
    expect([...lowHit.keep]).toEqual(["A"]); // 104 / 90 = +15.6%
    expect(lowHit.conds).toEqual(["종가가 그날 장중 저가보다 15% 이상 높음"]);
    expect(oneDayOnly({ minCloseVsLowPct: 5, minGapPct: 3 })).toBe(true);
    expect(oneDayOnly({ minCloseVsLowPct: 5, minFromLowPct: 3 })).toBe(false);
  });
});

describe("거래대금은 그날 (todayTradeValue)", () => {
  it("'평균'이라고 안 하면 그날 거래대금", () => {
    expect(todayTradeValue(S, { minAvgTradeValueEok: 50, ml: "top" }, "ML상위 이고 거래대금이 50억 이상")).toEqual({ ml: "top", minTradeValueEok: 50 });
    expect(todayTradeValue(S, { minAvgTradeValueEok: 100, ml: "top" }, "ML상위 이고 거래대긍이 100억 이상")).toEqual({ ml: "top", minTradeValueEok: 100 });
    expect(todayTradeValue(S, { minAvgTradeValueEok: 50 }, "평균 거래대금 50억 이상")).toEqual({ minAvgTradeValueEok: 50 });
    expect(todayTradeValue(S, { minAvgTradeValueEok: 50 }, "주목할 만한 종목")).toEqual({ minAvgTradeValueEok: 50 });
  });
});

describe("따라붙은 앞 조건 (staleCarry)", () => {
  const prev = { maxCloseVsHighPct: -5, minTodayChangePct: 15 };
  it("'Ml상위 이고 거래대금 100억 이상' — 앞의 고가 -5%·15%를 뗌", () => {
    const r = staleCarry(prev, { minTradeValueEok: 100, maxCloseVsHighPct: -5, ml: "top", minTodayChangePct: 15 }, "Ml상위 이고 거래대금 100억 이상");
    expect(r?.args).toEqual({ minTradeValueEok: 100, ml: "top" });
    expect(r?.note).toBe("새 질문으로 보고 앞 질문 조건(고가·저가 대비, 그날 등락)은 뺐어요. 앞 결과에서 더 좁히려면 '그중'을 붙여 주세요.");
  });
  it("하나만 더하면 좁히는 말, '그중'·날짜·말한 조건은 그대로", () => {
    const p = { asOfDate: "2026-12-21", minTodayChangePct: 10, minTradeValueEok: 100 };
    expect(staleCarry(p, { ...p, minTradeValueEok: 200 }, "거래대금이 200억 이상")).toBeNull();
    expect(staleCarry(prev, { ...prev, ml: "top", minTradeValueEok: 100 }, "그중 ML상위 이고 거래대금 100억 이상")).toBeNull();
    expect(staleCarry({ asOfDate: "2026-12-21" }, { asOfDate: "2026-12-21", ml: "top", minTradeValueEok: 100 }, "ML상위 이고 거래대금 100억")).toBeNull();
    expect(staleCarry(prev, { ...prev, candle: "bullish", minTradeValueEok: 100 }, "고가에서 5% 빠지고 15% 오른 양봉, 거래대금 100억")).toBeNull();
    expect(staleCarry(null, { ml: "top", minTradeValueEok: 100 }, "ML상위 거래대금 100억")).toBeNull();
  });
});

describe("답 글 바로잡기", () => {
  it("'이렇게 찾았어요' 줄이 없으면 실제 조건으로 넣고, 머리말의 잘못된 설명은 개수만", () => {
    const conds = ["종가가 장중 고가보다 5% 이상 낮음", "오늘 거래대금 200억 이상", "오늘 등락 10% 이상"];
    const text = "12월 23일 마감 기준, 최근 20거래일 최고가 대비 5% 이상 하락해 있던 상태에서 오늘 10% 이상 상승하고, 거래대금 200억 원 이상인 종목 총 4개예요. (코스닥 3개, 코스피 1개)\n\n- 전체 종목 평균 상승률은 17.11%예요.";
    expect(fixFoundLine(text, conds, { count: 4 })).toBe(`12월 23일 마감 기준\n이렇게 찾았어요: ${conds.join(" + ")}\n조건에 맞는 종목은 4개예요.\n\n- 전체 종목 평균 상승률은 17.11%예요.`);
  });
  it("줄이 있으면 실제 조건으로 바꾸고 같은 줄의 다음 문장은 살림. 지난 날이면 '오늘' → '그날'", () => {
    expect(fixFoundLine("12월 22일(화) 마감 기준\n이렇게 찾았어요: 20일 저점에서 10%. 모두 40개예요.\n끝", ["종가가 그날 장중 저가보다 10% 이상 높음", "오늘 등락 5% 이상"], { count: 40, pastDay: true }))
      .toBe("12월 22일(화) 마감 기준\n이렇게 찾았어요: 종가가 그날 장중 저가보다 10% 이상 높음 + 그날 등락 5% 이상\n모두 40개예요.\n끝");
    expect(fixFoundLine("12월 22일 마감 기준이에요.\n총 3개예요.", ["코스닥"], { count: 3 })).toBe("12월 22일 마감 기준\n이렇게 찾았어요: 코스닥\n총 3개예요.");
    expect(fixFoundLine("그대로", ["조건 없음 (전체)"], { count: 3 })).toBe("그대로");
  });
  it("쉼표 자리와 소수점이 밀린 등락률", () => {
    expect(fixNumbers("코스피 156,082억 원, 코스닥 9,2231억 원", [])).toBe("코스피 156,082억 원, 코스닥 92,231억 원");
    const items = [{ name: "다비오", chg: 180, sub: "오늘 +180.00% · 고가대비종가 -12.5%" }, { name: "넥스아이", chg: 16.74, sub: "오늘 +16.74%" }];
    expect(fixNumbers("- 다비오: 18.0% 오른 28,000원, 고가 대비로는 12.5% 내렸어요.\n- 넥스아이: 16.74% 오른 558원", items)).toBe("- 다비오: 180% 오른 28,000원, 고가 대비로는 12.5% 내렸어요.\n- 넥스아이: 16.74% 오른 558원");
    expect(fixNumbers("**다비오**(-12.5%) 5,20,60일선 1,234,567원", items)).toBe("**다비오**(-12.5%) 5,20,60일선 1,234,567원");
  });
});

describe("상장 첫날 (firstDayCodes)", () => {
  const d = (basDd: string, codes: string[]) => ({ basDd, rows: codes.map((code) => ({ code })) });
  it("전 거래일에 없던 종목만. 전날 자료가 빠졌으면 표시 안 함", () => {
    expect([...firstDayCodes([d("20261221", ["A", "B"]), d("20261222", ["A", "B", "C"])])]).toEqual(["C"]);
    expect([...firstDayCodes([d("20261218", ["A"]), d("20261222", ["A", "C"])])]).toEqual([]); // 12/21이 빠짐
    expect([...firstDayCodes([d("20261222", ["A"])])]).toEqual([]);
    expect([...firstDayCodes([d("20261221", ["A"]), d("20261222", Array.from({ length: 30 }, (_, i) => `N${i}`))])]).toEqual([]); // 전날 자료를 덜 받음
  });
});

describe("질문 전체 흐름 (AI 응답 흉내)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const sse = (parts: unknown[]) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts } }], usageMetadata: { totalTokenCount: 10 } })}\n\n`, { status: 200, headers: { "Content-Type": "text/event-stream" } });

  it("'Ml상위 이고 거래대금 100억 이상': 앞 조건을 떼고 한 번에 찾고, 조건 줄은 실제 조건으로", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GEMINI_MODELS", "test-model");
    vi.spyOn(tools, "loadCtx").mockResolvedValue({ days: [{ basDd: "20261221", rows: [] }], flows: [], ml: null } as never);
    const prev = { maxCloseVsHighPct: -5, minTodayChangePct: 15 };
    const conditions = ["ML 상위", "오늘 거래대금 100억 이상"];
    const screen = vi.spyOn(tools.TOOL_IMPL, "screen_stocks").mockImplementation(async (_c, a) => {
      const n = "maxCloseVsHighPct" in a ? 0 : 38;
      return { data: { basDd: "20261221", count: n, conditions }, cards: { title: `조건 (${n}종목)`, items: Array.from({ length: n }, (_, i) => ({ code: `${i}`, name: `종목${i}`, market: "KOSPI" as const, sub: "" })) } };
    });
    const replies = [
      sse([{ functionCall: { name: "screen_stocks", args: { ...prev, ml: "top", minAvgTradeValueEok: 100 } } }]),
      sse([{ text: "12월 21일 마감 기준, 최근 20거래일 최고가 대비 5% 이상 하락한 종목 총 38개예요.\n\n- 평균 2% 올랐어요." }]),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => replies.shift() ?? sse([{ text: "끝" }])));
    const reply = await ask([
      { role: "user", text: "고가에서 -5% 하락 후 15% 오른" },
      { role: "assistant", text: "3개예요.", lastQuery: `screen_stocks ${JSON.stringify(prev)}` },
      { role: "user", text: "Ml상위 이고 거래대금 100억 이상" },
    ]);
    expect(screen).toHaveBeenCalledTimes(1);
    expect(screen.mock.calls[0][1]).toEqual({ ml: "top", minTradeValueEok: 100 });
    expect(reply.text).toMatch(/이렇게 찾았어요: ML 상위 \+ (오늘|그날) 거래대금 100억 이상\n새 질문으로 보고 앞 질문 조건\(고가·저가 대비, 그날 등락\)은 뺐어요\./);
    expect(reply.text).toContain("조건에 맞는 종목은 38개예요.");
    expect(reply.text).not.toContain("최고가 대비");
    expect(reply.lastQuery).toBe(`screen_stocks ${JSON.stringify({ ml: "top", minTradeValueEok: 100 })}`);
  });
});

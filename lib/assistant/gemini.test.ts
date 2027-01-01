import { describe, expect, it } from "vitest";
import { __test, addDataNote, dataDateInfo, fillInvestorSide, fixAsOfDate, fixHighLowWords, fixLowHighDays, fixDateHeader, fixFoundLine, needsLookup, stripUnaskedTradeValue, thresholdToScreen, tidyAnswer, timeoutText, tradeQuestion } from "./gemini";

describe("Gemini 모델 자동 선택", () => {
  it("정식 Flash·Flash-Lite만 고르고 미리보기·특수 모델은 뺀다", () => {
    expect(__test.rankModel("gemini-3.5-flash")).toEqual([3.5, 0]);
    expect(__test.rankModel("gemini-3.1-flash-lite")).toEqual([3.1, 1]);
    expect(__test.rankModel("gemini-2.0-flash")).toEqual([2, 0]);
    expect(__test.rankModel("gemini-3.1-flash-lite-preview")).toBeNull();
    expect(__test.rankModel("gemini-2.5-flash-image")).toBeNull();
    expect(__test.rankModel("gemini-2.5-pro")).toBeNull();
  });
});

describe("스트림 조각 합치기", () => {
  it("같은 종류 글자는 이어 붙이고, 생각/답/도구 호출은 나누며 서명은 보존", () => {
    const parts: Record<string, unknown>[] = [];
    __test.mergeParts(parts, [{ text: "생각1", thought: true }]);
    __test.mergeParts(parts, [{ text: "·계속", thought: true, thoughtSignature: "sig" }]);
    __test.mergeParts(parts, [{ functionCall: { name: "get_stock", args: { query: "삼성" } } }]);
    __test.mergeParts(parts, [{ text: "12월 " }]);
    __test.mergeParts(parts, [{ text: "4일 마감" }]);
    expect(parts).toEqual([
      { text: "생각1·계속", thought: true, thoughtSignature: "sig" },
      { functionCall: { name: "get_stock", args: { query: "삼성" } } },
      { text: "12월 4일 마감" },
    ]);
  });
});

describe("답 다듬기 (2026-12-11 기록)", () => {
  it("첫머리 기준일이 조회 기준일과 다르면 바로잡음 (지시문 예시 '12월 4일'을 베낀 경우)", () => {
    expect(fixDateHeader("12월 4일 마감 기준\n\n이렇게 찾았어요: …", ["20261211"])).toBe("12월 11일 마감 기준\n\n이렇게 찾았어요: …");
    expect(fixDateHeader("12월 11일 마감 기준이에요.", ["20261211"])).toBe("12월 11일 마감 기준이에요.");
    expect(fixDateHeader("12월 10일 마감 기준, 외국인이…", ["20261211", "20261210"])).toBe("12월 10일 마감 기준, 외국인이…"); // 수급 기준일
    expect(fixDateHeader("12/30(수) 마감 기준\n\n이렇게 찾았어요", ["20261229"])).toBe("12월 29일 마감 기준\n\n이렇게 찾았어요");
    expect(fixDateHeader("12/29 마감 기준", ["20261229"])).toBe("12월 29일 마감 기준");
    expect(fixDateHeader("기간 12/1~12/11 마감 기준", ["20261229"])).toBe("기간 12/1~12/11 마감 기준");
    expect(fixDateHeader("12월 4일 마감 기준", [])).toBe("12월 4일 마감 기준");
    expect(fixDateHeader("기간 11월 27일~12월 11일 수익률", ["20261211"])).toBe("기간 11월 27일~12월 11일 수익률");
  });
  it("요약 전에 시간이 다 됐는데 목록이 비었으면 '아래 목록' 대신 없다고", () => {
    expect(timeoutText({ title: "가격 정확히 3일 연속 하락 + 오늘 상승 (0종목)", items: [] })).toBe(
      "조건에 맞는 종목이 없었어요 (가격 정확히 3일 연속 하락 + 오늘 상승). 조건을 조금 넓혀서 다시 물어봐 주세요. (AI 서버가 늦어 자세한 설명은 못 붙였어요)"
    );
    expect(timeoutText({ title: "x (1종목)", items: [{ code: "005930", name: "삼성전자", market: "KOSPI", sub: "" } as never] })).toContain("아래 목록");
  });
});

describe("답 글과 실제 조건 맞추기 (2026-12-12 기록)", () => {
  const conds = ["최근 120거래일 수익률 30% 이상"];
  it("실제 조건에 없는 숫자(앞 대화의 50억)가 있으면 '이렇게 찾았어요' 줄을 실제 조건으로", () => {
    expect(fixFoundLine("12월 11일 마감 기준이에요.\n이렇게 찾았어요: 120거래일 전보다 30% 이상 오른 종목(평균 거래대금 50억 원 이상)\n\n본문", conds)).toBe(
      "12월 11일 마감 기준이에요.\n이렇게 찾았어요: 최근 120거래일 수익률 30% 이상\n\n본문"
    );
  });
  it("숫자가 모두 실제 조건에 있으면 AI가 쓴 쉬운 말을 그대로", () => {
    const t = "이렇게 찾았어요: 120거래일 동안 30% 넘게 오른 종목";
    expect(fixFoundLine(t, conds)).toBe(t);
    expect(fixFoundLine(t, null)).toBe(t);
  });
  it("이상한 머리말 정리", () => {
    expect(tidyAnswer("증권데이터 분석 중... 날짜는 12월 11일 마감 기준이에요.\n\n---\n\n### [검색 결과]\n이렇게 찾았어요: x")).toBe("날짜는 12월 11일 마감 기준이에요.\n\n이렇게 찾았어요: x");
    expect(tidyAnswer("12월 11일 마감 기준이에요.\n\n### 눈에 띄는 종목\n- A")).toBe("12월 11일 마감 기준이에요.\n\n### 눈에 띄는 종목\n- A");
    // 2027-01-01 운영: AI에게 준 메모를 머리말에 베낌 (한 번은 날짜도 틀림)
    for (const memo of ["(표·카드의 '오늘'은 12/28 장이에요)", "(표·카드의 '오늘'은 12/30 장이에요)", "(표·카드의 ‘오늘’은 12월 28일(월) 장이에요.)", "표·카드의 '오늘'은 12/28 장이에요."])
      expect(tidyAnswer(`12월 28일 마감 기준 ${memo}\n이렇게 찾았어요: x`)).toBe("12월 28일 마감 기준\n이렇게 찾았어요: x");
    expect(tidyAnswer("12월 28일 마감 기준\n(표·카드의 '오늘'은 12/28 장이에요)\n이렇게 찾았어요: x")).toBe("12월 28일 마감 기준\n이렇게 찾았어요: x");
    expect(tidyAnswer("12월 28일 마감 기준 (\n이렇게 찾았어요: x")).toBe("12월 28일 마감 기준\n이렇게 찾았어요: x");
    // 원래 쓰던 괄호는 그대로
    for (const keep of ["12월 17일(목) 마감 기준 (5거래일 전)", "12/11 마감 기준 (12/12 토요일은 휴장이라 직전 거래일 기준)", "오늘 카드의 종목은 12/28 장에서 올랐어요."])
      expect(tidyAnswer(keep)).toBe(keep);
  });
  it("'이렇게 찾았어요'를 괄호 안에 쓰면 괄호를 남기지 않는다 (2027-01-01 '12월 28일 마감 기준 (')", () => {
    const conds = ["12/28 장 기준 (지난 거래일)", "오늘 등락 7% ~ 20%"];
    const line = "이렇게 찾았어요: 12/28 장 기준 (지난 거래일) + 그날 등락 7% ~ 20%";
    const only = { count: 21, pastDay: true };
    expect(fixFoundLine("12월 28일 마감 기준 (이렇게 찾았어요: 7~20% 오른 종목)\n평균 10.98%예요.", conds, only)).toBe(`12월 28일 마감 기준\n${line}\n평균 10.98%예요.`);
    expect(fixFoundLine("12월 28일 마감 기준 (이렇게 찾았어요: 7~20% 오른 종목. 모두 21개예요)", conds, only)).toBe(`12월 28일 마감 기준\n${line}\n모두 21개예요`);
    expect(fixFoundLine("이렇게 찾았어요: 7~20% 오른 종목. 안랩(KOSDAQ)", conds, only)).toBe(`${line}\n안랩(KOSDAQ)`);
  });
});

describe("묻지 않은 거래대금 조건 빼기 (2026-12-12 평가 기록)", () => {
  const args = { maxCloseVsHighPct: -5, minAvgTradeValueEok: 5, limit: 10 };
  it("질문에 거래대금 말이 없으면 AI가 붙인 거래대금 조건을 뺌", () => {
    expect(stripUnaskedTradeValue("screen_stocks", args, "오늘 고가에서 5%하락한것")).toEqual({ maxCloseVsHighPct: -5, limit: 10 });
    expect(stripUnaskedTradeValue("screen_stocks", { periodDays: 2, minPeriodReturnPct: 5, minTradeValueEok: 10 }, "2일동안 5~10% 상승")).toEqual({ periodDays: 2, minPeriodReturnPct: 5 });
  });
  it("거래대금을 말했거나 앞 결과를 좁히는 질문이면 그대로", () => {
    expect(stripUnaskedTradeValue("screen_stocks", args, "3~10% 연속상승 하고 거래대금이 10억")).toBe(args);
    expect(stripUnaskedTradeValue("screen_stocks", args, "그중 코스닥만")).toBe(args);
    expect(stripUnaskedTradeValue("screen_stocks", args, "4%갭 상승  하고  거래대그이 100억 이상")).toBe(args); // 잘못 친 '거래대금'
    expect(stripUnaskedTradeValue("screen_stocks", args, "거래 대굼 50억")).toBe(args);
    expect(stripUnaskedTradeValue("find_streak_movers", args, "아무 질문")).toBe(args);
    expect(stripUnaskedTradeValue("screen_stocks", args, "거래가 많은 종목 중 고가에서 5% 하락")).toBe(args);
  });
  it("'50억'처럼 금액만 말해도 거래대금 (2026-12-18 19:57 '5%갭 상승 50억'), 시총·순매수 금액은 아님", () => {
    const a = { minGapPct: 5, minTradeValueEok: 50 };
    expect(stripUnaskedTradeValue("screen_stocks", a, "5%갭  상승  50억")).toBe(a);
    expect(stripUnaskedTradeValue("screen_stocks", a, "시총 5000억 이상 5%갭 상승")).toEqual({ minGapPct: 5 });
  });
  it("'2거래일'·'거래량 3배'·'순매수 10억'은 거래대금을 말한 게 아님 (질문 해석 원칙)", () => {
    for (const q of ["2거래일 동안 5% 상승", "거래량 3배 늘어난 종목", "외국인 순매수 10억 이상"]) {
      expect(stripUnaskedTradeValue("screen_stocks", args, q)).toEqual({ maxCloseVsHighPct: -5, limit: 10 });
    }
  });
});

describe("조회 없이 숫자로 답하기 막기 (2026-12-12 검토)", () => {
  it("데이터 질문인데 조회 없이 숫자를 말하면 되돌림", () => {
    expect(needsLookup("오늘 오른 종목 알려줘", "오늘 상승한 종목은 152개예요.", 0)).toBe(true);
    expect(needsLookup("삼성전자 얼마야", "지금 175,900원이에요.", 0)).toBe(true);
  });
  it("조회했거나, 숫자 없는 되묻기·인사·사용법이면 그대로", () => {
    expect(needsLookup("오늘 오른 종목 알려줘", "오늘 상승한 종목은 152개예요.", 1)).toBe(false);
    expect(needsLookup("연속 상승 종목", "며칠 연속을 말씀하시는 걸까요? 2일, 3일 중 골라 주세요.", 0)).toBe(false);
    expect(needsLookup("5% 넘게 오른 종목", "합쳐서 5%인가요, 매일 5%인가요?", 0)).toBe(false);
    expect(needsLookup("안녕", "안녕하세요! 무엇을 찾아 드릴까요?", 0)).toBe(false);
    expect(needsLookup("이거 어떻게 써?", "종목 이름이나 조건을 말로 물어보시면 돼요. 예를 들어 3일 연속 오른 종목처럼요.", 0)).toBe(false);
  });
});

describe("2026-12-14 아버지 기록", () => {
  it("'거래대금 조건을 붙여 볼까요?' → '네'면 거래대금 조건을 살림", () => {
    const h = [
      { role: "user", text: "갭 상승" },
      { role: "assistant", text: "12월 11일 마감 기준 … 거래가 적은 종목이 많아요. 거래대금 조건을 붙여 볼까요?" },
      { role: "user", text: "네" },
    ];
    const q = tradeQuestion(h);
    expect(stripUnaskedTradeValue("screen_stocks", { minGapPct: 3, minTradeValueEok: 10 }, q)).toEqual({ minGapPct: 3, minTradeValueEok: 10 });
    expect(tradeQuestion([{ role: "assistant", text: "거래대금 조건을 붙여 볼까요?" }, { role: "user", text: "네 그런데 코스닥만 3일 연속 상승한 종목으로 바꿔줘" }])).toBe("네 그런데 코스닥만 3일 연속 상승한 종목으로 바꿔줘"); // 긴 말은 그대로
    expect(tradeQuestion([{ role: "user", text: "갭 상승" }])).toBe("갭 상승");
  });

  it("자료가 오늘 것이 아니면: AI 메모 + 개장일 장 시작 뒤엔 안내 한 줄, 머리말에 요일", () => {
    const mon1823 = new Date("2026-12-14T18:23:00+09:00");
    const info = dataDateInfo("20261211", mon1823, true)!;
    expect(info.note).toBe("오늘(12/14) 장 자료는 저녁 7시쯤 들어와요. 지금은 12/11(금) 마감 자료예요.");
    expect(info.memo).toContain("[자료 기준: 12/11(금) 마감. 오늘은 12/14(월)");
    const text = "12월 11일 마감 기준\n\n이렇게 찾았어요: 시가 갭 1% 이상";
    expect(addDataNote(text, info)).toBe("12월 11일(금) 마감 기준\n오늘(12/14) 장 자료는 저녁 7시쯤 들어와요. 지금은 12/11(금) 마감 자료예요.\n\n이렇게 찾았어요: 시가 갭 1% 이상");
    expect(addDataNote("12월 11일 마감 기준이에요.", info).startsWith("12월 11일(금) 마감 기준이에요.\n오늘(12/14)")).toBe(true);
    // 일요일: 안내 없이 요일만 / 장 전: 안내 없음 / 오늘 자료면 아무것도
    const sun = dataDateInfo("20261211", new Date("2026-12-13T21:00:00+09:00"), false)!;
    expect(sun.note).toBeNull();
    expect(addDataNote(text, sun).split("\n")[0]).toBe("12월 11일(금) 마감 기준");
    expect(dataDateInfo("20261211", new Date("2026-12-14T08:00:00+09:00"), true)?.note).toBeNull();
    expect(dataDateInfo("20261214", new Date("2026-12-14T20:00:00+09:00"), true)).toBeNull();
    expect(dataDateInfo("20261211", new Date("2026-12-14T21:00:00+09:00"), true)?.note).toContain("아직 안 들어왔어요");
    expect(addDataNote("헤더 없는 되묻기?", info)).toBe("헤더 없는 되묻기?");
  });
});

describe("수급 방향 채우기 (2026-12-15: 가벼운 모델이 investorSide를 빼 조건이 빠지던 것)", () => {
  const a = { investor: "foreignInst", investorDays: 2, priceDays: 2, priceDirection: "up" };
  it("방향이 없으면 질문 말로: 매도·팔았·판 → 순매도, 아니면 순매수", () => {
    expect(fillInvestorSide("screen_stocks", a, "2일 연속 상승 하고 외국인과 기관이 2일 연속 순매수").investorSide).toBe("buy");
    expect(fillInvestorSide("screen_stocks", a, "외국인과 기관이 같이 매수한 종목").investorSide).toBe("buy");
    expect(fillInvestorSide("screen_stocks", a, "기관이 5일 연속 판 코스피 종목").investorSide).toBe("sell");
    expect(fillInvestorSide("screen_stocks", a, "외국인이 3일 연속 매도").investorSide).toBe("sell");
    expect(fillInvestorSide("screen_stocks", a, "외국인이 팔았는데 오른 종목").investorSide).toBe("sell");
    expect(fillInvestorSide("screen_stocks", a, "판단해 줘 외국인 산 종목").investorSide).toBe("buy"); // '판단'은 매도가 아님
  });
  it("방향이 이미 있거나 수급 조건이 없거나 다른 도구면 그대로", () => {
    const sell = { ...a, investorSide: "sell" };
    expect(fillInvestorSide("screen_stocks", sell, "순매수")).toBe(sell);
    const noInv = { priceDays: 2 };
    expect(fillInvestorSide("screen_stocks", noInv, "매도")).toBe(noInv);
    expect(fillInvestorSide("get_stock", a, "매도")).toBe(a);
  });
});

describe("기준 %가 있으면 순위 말고 기준 검색 (2026-12-17 '10일동안 -20%'에 892종목)", () => {
  it("순위 도구 → 만능 검색으로, 방향은 부호·말로", () => {
    expect(thresholdToScreen("rank_period_returns", { days: 10, direction: "down" }, "10일동안 -20%")).toEqual({
      name: "screen_stocks", args: { periodDays: 10, maxPeriodReturnPct: -20, sortBy: "periodAsc" },
    });
    expect(thresholdToScreen("rank_period_returns", { days: 20, direction: "down", market: "KOSDAQ" }, "20일 동안 30% 하락한 곳")).toEqual({
      name: "screen_stocks", args: { periodDays: 20, maxPeriodReturnPct: -30, sortBy: "periodAsc", market: "KOSDAQ" },
    });
    expect(thresholdToScreen("rank_period_returns", { days: 5 }, "5거래일 중 15% 오른 종목")).toEqual({
      name: "screen_stocks", args: { periodDays: 5, minPeriodReturnPct: 15, sortBy: "periodDesc" },
    });
    expect(thresholdToScreen("rank_period_returns", { days: 20, minAvgTradeValueEok: 50 }, "20일동안 -20%이고 거래대금 50억").args).toMatchObject({ minAvgTradeValueEok: 50, maxPeriodReturnPct: -20 });
  });
  it("기준 숫자·방향이 없거나 다른 도구면 그대로", () => {
    const keep = { days: 10, direction: "down" };
    expect(thresholdToScreen("rank_period_returns", keep, "10일 동안 가장 많이 내린 종목")).toEqual({ name: "rank_period_returns", args: keep });
    expect(thresholdToScreen("rank_period_returns", keep, "10일 동안 20% 움직인 종목")).toEqual({ name: "rank_period_returns", args: keep });
    expect(thresholdToScreen("rank_period_returns", { fromDate: "2026-11-01" }, "11월부터 -20%").name).toBe("rank_period_returns");
    expect(thresholdToScreen("screen_stocks", keep, "10일동안 -20%")).toEqual({ name: "screen_stocks", args: keep });
  });
});

describe("조회 없이 지어낸 답 막기 (2026-12-17 22:47 '총 18개…다시 찾아볼까요?')", () => {
  it("물음표로 끝나도 그 앞에 결과 숫자가 있으면 조회부터", () => {
    const made = "12월 17일 마감 기준\n\n오늘 시가 갭이 4% 이상 벌어지고 거래대금이 100억 원을 넘은 종목은 총 18개예요.\n- **아이진** (0.64% 상승 마감, 거래대금 1,482억 원)\n\n거래대금 조건이 다소 높을 수 있으니, 원하시면 기준을 낮춰서 다시 찾아볼까요?";
    expect(needsLookup("4%갭 상승  하고  거래대그이 100억 이상", made, 0)).toBe(true);
  });
  it("결과 없이 되묻기만 하면(숫자가 질문 안에만 있어도) 그대로", () => {
    expect(needsLookup("갭상승 종목", "3%와 5% 중 어느 기준으로 찾을까요?", 0)).toBe(false);
    expect(needsLookup("연속 상승 종목", "며칠 연속인지 알려 주시겠어요?", 0)).toBe(false);
  });
});

describe("N일·N개월 중 저점/고점 기간 바로잡기 (2026-12-18 17:52 '120일중 저점'이 2거래일 중 최저로)", () => {
  it("기간이 없거나 2 미만이면 질문의 기간으로, 뜻 없는 lowDays는 뺌", () => {
    expect(fixLowHighDays("screen_stocks", { lowestInDays: 1, minAvgTradeValueEok: 100, lowDays: 120 }, "120일중 저점이고  거래대금 100억 이상"))
      .toEqual({ lowestInDays: 120, minAvgTradeValueEok: 100 });
    expect(fixLowHighDays("screen_stocks", { minTradeValueEok: 100 }, "6개월기간 동안 저점이고 거래대금이 100억원")).toEqual({ minTradeValueEok: 100, lowestInDays: 126 });
    expect(fixLowHighDays("screen_stocks", {}, "60거래일 중 최고가인 종목")).toEqual({ highestInDays: 60 });
  });
  it("이미 맞게 넣었거나, 저점 대비(저점에서 X%)거나, 다른 도구면 그대로", () => {
    const ok = { lowestInDays: 125, minTradeValueEok: 100 };
    expect(fixLowHighDays("screen_stocks", ok, "6개월중 저점인 종목")).toEqual(ok);
    const fromLow = { minFromLowPct: 10, lowDays: 20 };
    expect(fixLowHighDays("screen_stocks", fromLow, "20일중 저점에서 10% 오른 종목")).toEqual(fromLow);
    expect(fixLowHighDays("screen_stocks", {}, "20일 저점 대비 5% 안쪽")).toEqual({});
    expect(fixLowHighDays("rank_period_returns", { days: 20 }, "20일중 저점")).toEqual({ days: 20 });
  });
});

describe("날짜 바로잡기 (2026-12-20 아버지 기록: 2025-12-18로 '없어요' 3번, '5일전에 15%'를 5일 누적으로)", () => {
  const sat = new Date("2026-12-19T12:00:00Z"); // 토 21시 KST — 마지막 개장일 12/18(금)
  it("'M월 D일'이 있으면 그 날짜, 연도는 가장 최근 그날", () => {
    expect(fixAsOfDate("screen_stocks", { maxCloseVsHighPct: -5, asOfDate: "2025-12-18" }, "12월18일에 고가에서 -5%하락 하고 15%오른 종목", sat).asOfDate).toBe("2026-12-18");
    expect(fixAsOfDate("screen_stocks", { maxFromHighPct: -5, asOfDate: "2026-12-18" }, "12월16일 고가에서 -5%종가", sat).asOfDate).toBe("2026-12-16");
    expect(fixAsOfDate("screen_stocks", { minGapPct: 5 }, "12월 12일에 5%갭상승", sat).asOfDate).toBe("2026-12-12");
    expect(fixAsOfDate("screen_stocks", { minGapPct: 5 }, "1월 5일 5%갭상승", sat).asOfDate).toBe("2026-01-05");
    expect(fixAsOfDate("screen_stocks", { minGapPct: 5 }, "12월 25일 5%갭상승", new Date("2026-12-20T03:00:00Z")).asOfDate).toBe("2025-12-25"); // 아직 안 온 날 → 작년
  });
  it("날짜 말이 없으면 AI가 넣은 날짜의 연도만 고침", () => {
    expect(fixAsOfDate("screen_stocks", { maCross: "golden", asOfDate: "2025-12-18" }, "오늘 골든크로스 종목중 외국인이 3일연속 순매수", sat).asOfDate).toBe("2026-12-18");
    expect(fixAsOfDate("screen_stocks", { maCross: "golden" }, "그리고 골든크로스인것", sat)).toEqual({ maCross: "golden" });
  });
  it("'N일전에'는 거래일로 N일 전 그날 하루, 'N일 동안 합쳐서'로 풀었으면 그날 등락으로", () => {
    expect(fixAsOfDate("screen_stocks", { periodDays: 5, minPeriodReturnPct: 15, sortBy: "periodDesc" }, "5일전에 15%이상 오른종목", sat))
      .toEqual({ asOfDate: "2026-12-11", minTodayChangePct: 15 });
    expect(fixAsOfDate("screen_stocks", { minTodayChangePct: 20, asOfDate: "2026-12-16" }, "3일전에 20%이상", sat).asOfDate).toBe("2026-12-15");
    expect(fixAsOfDate("screen_stocks", { minTodayChangePct: 20 }, "2일 전 20% 이상", sat).asOfDate).toBe("2026-12-16");
    // 장중(개장일 낮)이면 오늘이 기준: 12/21(월) 11시의 '1일전' = 12/18(금)
    expect(fixAsOfDate("screen_stocks", { minTodayChangePct: 5 }, "1일전에 5%", new Date("2026-12-21T02:00:00Z")).asOfDate).toBe("2026-12-18");
  });
  it("'5일전이 최저가'·'최근 3일전에'·'20일 전에 비해'·'부터'·'작년'은 그대로", () => {
    const low = { minLowDaysAgo: 5, maxLowDaysAgo: 5 };
    expect(fixAsOfDate("screen_stocks", low, "5일전이 최저가", sat)).toEqual(low);
    expect(fixAsOfDate("screen_stocks", { maCross: "golden", crossWithinDays: 3 }, "죄근 3일전에 골든크로스", sat)).toEqual({ maCross: "golden", crossWithinDays: 3 });
    expect(fixAsOfDate("screen_stocks", { periodDays: 20, minPeriodReturnPct: 10 }, "20일 전에 비해 10% 오른", sat)).toEqual({ periodDays: 20, minPeriodReturnPct: 10 });
    expect(fixAsOfDate("screen_stocks", { periodFrom: "2026-12-16" }, "12월16일부터 오늘까지 오른 종목", sat)).toEqual({ periodFrom: "2026-12-16" });
    expect(fixAsOfDate("screen_stocks", { asOfDate: "2025-12-18" }, "작년 12월18일 상한가", sat)).toEqual({ asOfDate: "2025-12-18" });
    expect(fixAsOfDate("rank_period_returns", { days: 5 }, "5일전에 15%", sat)).toEqual({ days: 5 });
  });
});

describe("'고가에서 -5%'·'N% 오른' 해석 고정 (2026-12-20 06:44·19:19 아버지 기록)", () => {
  it("'고가'는 그날 고가 대비 종가", () => {
    expect(fixHighLowWords("screen_stocks", { maxFromHighPct: -5 }, "12월16일 고가에서-5%")).toEqual({ maxCloseVsHighPct: -5 });
    expect(fixHighLowWords("screen_stocks", { maxFromHighPct: -5, highDays: 3 }, "12월16일 고가에서 -5%종가")).toEqual({ maxCloseVsHighPct: -5 });
  });
  it("고점·최고가·N일 고가·52주는 기간 최고가 그대로", () => {
    for (const q of ["고점에서 20% 빠진", "최고가 대비 -10%", "20일 고가 대비 -10%", "52주 고가에서 30% 하락"]) {
      expect(fixHighLowWords("screen_stocks", { maxFromHighPct: -10 }, q)).toEqual({ maxFromHighPct: -10 });
    }
  });
  it("저점·바닥 말 없이 'N% 오른'이면 그날 등락", () => {
    expect(fixHighLowWords("screen_stocks", { maxCloseVsHighPct: -5, minFromLowPct: 15 }, "12월18일에 고가에서 -5%하락 하고 15%오른 종목"))
      .toEqual({ maxCloseVsHighPct: -5, minTodayChangePct: 15 });
    expect(fixHighLowWords("screen_stocks", { minFromLowPct: 15, lowDays: 20 }, "20일 저점에서 15% 오른")).toEqual({ minFromLowPct: 15, lowDays: 20 });
    expect(fixHighLowWords("screen_stocks", { minFromLowPct: 15 }, "바닥 찍고 15% 반등")).toEqual({ minFromLowPct: 15 });
  });
});

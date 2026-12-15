// 2026-12-15 아버지 기록: 같은 대화에서 새로 물은 조건이 앞 질문 조건과 합쳐져 0개 → 이번 조건만으로 다시 찾아 같이 보여줌
import { afterEach, describe, expect, it, vi } from "vitest";
import * as tools from "./tools";
import { ask, carryOverSplit, withCarryNote } from "./gemini";

const prevFlow = { investorSide: "buy", investorDays: 2, priceDays: 2, priceDirection: "up", investor: "foreignInst" };
const prevTrend = { trend: "up", maxPeriodReturnPct: 20, trendDays: 40, periodDays: 40, minPeriodReturnPct: 5 };

describe("이어 묻기: 앞 조건 떼어 내기", () => {
  it("'거래량이 3배 증가' — 앞의 2일 연속 상승·외국인·기관 매수를 떼고 거래량만", () => {
    expect(carryOverSplit(prevFlow, { ...prevFlow, minVolRatio: 3, volumeBasis: "volume" })).toEqual({
      fresh: { minVolRatio: 3, volumeBasis: "volume" },
      dropped: ["investorSide", "investorDays", "priceDays", "priceDirection", "investor"],
    });
  });
  it("'20일선을 5일선이 돌파' — 앞의 40일 우상향을 떼고 5·20일선 교차만 (같은 묶음은 함께)", () => {
    expect(carryOverSplit(prevTrend, { ...prevTrend, maSlow: 20, maCross: "golden", maFast: 5, limit: 10 })?.fresh).toEqual({ maSlow: 20, maCross: "golden", maFast: 5, limit: 10 });
  });
  it("같은 묶음 안에서 값만 바뀌면 떼지 않음 (기간만 바꾼 '20일로')", () => {
    expect(carryOverSplit({ periodDays: 10, minPeriodReturnPct: -20 }, { periodDays: 20, minPeriodReturnPct: -20 })).toBeNull();
  });
  it("이어받은 게 없거나 새 조건이 없으면 그대로", () => {
    expect(carryOverSplit(prevFlow, { minVolRatio: 3, volumeBasis: "volume" })).toBeNull();
    expect(carryOverSplit(prevFlow, { ...prevFlow })).toBeNull();
    expect(carryOverSplit(prevFlow, { ...prevFlow, limit: 5 })).toBeNull(); // 개수만 바꾼 건 새 조건이 아님
  });
  it("안내 줄: '이렇게 찾았어요' 아래, AI가 이미 말했으면 안 붙임", () => {
    const note = "앞 질문 조건(2일 연속 상승)까지 합치면 0개라, 이번 조건만으로 찾았어요.";
    expect(withCarryNote("12월 14일 마감 기준\n이렇게 찾았어요: 거래량 3배\n118개예요.", note)).toBe(`12월 14일 마감 기준\n이렇게 찾았어요: 거래량 3배\n${note}\n118개예요.`);
    expect(withCarryNote("12월 14일 마감 기준\n118개예요.", note)).toBe(`12월 14일 마감 기준\n${note}\n118개예요.`);
    expect(withCarryNote("앞 조건과 합치면 0개라 …", note)).toBe("앞 조건과 합치면 0개라 …");
    expect(withCarryNote("그대로", null)).toBe("그대로");
  });
});

/** Gemini 스트림 흉내: data: 줄 하나 */
const sse = (parts: unknown[]) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts } }], usageMetadata: { totalTokenCount: 10 } })}\n\n`, { status: 200, headers: { "Content-Type": "text/event-stream" } });

describe("이어 묻기 전체 흐름 (AI 응답 흉내)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  async function run(question: string, combinedCount: number) {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GEMINI_MODELS", "test-model");
    vi.spyOn(tools, "loadCtx").mockResolvedValue({ days: [{ basDd: "20261214", rows: [] }], flows: [], ml: null } as never);
    const screen = vi.spyOn(tools.TOOL_IMPL, "screen_stocks").mockImplementation(async (_ctx, a) => {
      const fresh = !("investor" in a);
      const n = fresh ? 118 : combinedCount;
      const conditions = fresh ? ["오늘 거래량이 20일 평균의 3배 이상"] : ["가격 2일 연속 상승", "외국인·기관 2일 연속 동시 순매수", "오늘 거래량이 20일 평균의 3배 이상"];
      return { data: { basDd: "20261214", count: n, conditions }, cards: { title: `조건 (${n}종목)`, items: Array.from({ length: Math.min(n, 3) }, (_, i) => ({ code: `00000${i}`, name: `종목${i}`, market: "KOSPI" as const, sub: "" })) } };
    });
    const replies = [
      sse([{ functionCall: { name: "screen_stocks", args: { ...prevFlow, minVolRatio: 3, volumeBasis: "volume" } } }]),
      sse([{ text: "12월 14일 마감 기준\n이렇게 찾았어요: 오늘 거래량이 20일 평균의 3배 이상\n조건에 맞는 종목은 118개예요." }]),
    ];
    vi.stubGlobal("fetch", vi.fn(async () => replies.shift() ?? sse([{ text: "끝" }])));
    const history = [
      { role: "user" as const, text: "2일 연속 상승 하고 외국인과 기관이 2일 연속 순매수" },
      { role: "assistant" as const, text: "6개예요.", lastQuery: `screen_stocks ${JSON.stringify(prevFlow)}` },
      { role: "user" as const, text: question },
    ];
    const reply = await ask(history);
    return { reply, screen };
  }

  it("합쳐서 0개면 이번 조건만으로 다시 찾아 결과·안내·다음 이어 묻기 기준을 바꿈", async () => {
    const { reply, screen } = await run("거래량이 3배 증가", 0);
    expect(screen).toHaveBeenCalledTimes(2);
    expect(screen.mock.calls[1][1]).toEqual({ minVolRatio: 3, volumeBasis: "volume" });
    expect(reply.text).toContain("앞 질문 조건(가격 2일 연속 상승, 외국인·기관 2일 연속 동시 순매수)까지 합치면 0개라, 이번 조건만으로 찾았어요.");
    expect(reply.cards?.title).toContain("118");
    expect(reply.lastQuery).toBe(`screen_stocks ${JSON.stringify({ minVolRatio: 3, volumeBasis: "volume" })}`);
    expect(reply.calls?.map((c) => c.name)).toEqual(["screen_stocks", "screen_stocks"]);
  });

  it("합친 결과가 있으면 그대로, '그중'처럼 좁히라고 했으면 0개여도 그대로", async () => {
    const a = await run("거래량이 3배 증가", 4);
    expect(a.screen).toHaveBeenCalledTimes(1);
    expect(a.reply.text).not.toContain("합치면");
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    const b = await run("그중 거래량이 3배 증가", 0);
    expect(b.screen).toHaveBeenCalledTimes(1);
    expect(b.reply.text).not.toContain("합치면");
  });
});

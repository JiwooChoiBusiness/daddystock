import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/assistant/route";
import { GET as settingsGet, PUT as settingsPut } from "@/app/api/admin/assistant-settings/route";
import * as store from "@/lib/server/objectStore";
import * as admin from "@/lib/admin/auth";
import * as auth from "@/lib/auth/current";
import * as llm from "@/lib/report/llm";
import * as tools from "./tools";
import * as qlog from "./qlog";
import { DEFAULTS, INITIAL, validParameters } from "./methods";
import { analyze } from "./analysis";
import { AnalysisTimeout, analysisContext } from "./analysisContext";
import { Execution } from "./trace";
import { resolveMode } from "./modes";
import { runAssistant } from "./router";

const stock = { code: "005930", market: "KOSPI" as const, name: "삼성전자" };
const bars = Array.from({ length: 40 }, (_, i) => {
  const d = new Date(Date.UTC(2026, 9, 26 + i + Math.floor(i / 5) * 2));
  const close = 100 + i;
  return { basDd: d.toISOString().slice(0, 10).replaceAll("-", ""), savedAt: 0, rows: [
    { ...stock, close, open: close - 1, high: close + 1, low: close - 2, volume: 50, changePct: 100 / (close - 1), change: 1, tradeValue: 2e12, sector: "" },
  ] };
});
const ctx: tools.Ctx = {
  days: bars.slice(-6), longDays: async (n = 30) => bars.slice(-n),
  flows: bars.slice(-5).map(d => ({ ...d, rows: [{ ...stock, foreign: [1e8, 1], institution: [-2e8, -1] }] })), ml: null,
};
const history = (text: string) => [{ role: "user" as const, text }];
const req = (body?: unknown, method = "POST") => new NextRequest("http://localhost/api/assistant", {
  method, body: JSON.stringify(body), headers: { "content-type": "application/json" },
});
const ask = (o: unknown = {}) => POST(req({ history: history("삼성전자 분석해 줘"), ...(o as object) }));
const fakeModel = (name: string, args: object) => {
  const seq = [{ functionCall: { name, args } }, { text: "종합했어요." }];
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_, options) => {
    calls.push(options.body);
    const content = { role: "model", parts: [seq.shift()] };
    return new Response("data: " + JSON.stringify({ candidates: [{ content }] }) + "\n\n");
  }));
  return calls;
};
beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "mock");
  vi.stubEnv("REPORT_GEMINI_API_KEY", "mock");
  vi.stubEnv("GEMINI_MODELS", "test-model");
  vi.spyOn(store, "storeEnabled").mockReturnValue(false);
  vi.spyOn(auth, "currentAccount").mockResolvedValue(null);
  vi.spyOn(tools, "loadCtx").mockResolvedValue(ctx);
  vi.spyOn(qlog, "writeQLog").mockResolvedValue();
  vi.stubGlobal("fetch", () => { throw Error("unexpected network"); });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function sse(parts: object[], tokens = 17) {
  const packet = (p: object[], n: number) => "data: " + JSON.stringify({
    candidates: [{ content: { role: "model", parts: p } }], usageMetadata: { totalTokenCount: n },
  }) + "\n\n";
  return new Response(packet([], 3) + packet(parts, tokens));
}
const invoke = (args: object = {}) => ({ functionCall: { name: "get_stock", args: { query: stock.code, ...args } } });
const lastTrace = () => vi.mocked(qlog.writeQLog).mock.calls.at(-1)![0].trace!;

describe("계산을 유지하는 자동 요약과 해석 재시도", () => {
  const device = "device_1234";
  const invokeStrategy = invoke({ agents: ["strategy", "trend", "flow"], testRule: { buy: "close > 0", maxHoldDays: 3 } });
  async function fallback() {
    const send = vi.fn().mockResolvedValueOnce(sse([{ thought: true, text: "기준일 자료를 확인할게요." }, invokeStrategy]))
      .mockImplementation(async () => new Response("", { status: 503 }));
    vi.stubGlobal("fetch", send);
    const events = (await (await ask({ device, stream: true, history: history("삼성전자 종합 분석하고 종가가 0보다 크면 매수하고 3일 보유 백테스트") })).text())
      .trim().split("\n").map(line => JSON.parse(line));
    return { send, events, reply: events.at(-1).reply };
  }

  it("자동 요약은 실패 문구와 수치표를 반복하지 않고 표본 부족과 원래 생각 요약을 유지", async () => {
    const { reply, events } = await fallback();
    expect(reply.summary).toBe("automatic");
    expect(reply.text).toContain("9건");
    expect(reply.text).toContain("30건");
    expect(reply.text).not.toMatch(/요약을 마치지|서버 응답|최대 3일 보유|[⚠✅❌📊]/u);
    expect(reply.strategy).toMatchObject({ wins: 9, trades: 9, winRate: 100 });
    expect(reply.retry).toEqual({ id: expect.any(String), expiresAt: expect.any(Number) });
    expect(events.some(e => e.step?.source === "model" && e.step.text === "기준일 자료를 확인할게요.")).toBe(true);
    expect(events.some(e => e.step?.title === "데이터 기반 자동 요약")).toBe(true);
    expect(lastTrace().summary).toBe("automatic");
    expect(lastTrace().entries.find(e => e.kind === "model")?.summaries).toBe(1);
    expect(JSON.stringify(lastTrace())).not.toContain(reply.retry.id);
  });

  it("저장된 분석 결과로 생성 요청 한 번만 실행한다. 원래 계산, 분석 설정, 이전 생각은 요청하지 않음", async () => {
    const { send, reply } = await fallback();
    send.mockReset().mockResolvedValueOnce(sse([{ thought: true, text: "표본이 충분한지 확인할게요." }, { text: "종료 거래가 9건에 그쳐요." }]));
    vi.mocked(tools.loadCtx).mockClear();
    const body = { stream: true, device, retryId: reply.retry.id };
    const events = (await (await POST(req(body))).text()).trim().split("\n").map(line => JSON.parse(line));
    expect(events.some(e => e.step?.source === "model" && e.step.text.includes("표본"))).toBe(true);
    expect(events.at(-1).reply).toMatchObject({ summary: "ai", text: "종료 거래가 9건에 그쳐요.", basDd: reply.basDd });
    expect(send).toHaveBeenCalledTimes(1);
    const request = JSON.parse(send.mock.calls[0][1].body);
    expect(request.tools).toBeUndefined();
    expect(request.contents).toHaveLength(1);
    const data = JSON.parse(request.contents[0].parts[0].text);
    expect(data.analysis.strategy).toEqual(reply.strategy);
    expect(JSON.stringify(data)).not.toMatch(/mlReview|trace|기준일 자료를 확인할게요/);
    expect(tools.loadCtx).not.toHaveBeenCalled();
    expect(lastTrace()).toMatchObject({ retryOf: reply.logId, summary: "ai", usage: { limit: 1, calls: 1, reported: 1 } });
    expect(lastTrace().entries.map(e => e.name)).toEqual(["synthesis", "gemini"]);
    expect((await POST(req(body))).status).toBe(410);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("다른 기기, 변경한 재시도 입력, 만료된 결과는 거절", async () => {
    const { reply, send } = await fallback();
    const body = { retryId: reply.retry.id, device };
    send.mockClear();
    expect((await POST(req({ ...body, device: "other_123" }))).status).toBe(410);
    expect((await POST(req({ ...body, history: history("다른 질문") }))).status).toBe(400);
    vi.spyOn(Date, "now").mockReturnValue(reply.retry.expiresAt + 1);
    expect((await POST(req(body))).status).toBe(410);
    expect(send).not.toHaveBeenCalled();
  });

  it("재시도 실패 시에도 모델 변경, 생각 번역, 재조회 없이 한 번만 호출", async () => {
    const { reply, send } = await fallback();
    send.mockReset().mockResolvedValueOnce(Response.json({ error: { message: "thinking" } }, { status: 400 }));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await POST(req({ retryId: reply.retry.id, device }));
    expect(res.status).toBe(502);
    expect(send).toHaveBeenCalledTimes(1);
    expect(lastTrace().usage).toMatchObject({ limit: 1, calls: 1 });
  });

  it("불안정한 모델 뒤에 경량 모델을 배치하고 다음 요청에서 오류 모델을 잠시 보류", async () => {
    vi.stubEnv("GEMINI_MODELS", "slow-model,slow-alternative,stable-flash-lite");
    const send = vi.fn().mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(sse([invoke()])).mockResolvedValueOnce(sse([{ text: "첫 종합 결과" }]))
      .mockResolvedValueOnce(sse([invoke()])).mockResolvedValueOnce(sse([{ text: "다음 종합 결과" }]));
    vi.stubGlobal("fetch", send);
    const first = await (await ask()).json();
    expect(first.summary).toBe("ai");
    expect(send.mock.calls[1][0]).toContain("stable-flash-lite");
    expect(JSON.parse(send.mock.calls[2][1].body).tools).toBeUndefined();
    expect(lastTrace().usage?.calls).toBe(3);
    const second = await (await ask()).json();
    expect(second.summary).toBe("ai");
    expect(lastTrace().deferredModels).toContain("slow-model");
    expect(send.mock.calls[3][0]).not.toContain("slow-model");
    expect(lastTrace().usage?.calls).toBe(2);
  });

  it("계산이 끝나면 다음 모델에서 도구 없이 종합 답변만 복구", async () => {
    vi.stubEnv("GEMINI_MODELS", "fails-on-summary,healthy-summary");
    const send = vi.fn().mockResolvedValueOnce(sse([invoke()]))
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(sse([{ text: "복구된 답변" }]));
    vi.stubGlobal("fetch", send);
    const res = await (await ask()).json();
    expect(res).toMatchObject({ summary: "ai", text: "복구된 답변", model: "healthy-summary" });
    expect(JSON.parse(send.mock.calls[2][1].body).tools).toBeUndefined();
    expect(lastTrace().plans).toHaveLength(1);
    expect(lastTrace().usage?.calls).toBe(3);
  });

  it("실제 근거가 없는 ML 단독 요청에는 자동 해석이나 재시도를 제안하지 않음", async () => {
    const calls = fakeModel("get_stock", { query: stock.code, agents: ["ml"] });
    const reply = await (await ask({ history: history("삼성전자 ML만 분석해줘") })).json();
    expect(calls).toHaveLength(1);
    expect(reply.summary).toBe("unavailable");
    expect(reply.retry).toBeUndefined();
    expect(reply.text).toContain("공개 ML 등급이 없어요");
  });

  it("AI 본문의 그림 기호만 제거하며 제공된 생각 요약은 원문 유지", async () => {
    const send = vi.fn().mockResolvedValueOnce(sse([{ thought: true, text: "오늘 수급을 확인해요." }, invoke()]))
      .mockResolvedValueOnce(sse([{ text: "\u{1F4CA} 수급이 엇갈려요." }]));
    vi.stubGlobal("fetch", send);
    const reply = await (await ask()).json();
    expect(reply.text).toBe("수급이 엇갈려요.");
    expect(reply.steps.some((step: { text?: string }) => step.text === "오늘 수급을 확인해요.")).toBe(true);
  });
});

describe("종합 분석 오케스트레이터", () => {
  it("기한이 지나면 같은 시계열을 기다리는 모든 분기를 즉시 해제", async () => {
    vi.useFakeTimers();
    try {
      const longDays = vi.fn(() => new Promise<tools.Ctx["days"]>(() => {}));
      const data = analysisContext({ ...ctx, longDays }, Date.now() + 100);
      const pending = Promise.allSettled([data.longDays!(21), data.longDays!(21)]);
      await vi.advanceTimersByTimeAsync(100);
      for (const task of await pending) {
        expect(task.status).toBe("rejected");
        if (task.status === "rejected") expect(task.reason).toBeInstanceOf(AnalysisTimeout);
      }
      expect(longDays).toHaveBeenCalledTimes(1);
      await expect(data.longDays!(30)).rejects.toBeInstanceOf(AnalysisTimeout);
      expect(longDays).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("과거 기준일, 시장 전체 요청에는 기준일 현재 선택 종목으로 임의 검증하지 않음", async () => {
    const latest = await tools.TOOL_IMPL.get_stock(ctx, { query: stock.code }, true);
    const data = { ...latest, data: { basDd: bars.at(-3)!.basDd } };
    const input = { tool: "get_stock", question: "조건에 맞으면 매수 후 3일 보유 백테스트", testRule: { buy: "close > 0", maxHoldDays: 3 } };
    const run = new Execution();
    const past = await analyze(ctx, data, DEFAULTS, run, input);
    const market = await analyze(ctx, latest, DEFAULTS, run, { ...input, question: "코스피 전체 " + input.question });
    expect(past.warnings.join(" ")).toContain("과거 기준일");
    expect(market.warnings.join(" ")).toContain("시장 전체");
    expect(run.trace.entries.some(e => e.name === "backtest")).toBe(false);
  });
  it("모델이 보낸 요약과 서버 분석을 구분하고 같은 일봉 요청과 누계 토큰을 한 번만 집계", async () => {
    const longDays = vi.fn(ctx.longDays!);
    vi.mocked(tools.loadCtx).mockResolvedValue({ ...ctx, longDays });
    const summary = "삼성전자의 수급과 가격 방향을 확인할게요.";
    const send = vi.fn().mockResolvedValueOnce(sse([{ thought: true, text: summary },
      invoke({ agents: ["trend", "flow", "flow", "bogus", "strategy"] })]))
      .mockResolvedValueOnce(sse([{ text: "두 투자 주체가 엇갈렸어요." }], 23));
    vi.stubGlobal("fetch", send);
    const events = (await (await ask({ stream: true })).text()).trim().split("\n").map(s => JSON.parse(s));
    const response = events.at(-1).reply;
    expect(events.some(e => e.step?.source === "model" && e.step.text === summary)).toBe(true);
    expect(events.some(e => e.step?.type === "analysis" && e.step.title === "위험 추가 분석")).toBe(true);
    expect(response.text).not.toContain(summary);
    expect(response.analysis.agents).toEqual(["trend", "flow", "risk"]);
    expect(response.analysis.items[0].risk).toBeTruthy();
    expect(response.lastQuery).not.toContain("agents");
    expect(response.tokens).toBe(40);
    expect(send).toHaveBeenCalledTimes(2);
    expect(longDays).toHaveBeenCalledTimes(1);
    expect(lastTrace().usage).toEqual({ calls: 2, limit: 4, tokens: 40, reported: 2 });
    expect(lastTrace().plans?.[0].extra).toContain("변동성");
    expect(JSON.parse(send.mock.calls[1][1].body).contents.at(-1).parts[0].functionResponse.response.result.analysis.checks).toEqual(response.analysis.checks);
  });

  it("서로 독립인 자료는 병렬로 읽고 수급 분석은 거래일을 맞춘 후에만 실행", async () => {
    const run = new Execution();
    let finish!: (xs: tools.Ctx["flows"]) => void;
    const wait = new Promise<tools.Ctx["flows"]>(r => { finish = r; });
    const flowsUntil = vi.fn(() => wait);
    let priced!: () => void;
    const ready = new Promise<void>(r => { priced = r; });
    run.onAgent = e => { if (e.name === "trend" && e.status === "ok") priced(); };
    const stockData = await tools.TOOL_IMPL.get_stock(ctx, { query: stock.code }, true);
    const report = analyze({ ...ctx, flowsUntil, longDays: async () => {
      if (!flowsUntil.mock.calls.length) await Promise.resolve();
      expect(flowsUntil).toHaveBeenCalled();
      return bars;
    } }, stockData, DEFAULTS, run, { tool: "get_stock", question: "분석", agents: ["flow", "trend"] });
    await ready;
    expect(run.trace.entries.map(e => e.name)).not.toContain("flow");
    finish(ctx.flows);
    expect((await report).items[0].flow).toMatchObject({ foreignEok: 5 });
    expect(run.trace.entries.map(e => e.name).at(-1)).toBe("risk");
  });

  it("질문이 항목을 한정하면 추가 실행 없이 해당 항목만 계산", async () => {
    fakeModel("get_stock", { query: stock.code, agents: ["trend", "flow", "ml", "risk"] });
    const longDays = vi.fn(ctx.longDays!);
    vi.mocked(tools.loadCtx).mockResolvedValue({ ...ctx, longDays });
    const r = await (await ask({ history: history("삼성전자 수급만 분석해줘") })).json();
    expect(r.analysis.agents).toEqual(["flow"]);
    expect(r.analysis.checks[0]).toContain("엇갈려");
    expect(longDays).not.toHaveBeenCalled();
    expect(r.analysis.warnings).toEqual([]);
  });

  it("자료 한 종류가 실패해도 남은 분석과 경고를 반환", async () => {
    fakeModel("get_stock", { query: stock.code, agents: ["trend", "flow", "ml"] });
    vi.mocked(tools.loadCtx).mockResolvedValue({ ...ctx, flowsUntil: async () => { throw Error("internal"); } });
    const r = await (await ask()).json();
    expect(r.analysis.items[0].trend.returnPct).toBeCloseTo(16.81);
    expect(r.analysis.items[0].flow).toBeNull();
    expect(r.analysis.warnings.join("/")).toMatch(/ML/);
    expect(r.analysis.warnings.join("/")).toMatch(/수급/);
    expect(JSON.stringify(r)).not.toContain("internal");
    expect(lastTrace().entries.find(e => e.name === "analysis_flows")?.status).toBe("error");
  });

  it("복합 질문은 같은 생성 요청에서 규칙을 받고 기존 엔진의 실제 종료 거래를 반환", async () => {
    const lab = vi.spyOn(llm, "generateCalls");
    const calls = fakeModel("get_stock", { query: stock.code, agents: ["trend", "strategy"], testRule: { buy: "close > 0", maxHoldDays: 3 } });
    const result = await (await ask({ history: history("삼성전자 종합 분석하고 종가가 0보다 크면 사서 3일 보유하는 전략도 백테스트해 줘") })).json();
    expect(result.routing.resolved).toBe("analysis");
    expect(result.strategy).toMatchObject({ target: { universe: "codes", codes: [stock.code] }, trades: 9, wins: 9, roundTripCostPct: 0.25 });
    expect(result.analysis.checks.join("/")).toContain("9건");
    expect(result.lastQuery).not.toContain("testRule");
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain("avgReturnPct");
    expect(lab).not.toHaveBeenCalled();
  });

  it.each([undefined, { buy: "invalid()", maxHoldDays: 3 }, { buy: "close > 0" }, { buy: "close > 0", maxHoldDays: 9 }])("검증에 쓸 수 없는 규칙은 실행하지 않음 %j", async testRule => {
    fakeModel("get_stock", { query: stock.code, agents: ["trend"], testRule });
    const r = await (await ask({ history: history("삼성전자 종합 분석하고 종가가 0보다 크면 매수 후 3일 보유 백테스트") })).json();
    expect(r.strategy).toBeUndefined();
    expect(r.analysis.warnings.join(" ")).toContain("청산");
    expect(lastTrace().entries.map(e => e.name)).not.toContain("load_universe");
  });

  it("후속 시장 요약은 종목 카드와 분석 기준일을 유지하고 별도 실행 기록을 남김", async () => {
    const send = vi.fn().mockResolvedValueOnce(sse([invoke({ agents: ["trend"] })]))
      .mockResolvedValueOnce(sse([{ functionCall: { name: "market_summary" } }]))
      .mockResolvedValueOnce(sse([{ text: "종목과 시장을 확인했어요." }]));
    vi.stubGlobal("fetch", send);
    const r = await (await ask()).json();
    expect(r.analysis.items[0].code).toBe(stock.code);
    expect(r.basDd).toBe(bars.at(-1)?.basDd);
    expect(r.lastQuery).toContain("get_stock");
    expect(lastTrace().plans?.map(p => p.tool)).toEqual(["get_stock", "market_summary"]);
    expect(lastTrace().usage?.calls).toBe(3);
  });

  it("확인한 자료 없이 등급을 지어내면 한 번 재요청한 후 답변 보류", async () => {
    const send = vi.fn().mockImplementation(async () => sse([{ text: "상위 등급이에요." }]));
    vi.stubGlobal("fetch", send);
    const r = await (await ask()).json();
    expect(r.text).not.toContain("상위");
    expect(r.text).toContain("보류");
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("모델이 여러 조회를 요청하면 동시에 시작하고 실패와 중복을 격리", async () => {
    let resume!: () => void;
    const wait = new Promise<void>(resolve => { resume = resolve; });
    const get = tools.TOOL_IMPL.get_stock;
    const first = vi.spyOn(tools.TOOL_IMPL, "get_stock").mockImplementation(async (...args) => { await wait; return get(...args); });
    vi.spyOn(tools.TOOL_IMPL, "market_summary").mockImplementation(async () => { resume(); throw Error("failed"); });
    const send = vi.fn().mockResolvedValueOnce(sse([invoke(), invoke(), { functionCall: { name: "market_summary" } }]))
      .mockResolvedValueOnce(sse([{ text: "일부 확인됐어요." }]));
    vi.stubGlobal("fetch", send);
    const r = await (await ask()).json();
    expect(first).toHaveBeenCalledTimes(1);
    expect(r.analysis.items[0].code).toBe(stock.code);
    const replies = JSON.parse(send.mock.calls[1][1].body).contents.at(-1).parts;
    expect(replies[2].functionResponse.response.result).toHaveProperty("error");
    expect(r.lastQuery).toContain("get_stock");
    expect(lastTrace().plans).toHaveLength(1);
  });

  it("요약 번역과 모델 재시도를 합해도 생성 요청은 네 번까지, 실패 시 계산 결과 유지", async () => {
    vi.stubEnv("GEMINI_MODELS", "primary,second,third,fourth");
    const send = vi.fn().mockResolvedValueOnce(sse([{ thought: true, text: "Looking at stock trends" }, invoke({ agents: ["trend"] })]))
      .mockResolvedValueOnce(Response.json({ candidates: [{ content: { parts: [{ text: "추세를 확인해요." }] } }], usageMetadata: { totalTokenCount: 8 } }))
      .mockImplementation(async () => new Response("", { status: 503 }));
    vi.stubGlobal("fetch", send);
    const r = await (await ask()).json();
    expect(send).toHaveBeenCalledTimes(4);
    expect(r.steps).toContainEqual({ type: "thought", source: "model", text: "추세를 확인해요." });
    expect(lastTrace().usage).toMatchObject({ calls: 4, limit: 4, tokens: 25, reported: 2, fallback: "생성 한도 도달" });
    expect(r.tokens).toBe(25);
    expect(r.text).toContain("16.81%");
    expect(lastTrace().plans).toHaveLength(1);
  });

  it("생각 설정 재시도도 과금 시도에 포함하고 보완 조회는 한 차례로 제한", async () => {
    vi.stubEnv("GEMINI_MODELS", "without-thinking-level");
    const send = vi.fn().mockResolvedValueOnce(Response.json({ error: { message: "thinking level" } }, { status: 400 }))
      .mockResolvedValueOnce(sse([invoke()]))
      .mockResolvedValueOnce(sse([invoke()]))
      .mockResolvedValueOnce(sse([{ text: "확인했어요." }]));
    vi.stubGlobal("fetch", send);
    const r = await (await ask()).json();
    expect(send).toHaveBeenCalledTimes(4);
    expect(JSON.parse(send.mock.calls[3][1].body).tools).toBeUndefined();
    expect(r.text).toContain("확인했어요");
    expect(lastTrace().usage?.calls).toBe(4);
    expect(lastTrace().plans).toHaveLength(1);
  });
});

describe("라우팅·실제 도구·관리자 기록", () => {
  it("자동 기본, 명시한 모드 우선, 잘못된 값 거절", async () => {
    const body = await (await GET(req(undefined, "GET"))).json();
    expect(body.defaultMode).toBe("auto");
    expect(body.modes.map((m: { id: string }) => m.id)).toEqual(["auto", "quick", "analysis", "strategy"]);
    expect(resolveMode("auto", "외국인이 산 종목")).toHaveProperty("resolved", "quick");
    expect(resolveMode("auto", "이 종목 위험요인")).toHaveProperty("resolved", "analysis");
    expect(resolveMode("auto", "사서 5일 보유하면?")).toHaveProperty("resolved", "strategy");
    expect(resolveMode("auto", "외국인 순매수 기관 순매도 종목")).toHaveProperty("resolved", "quick");
    expect(resolveMode("quick", "백테스트")).toHaveProperty("resolved", "quick");
    expect((await ask({ mode: "other" })).status).toBe(400);
    expect((await ask({ strategyTarget: { universe: "codes", codes: ["wrong"] } })).status).toBe(400);
  });
  it("단일 종목에 대해 기준일을 맞춘 수치를 모델에 전달하고 출처는 관리자에만 기록", async () => {
    const calls = fakeModel("get_stock", { query: stock.code });
    const result = await (await ask()).json();
    expect(result.routing).toMatchObject({ requested: "auto", resolved: "analysis" });
    expect(result.analysis.items[0]).toMatchObject({ code: stock.code, flow: { foreignEok: 5, institutionEok: -10 }, risk: { maxDrawdownPct: 0 } });
    expect(result.analysis.items[0].trend.returnPct).toBeCloseTo(16.81);
    expect(calls[0]).toContain("표본 표준편차");
    expect(calls[1]).toContain("foreignEok");
    expect(result.trace).toBeUndefined();
    const log = vi.mocked(qlog.writeQLog).mock.calls[0][0];
    expect(log.routing).toEqual(result.routing);
    expect(log.trace?.settings).toEqual(INITIAL);
    const agents = log.trace!.entries.filter(e => e.kind === "agent");
    expect(agents.map(e => e.name)).toEqual(expect.arrayContaining(["analysis", "intent", "plan", "market", "trend", "flow", "risk", "cross_check", "synthesis"]));
    expect(log.trace?.usage).toMatchObject({ calls: 2, limit: 4 });
    expect(log.trace?.plans?.[0].checks[0]).toContain("엇갈려");
    expect(agents.find(e => e.name === "flow")?.sources).toContainEqual(expect.objectContaining({ id: "flows", snapshots: 5, to: bars.at(-1)?.basDd }));
    expect(log.trace?.entries.some(e => e.sources.some(s => s.id === "index"))).toBe(false);
  });
  it("스트리밍도 같은 라우팅, 빠른 검색은 추가 분석 없이 기존 카드 반환", async () => {
    const calls = fakeModel("get_stock", { query: stock.code });
    const response = await ask({ mode: "quick", stream: true });
    const chunks = (await response.text()).trim().split("\n").map(s => JSON.parse(s));
    const end = chunks.at(-1);
    expect(chunks[0]).toMatchObject({ type: "routing", routing: { requested: "quick", resolved: "quick" } });
    expect(chunks[1]).toMatchObject({ type: "agent", agent: { name: "quick", status: "running" } });
    expect(chunks.at(-2)).toMatchObject({ type: "agent", agent: { name: "quick", status: "ok" } });
    expect(end.type).toBe("done");
    expect(end.reply.routing.resolved).toBe("quick");
    expect(end.reply.cards.items[0].code).toBe(stock.code);
    expect(end.reply.analysis).toBeUndefined();
    expect(calls[0]).not.toContain("[종합 분석 모드]");
    expect(end.reply.calls).toBeUndefined();
  });
  it("종합 분석에서 네 모델의 판단을 요약하고 버전과 순위는 관리자 기록에 한정한다", async () => {
    const calls = fakeModel("get_stock", { query: stock.code });
    const dd = bars.at(-1)!.basDd;
    const info = { status: "ok" as const, labelsThrough: "20261127", ms: 7 };
    vi.mocked(tools.loadCtx).mockResolvedValue({
      ...ctx, ml: {
        basDd: dd, savedAt: Date.parse("2026-12-18T20:00:00+09:00"), version: "public-grade",
        inputs: { priceFrom: "20260615", flowFrom: "20260923", end: dd, labelsThrough: info.labelsThrough,
          priceSavedAt: 1, flowSavedAt: 2, ml2Version: "internal-2", ml3: { ...info, version: "internal-3" },
          ml4: { ...info, version: "internal-4" } },
        rows: Array.from({ length: 100 }, (_, i) => ({
          code: i === 0 ? stock.code : String(i).padStart(6, "0"), market: "KOSPI", p: 1 - i / 100, p2: 1 - i / 100,
          rank: i + 1, rank2: i + 1, rank3: i + 1, rank4: i + 1, risk4: 100 - i,
          g: i < 10 ? 1 : i >= 90 ? -1 : 0,
        })),
      },
    });
    const stream = await (await ask({ mode: "analysis", stream: true })).text();
    expect(stream).toContain("ML1");
    expect(calls[1]).toContain("ML1");
    expect(calls[1]).toMatch(/비교용.*ML2.*ML3.*ML4.*보류/);
    expect(stream + calls.join("")).not.toMatch(/internal-[234]|ml_cross|mlReview|risk4|rank3|rank4/);
    const review = vi.mocked(qlog.writeQLog).mock.calls[0][0].trace?.entries.find(e => e.name === "ml_cross")?.mlReview;
    expect(review?.versions.ML4).toBe("internal-4");
    expect(review?.decisions).toMatchObject([{ code: stock.code, group: "upper" }]);
  });
  it("자료가 부족하면 0으로 표시하지 않고 측정 기간과 누락을 반환", async () => {
    const run = new Execution();
    const result = await tools.TOOL_IMPL.get_stock(ctx, { query: stock.code });
    const data = await analyze({ ...ctx, flows: ctx.flows.slice(0, -1) }, result, { ...DEFAULTS, trendDays: 5, riskDays: 60 }, run);
    expect(data.items[0].risk).toBeNull();
    expect(data.items[0].flow).toBeNull();
    expect(data.items[0].trend?.returnPct).toBe(3.73);
    expect(data.warnings).toHaveLength(2);
  });
  it("추세와 표본 변동성, 낙폭은 같은 N일 구간에 맞춰 계산", async () => {
    const days = bars.slice(-3).map((d, i) => ({
      ...d, rows: [{ ...d.rows[0], close: [100, 110, 99][i], changePct: [0, 10, -10][i] }],
    }));
    const data = await analyze({ ...ctx, days }, {
      data: {}, cards: { title: "한 종목", items: [{ ...stock, sub: "" }] },
    }, { ...DEFAULTS, trendDays: 2, riskDays: 2, flowDays: 2 }, new Execution());
    expect(data.items[0].trend).toEqual({ returnPct: -1, vsMaPct: -5.26 });
    expect(data.items[0].risk).toEqual({ dailyVolPct: 14.14, maxDrawdownPct: -10 });
  });
  it("호출 실패도 관리자 기록에 남기고 사용자에게는 실행 기록을 반환하지 않음", async () => {
    fakeModel("get_stock", { query: stock.code });
    vi.spyOn(tools.TOOL_IMPL, "get_stock").mockRejectedValue(new Error("test lookup failed"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await ask();
    const entry = vi.mocked(qlog.writeQLog).mock.calls[0][0];
    expect(entry.trace?.entries.find(e => e.name === "get_stock")?.status).toBe("error");
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("test lookup failed");
  });
  it.each([["오늘 거래대금 1조 이상", 1], ["코스닥에서 오늘 거래대금 1조 이상", 0]] as const)("재조회는 실제 stats.count를 쓰고 명시한 시장은 유지 · %s", async (q, expected) => {
    fakeModel("screen_stocks", { market: "KOSDAQ", minTradeValueEok: 10000 });
    const result = await runAssistant([
      ...history("코스닥 종목"), { role: "assistant", text: "코스닥", lastQuery: 'screen_stocks {"market":"KOSDAQ"}' }, ...history(q),
    ], resolveMode("quick", q), new Execution(), {});
    expect(result.cards?.items).toHaveLength(expected);
    expect(result.calls).toHaveLength(expected + 1);
  });
  it("차트 사진도 선택한 모드와 판독 출처를 보존", async () => {
    const res = await (await ask({ mode: "analysis", history: history("마지막 3개"), phonePattern: { pattern: "양:0,32,0,31 양:31,63,30,62 양:62,100,59,90", total: 3 } })).json();
    expect(res.routing.resolved).toBe("analysis");
    expect(res.analysis.items[0].code).toBe(stock.code);
    expect(vi.mocked(qlog.writeQLog).mock.calls[0][0].trace?.entries.some(e => e.sources.some(s => s.id === "phone"))).toBe(true);
  });
});

describe("전략 검증", () => {
  const strategy = (buy: string) => vi.spyOn(llm, "generateCalls").mockResolvedValue({
    text: "", calls: [{ name: "set_strategy", args: { reply: "확인", stock: stock.name, buy, change: true, maxHoldDays: 3 } }],
  });
  it("자연어 전략을 실험실 엔진으로 검증하고 보유 중 거래는 통계에서 제외", async () => {
    const llmCall = strategy("close > 0");
    const result = await (await ask({ history: history("삼성전자 3일 보유 전략 검증") })).json();
    expect(result.routing.resolved).toBe("strategy");
    expect(llmCall.mock.calls[0][0]).toContain("표본 기준");
    // 2번 봉 시가 진입 → 4번 종가 청산, 다음 신호는 5번. 38번에 진입한 거래는 아직 보유 중.
    expect(result.strategy).toMatchObject({ stocks: 1, trades: 9, wins: 9, winRate: 100, roundTripCostPct: 0.25 });
    expect(result.strategy.warnings.join(" ")).toContain("30건");
    // 같은 기간 그냥 들고 있었을 때와 비교 (2026-12-16)
    expect(result.strategy.compare).toMatchObject({ stocks: 1, beatHold: expect.any(Number) });
    expect(typeof result.strategy.compare.strategyAvgPct).toBe("number");
    expect(typeof result.strategy.compare.holdAvgPct).toBe("number");
    expect(result.text).toContain("그냥 들고 있었을 때와 비교");
    expect(result.text).toMatch(/이 기간엔 .+(더 나았어요|비슷했어요)/);
    // 아직 팔지 못한 거래 (승률엔 빠지고 '전략대로'엔 들어감)도 답에 보임 (2026-12-16)
    expect(result.strategy.open).toMatchObject({ count: 1, worst: [expect.objectContaining({ code: stock.code, name: stock.name })] });
    expect(result.text).toContain("아직 팔지 못하고 들고 있는 거래 1건");
    expect(result.text.indexOf("아직 팔지 못하고")).toBeLessThan(result.text.indexOf("그냥 들고 있었을 때와 비교"));
    expect(result.lastQuery).toContain("strategy_test ");
    expect(vi.mocked(qlog.writeQLog).mock.calls[0][0].trace?.entries.map(e => e.name)).toContain("statistics");
  });
  it("결과의 이유를 물으면 직전 결과 글을 [지난 결과]로 넘기고 지어내지 말라고 함", async () => {
    const llmCall = strategy("close > 0");
    const first = await (await ask({ history: history("삼성전자 3일 보유 전략 검증"), mode: "strategy" })).json();
    expect(first.text).toContain("아직 팔지 못하고");
    llmCall.mockClear().mockResolvedValue({
      text: "", calls: [{ name: "set_strategy", args: { reply: "아직 들고 있는 거래 때문이에요.", change: false } }],
    });
    const follow = await (await ask({ mode: "strategy", history: [
      { role: "user", text: "삼성전자 3일 보유 전략 검증" },
      { role: "assistant", text: first.text, lastQuery: first.lastQuery },
      { role: "user", text: "왜 다 이겼는데 이 수익률이야?" },
    ] })).json();
    const [system, prompt] = llmCall.mock.calls[0];
    expect(prompt).toContain("[지난 결과] " + first.text.slice(0, 40));
    expect(prompt).toContain("아직 팔지 못하고 들고 있는 거래");
    expect(system).toContain("지어내지 말고");
    expect(follow.text).toBe("아직 들고 있는 거래 때문이에요.");
    expect(follow.strategy).toBeUndefined(); // 다시 검증하지 않음
  });
  it("직전 결과 없이 결과의 이유를 물으면 AI에 묻지 않고 설명할 수 없다고 답함", async () => {
    const llmCall = strategy("close > 0");
    const r = await (await ask({ mode: "strategy", history: history("근데 왜 9승인데, 전략대로 -22.86%야?") })).json();
    expect(llmCall).not.toHaveBeenCalled();
    expect(r.text).toContain("이유를 설명할 수 없어요");
  });
  it("거래 없음과 수급 자료 부족을 구분", async () => {
    const model = strategy("close < 0");
    const r = await (await ask({ mode: "strategy" })).json();
    expect(r.strategy).toMatchObject({ trades: 0, winRate: null, medianReturnPct: null, compare: null, open: { count: 0 } });
    expect(r.text).not.toContain("그냥 들고 있었을 때와 비교");
    model.mockRestore();
    strategy("foreign > 0");
    const missing = await (await ask({ mode: "strategy" })).json();
    expect(missing.strategy).toBeUndefined();
    expect(missing.text).toContain("자료가 부족");
  });
  it("대상이 없을 때 되묻고 다음 종목명으로 동일한 규칙을 검증", async () => {
    vi.spyOn(llm, "generateCalls")
      .mockResolvedValueOnce({ text: "", calls: [{ name: "set_strategy", args: { reply: "규칙 완성", change: true, buy: "close > 0", maxHoldDays: 5 } }] })
      .mockResolvedValueOnce({ text: "", calls: [{ name: "set_strategy", args: { reply: "대상 변경", change: false, stock: stock.name } }] });
    const first = history("매일 5일 보유하는 전략 검증");
    const reply = await (await ask({ history: first })).json();
    expect(reply.text).toContain("어떤 종목");
    const result = await (await ask({ history: [...first, { role: "assistant", text: reply.text, lastQuery: reply.lastQuery }, ...history("삼성전자")] })).json();
    expect(result.routing.resolved).toBe("strategy");
    expect(result.strategy.rule.maxHoldDays).toBe(5);
    expect(result.strategy.target.codes).toEqual([stock.code]);
  });
  it("대상을 '코스피'라고만 답해도 시장 전체로 (AI가 종목 칸에 '코스피'를 넣어도)", async () => {
    vi.spyOn(llm, "generateCalls")
      .mockResolvedValueOnce({ text: "", calls: [{ name: "set_strategy", args: { reply: "규칙 완성", change: true, buy: "close > 0", maxHoldDays: 5 } }] })
      .mockResolvedValueOnce({ text: "", calls: [{ name: "set_strategy", args: { reply: "대상 변경", change: false, stock: "코스피" } }] });
    const first = history("매일 5일 보유하는 전략 검증");
    const reply = await (await ask({ history: first })).json();
    expect(reply.text).toContain("어떤 종목");
    const result = await (await ask({ history: [...first, { role: "assistant", text: reply.text, lastQuery: reply.lastQuery }, ...history("코스피")] })).json();
    expect(result.routing.resolved).toBe("strategy");
    expect(result.text).not.toContain("확인하지 못했어요");
    expect(result.strategy.target).toEqual({ universe: "KOSPI" });
    expect(result.strategy.rule.maxHoldDays).toBe(5);
  });
  it("직전 전략 뒤 '코스닥으로'·'코스피 전체로 해줘'도 전략 검증으로", () => {
    const prev = 'strategy_test {"target":{"universe":"codes","codes":["005930"]},"rule":{}}';
    for (const q of ["코스닥으로", "코스피", "코스피 전체로 해줘"]) expect(resolveMode("auto", q, prev).resolved).toBe("strategy");
    expect(resolveMode("auto", "코스닥으로", undefined).resolved).toBe("quick"); // 앞이 전략이 아니면 그대로
  });
  it("매매 조건을 해석하는 AI 생각도 '생각 과정'에 (다른 모드처럼)", async () => {
    vi.spyOn(llm, "generateCalls").mockImplementation(async (_s, _p, _t, _sig, _meta, quick) => {
      quick?.onThought?.("**조건 정리**\n종가가 0보다 크면 매수하고 3일 보유하는 규칙으로 정리해요.");
      return { text: "", calls: [{ name: "set_strategy", args: { reply: "확인", stock: stock.name, buy: "close > 0", change: true, maxHoldDays: 3 } }] };
    });
    const steps: unknown[] = [];
    const res = await POST(req({ history: history("삼성전자 3일 보유 전략 검증"), mode: "strategy", stream: true }));
    for (const line of (await res.text()).trim().split("\n")) {
      const e = JSON.parse(line);
      if (e.type === "step") steps.push(e.step);
    }
    const thought = steps.find((x) => (x as { type: string }).type === "thought") as { text: string } | undefined;
    expect(thought?.text).toContain("3일 보유");
    expect(steps.findIndex((x) => (x as { type: string }).type === "thought")).toBeLessThan(steps.findIndex((x) => (x as { title?: string }).title === "매매 조건 해석"));
  });
  it("시가 없는 일봉을 종가로 대신 체결하지 않음", async () => {
    strategy("close > 0");
    vi.mocked(tools.loadCtx).mockResolvedValue({ ...ctx, longDays: async () => bars.map(d => ({
      ...d, rows: [{ ...d.rows[0], open: undefined }],
    })) });
    const result = await (await ask({ mode: "strategy" })).json();
    expect(result.strategy).toBeUndefined();
    expect(result.text).toContain("자료가 부족");
  });
  it("사진은 검증 모드에서 외부 전송하지 않음", async () => {
    const spy = strategy("close > 0");
    const r = await (await ask({ mode: "strategy", image: { mime: "image/jpeg", data: "A".repeat(120) } })).json();
    expect(spy).not.toHaveBeenCalled();
    expect(r.error.code).toBe("STRATEGY_TEXT_ONLY");
    expect(qlog.writeQLog).not.toHaveBeenCalled();
  });
});

describe("분석 기준 설정", () => {
  it("관리자 전용, 저장소 없는 환경은 읽기 전용", async () => {
    const authz = vi.spyOn(admin, "isAdmin").mockResolvedValue(false);
    expect((await settingsGet(req())).status).toBe(401);
    expect((await settingsPut(req())).status).toBe(401);
    authz.mockResolvedValue(true);
    expect(await (await settingsGet(req())).json()).toMatchObject({ editable: false, settings: INITIAL });
    expect((await settingsPut(req(INITIAL))).status).toBe(503);
    expect(validParameters({ ...DEFAULTS, minTrades: 0 })).toBe(false);
    expect(validParameters({ ...DEFAULTS, minTrades: 0.5 })).toBe(false);
    expect(validParameters({ ...DEFAULTS, extra: true })).toBe(false);
  });
  it("저장과 충돌을 구분하고 다음 질문에 수정한 기준을 반영", async () => {
    vi.spyOn(admin, "isAdmin").mockResolvedValue(true);
    vi.mocked(store.storeEnabled).mockReturnValue(true);
    vi.spyOn(store, "hitCounter").mockResolvedValue(1);
    let db: string | null = null;
    vi.spyOn(store, "getText").mockImplementation(async () => db);
    vi.spyOn(store, "replaceTextIfUnchanged").mockImplementation(async (_, before, next) => {
      if (db !== before) return false;
      db = next;
      return true;
    });
    const changes = { version: 0, values: { ...DEFAULTS, flowDays: 2 } };
    expect((await settingsPut(req({ ...changes, values: {} }))).status).toBe(400);
    const next = await (await settingsPut(req(changes))).json();
    expect(next.settings.version).toBe(1);
    expect((await settingsPut(req(changes))).status).toBe(409);
    fakeModel("get_stock", { query: stock.code });
    const result = await (await ask()).json();
    expect(result.settingsVersion).toBe(1);
    expect(result.analysis.items[0].flow.foreignEok).toBe(2);
  });
});

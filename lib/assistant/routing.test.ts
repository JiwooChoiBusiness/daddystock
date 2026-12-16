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
    expect(agents.map(e => e.name)).toEqual(["analysis", "market", "trend", "flow", "risk"]);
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
    expect(result.lastQuery).toContain("strategy_test ");
    expect(vi.mocked(qlog.writeQLog).mock.calls[0][0].trace?.entries.map(e => e.name)).toContain("statistics");
  });
  it("거래 없음과 수급 자료 부족을 구분", async () => {
    const model = strategy("close < 0");
    const r = await (await ask({ mode: "strategy" })).json();
    expect(r.strategy).toMatchObject({ trades: 0, winRate: null, medianReturnPct: null });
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

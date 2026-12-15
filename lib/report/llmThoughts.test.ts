// 실험실·리포트 AI 호출: 생각 강도(low)를 거절한 모델도 생각 요약은 받음 (2026-12-15 전략 검증 'AI 생각 과정'이 3.6 Flash에서 안 나오던 것)
import { afterEach, describe, expect, it, vi } from "vitest";
import { generateCalls } from "./llm";

const sse = (parts: unknown[]) => new Response(`data: ${JSON.stringify({ candidates: [{ content: { parts } }] })}\n\n`, { status: 200 });
const reject = () => new Response(JSON.stringify({ error: { message: "Thinking level is not supported for this model." } }), { status: 400 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("생각 설정 거절", () => {
  it("강도를 거절하면 같은 키로 바로 다시, 강도만 빼고 생각 요약은 받아서 단락으로", async () => {
    vi.stubEnv("REPORT_GEMINI_API_KEY", "only-key");
    vi.stubEnv("GEMINI_MODELS", "model-a");
    const bodies: { generationConfig?: { thinkingConfig?: Record<string, unknown> } }[] = [];
    const replies = [reject(), sse([{ thought: true, text: "**조건 정리**\n종가 매수" }, { thought: true, text: "**보유 기간**\n5일" }, { functionCall: { name: "set_strategy", args: { reply: "ok" } } }])];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return replies.shift()!;
    }));
    const thoughts: string[] = [];
    const r = await generateCalls("sys", "prompt", [{ name: "set_strategy" }], undefined, undefined, { onThought: (t) => thoughts.push(t) });
    expect(r.calls[0].name).toBe("set_strategy");
    expect(bodies[0].generationConfig?.thinkingConfig).toEqual({ thinkingLevel: "low", includeThoughts: true });
    expect(bodies[1].generationConfig?.thinkingConfig).toEqual({ includeThoughts: true }); // 같은 모델·키, 강도만 뺌
    expect(thoughts).toEqual(["**조건 정리**\n종가 매수", "**보유 기간**\n5일"]);
  });

  it("생각 요약을 안 달라는 호출은 예전처럼 (강도 거절 → 생각 설정 없이)", async () => {
    vi.stubEnv("REPORT_GEMINI_API_KEY", "only-key");
    vi.stubEnv("GEMINI_MODELS", "model-b");
    const bodies: { generationConfig?: { thinkingConfig?: unknown } }[] = [];
    const replies = [reject(), sse([{ thought: true, text: "생각" }, { text: "답" }])];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body));
      return replies.shift()!;
    }));
    const r = await generateCalls("sys", "prompt", []);
    expect(r.text).toBe("답"); // 생각 글은 답에 안 섞임
    expect(bodies[0].generationConfig?.thinkingConfig).toEqual({ thinkingLevel: "low" });
    expect(bodies[1].generationConfig?.thinkingConfig).toBeUndefined();
  });
});

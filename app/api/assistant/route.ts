import { NextRequest, NextResponse } from "next/server";
import { ask, assistantConfigured, currentModelChain, listAvailableModels, RateLimited, type ChatTurn } from "@/lib/assistant/gemini";
import { hitCounter, storeEnabled } from "@/lib/server/objectStore";

// 데이터 비서 (Gemini 함수 호출). body: { history: ChatTurn[], stream?: boolean } — 마지막이 이번 질문.
// stream: true면 줄 단위 JSON(NDJSON)으로 실시간 전송: {type:"step"}(생각 과정) · {type:"delta",text}(답 글자) · {type:"reset"}(쓰던 답 지움) … {type:"done",reply} | {type:"error"}
// 무료 키 보호: 접속(IP)당 시간당 30회, 전체 하루 300회.
// 관리자 시험: Authorization: Bearer CRON_SECRET + x-test-model 헤더면 그 모델만 써서 답한다 (모델 비교용, 오류 내용도 반환).
export const maxDuration = 60;

const PER_IP_HOUR = 30;
const PER_DAY = 300;

function sanitize(raw: unknown): ChatTurn[] | null {
  if (!Array.isArray(raw)) return null;
  const turns = raw
    .filter((t): t is Record<string, unknown> => !!t && typeof t === "object")
    .map((t) => ({
      role: t.role === "assistant" ? ("assistant" as const) : ("user" as const),
      text: typeof t.text === "string" ? t.text.slice(0, 600) : "",
      lastQuery: typeof t.lastQuery === "string" ? t.lastQuery.slice(0, 300) : undefined,
    }))
    .filter((t) => t.text);
  return turns.length && turns[turns.length - 1].role === "user" ? turns.slice(-8) : null;
}

export async function POST(req: NextRequest) {
  if (!assistantConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED" } }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { history?: unknown; stream?: unknown };
  const history = sanitize(body.history);
  if (!history) return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });

  if (storeEnabled()) {
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const hour = new Date().toISOString().slice(0, 13);
    const [perIp, perDay] = await Promise.all([hitCounter(`rl:assist:${ip}:${hour}`, 3600), hitCounter(`rl:assist:day:${hour.slice(0, 10)}`, 86400)]);
    if (perIp > PER_IP_HOUR || perDay > PER_DAY) {
      return NextResponse.json({ error: { code: "TOO_MANY", message: "질문이 많아서 잠시 쉬어요. 조금 뒤에 다시 물어봐 주세요." } }, { status: 429 });
    }
  }

  const admin = !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  const testModel = admin ? req.headers.get("x-test-model")?.trim() || undefined : undefined;

  const failure = (e: unknown) => {
    if (e instanceof RateLimited) return { status: 503, code: "AI_BUSY", message: "AI가 지금 바빠요. 잠시 후 다시 물어봐 주세요." };
    console.error("[assistant]", e);
    return { status: 502, code: "AI_ERROR", message: testModel ? String(e) : "답을 가져오지 못했어요. 잠시 후 다시 시도해 주세요." };
  };

  if (body.stream === true) {
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"));
        try {
          const reply = await ask(history, {
            model: testModel,
            onStep: (step) => send({ type: "step", step }),
            onDelta: (text) => send({ type: "delta", text }),
            onReset: () => send({ type: "reset" }),
          });
          send({ type: "done", reply });
        } catch (e) {
          const f = failure(e);
          send({ type: "error", code: f.code, message: f.message });
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
  }

  try {
    const reply = await ask(history, { model: testModel });
    return NextResponse.json(reply);
  } catch (e) {
    const f = failure(e);
    return NextResponse.json({ error: { code: f.code, message: f.message } }, { status: f.status });
  }
}

/** 화면이 버튼을 보여줄지 판단 (키 설정 여부만). 관리자(Bearer CRON_SECRET) + ?models=1 이면 모델 목록·현재 순서 */
export async function GET(req: NextRequest) {
  const admin = !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  if (admin && req.nextUrl.searchParams.get("models") === "1" && assistantConfigured()) {
    try {
      const [available, chain] = await Promise.all([listAvailableModels(), currentModelChain()]);
      return NextResponse.json({ chain, available });
    } catch (e) {
      return NextResponse.json({ error: String(e) }, { status: 502 });
    }
  }
  return NextResponse.json({ configured: assistantConfigured() });
}

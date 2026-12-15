import { NextRequest, NextResponse } from "next/server";
import { ask, assistantConfigured, currentModelChain, listAvailableModels, RateLimited, type ChatTurn } from "@/lib/assistant/gemini";
import { hitCounter, storeEnabled } from "@/lib/server/objectStore";
import { currentAccount } from "@/lib/auth/current";
import { kstDay, newLogId, savePhotoThumb, uaSummary, writeQLog, type PhotoLog, type QLogEntry } from "@/lib/assistant/qlog";
import type { AskContext, AssistantReply, Step } from "@/lib/assistant/gemini";
import type { CandleImage } from "@/lib/assistant/candleReader";

// 데이터 비서 (Gemini 함수 호출). body: { history: ChatTurn[], stream?: boolean, image?: {mime, data(base64)} } — 마지막이 이번 질문.
// image: 이번 질문에 붙인 차트 캡처 한 장 (2026-12-14 차트 모양 찾기) — 사진은 저장하지 않음, 기록엔 '[사진]'과 읽은 결과만
// stream: true면 생각 과정을 줄 단위 JSON(NDJSON)으로 실시간 전송: {type:"step",step} … {type:"done",reply} | {type:"error",code,message}
// 무료 키 보호: 접속(IP)당 시간당 30회, 전체 하루 300회.
// 관리자 시험: Authorization: Bearer CRON_SECRET + x-test-model 헤더면 그 모델만 써서 답한다 (모델 비교용, 오류 내용도 반환).
export const maxDuration = 60;

const PER_IP_HOUR = 30;
const PER_DAY = 300;
// 계정별 하루 질문 수 (한국 날짜 기준) — Gemini 무료 한도를 한 사람이 다 쓰지 않게
const ACCOUNT_DAY: Record<string, number> = { admin: 200, user: 100 };

const PAGES = new Set(["home", "movers", "stock", "search", "settings", "other"]);
/** 어느 화면에서 물었는지 (종목 화면이면 그 종목) */
function sanitizeContext(raw: unknown): AskContext | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { page?: unknown; stock?: { code?: unknown; name?: unknown } };
  const page = typeof r.page === "string" && PAGES.has(r.page) ? r.page : undefined;
  const code = typeof r.stock?.code === "string" && /^[0-9A-Z]{6}$/.test(r.stock.code) ? r.stock.code : undefined;
  const name = typeof r.stock?.name === "string" ? r.stock.name.slice(0, 30) : undefined;
  return page ? { page, ...(code ? { stock: { code, name } } : {}) } : undefined;
}

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
/** 차트 사진: 화면에서 줄여 보낸 JPEG (base64 3MB 이하) */
function sanitizeImage(raw: unknown): CandleImage | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as { mime?: unknown; data?: unknown };
  if (typeof r.mime !== "string" || !IMAGE_TYPES.has(r.mime) || typeof r.data !== "string") return undefined;
  if (r.data.length < 100 || r.data.length > 3_000_000 || !/^[A-Za-z0-9+/=]+$/.test(r.data.slice(0, 200))) return undefined;
  return { mime: r.mime, data: r.data };
}

/** 관리자 기록용 사진 정보 (폰이 만듦): 차트 부분만 작게 줄인 JPEG + 폰 판독 결과. 사진은 80KB(base64) 넘으면 버림 */
function sanitizePhotoLog(raw: unknown): { thumb?: string; count?: number; total?: number; confidence?: PhotoLog["confidence"]; reason?: string; pattern?: string; edited?: boolean } | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 500 ? Math.round(v) : undefined);
  const thumb = typeof r.thumb === "string" && r.thumb.length >= 100 && r.thumb.length <= 80_000 && /^[A-Za-z0-9+/=]+$/.test(r.thumb) ? r.thumb : undefined;
  const confidence = r.confidence === "high" || r.confidence === "review" || r.confidence === "low" ? r.confidence : undefined;
  return {
    ...(thumb ? { thumb } : {}),
    count: num(r.count),
    total: num(r.total),
    ...(confidence ? { confidence } : {}),
    ...(typeof r.reason === "string" && r.reason ? { reason: r.reason.slice(0, 80) } : {}),
    ...(typeof r.pattern === "string" && r.pattern.length <= 800 ? { pattern: r.pattern } : {}),
    ...(r.edited === true ? { edited: true } : {}),
  };
}

function sanitize(raw: unknown): ChatTurn[] | null {
  if (!Array.isArray(raw)) return null;
  const turns = raw
    .filter((t): t is Record<string, unknown> => !!t && typeof t === "object")
    .map((t) => ({
      role: t.role === "assistant" ? ("assistant" as const) : ("user" as const),
      text: typeof t.text === "string" ? t.text.slice(0, 600) : "",
      lastQuery: typeof t.lastQuery === "string" ? t.lastQuery.slice(0, 800) : undefined, // 차트 모양(봉 20개) 문자열이 들어가게 300 → 800
    }))
    .filter((t) => t.text);
  return turns.length && turns[turns.length - 1].role === "user" ? turns.slice(-8) : null;
}

export async function POST(req: NextRequest) {
  if (!assistantConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED" } }, { status: 503 });
  const body = (await req.json().catch(() => ({}))) as { history?: unknown; stream?: unknown; device?: unknown; context?: unknown; image?: unknown; phonePattern?: unknown; photoLog?: unknown };
  const context = sanitizeContext(body.context);
  const image = sanitizeImage(body.image);
  // 폰에서 픽셀로 읽은 봉 (사진은 안 옴): { pattern: "음:…", total }
  const pr = body.phonePattern as { pattern?: unknown; total?: unknown; edited?: unknown } | undefined;
  const phone = pr && typeof pr.pattern === "string" && pr.pattern.length <= 800 ? { pattern: pr.pattern, total: Number(pr.total) || 0, ...(pr.edited === true ? { edited: true } : {}) } : undefined;
  const photoLog = image || phone ? sanitizePhotoLog(body.photoLog) : undefined;
  const history = sanitize(body.history);
  if (!history) return NextResponse.json({ error: { code: "BAD_REQUEST" } }, { status: 400 });

  const isAdmin = !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  if (storeEnabled() && !isAdmin) {
    // 관리자(시험 채점 등)는 IP·전체 제한에서 뺀다
    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const hour = new Date().toISOString().slice(0, 13);
    const [perIp, perDay] = await Promise.all([hitCounter(`rl:assist:${ip}:${hour}`, 3600), hitCounter(`rl:assist:day:${hour.slice(0, 10)}`, 86400)]);
    if (perIp > PER_IP_HOUR || perDay > PER_DAY) {
      return NextResponse.json({ error: { code: "TOO_MANY", message: "질문이 많아서 잠시 쉬어요. 조금 뒤에 다시 물어봐 주세요." } }, { status: 429 });
    }
  }

  const admin = !!process.env.CRON_SECRET && req.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`;
  const testModel = admin ? req.headers.get("x-test-model")?.trim() || undefined : undefined;

  // 질문 기록 (품질 분석용, 90일 보관) — 누가: 로그인 계정 이름 또는 기기 번호
  const startedAt = Date.now();
  const logId = newLogId();
  const account = await currentAccount(req).catch(() => null);
  if (account && !admin && storeEnabled()) {
    const cap = ACCOUNT_DAY[account.role] ?? ACCOUNT_DAY.user;
    const used = await hitCounter(`rl:assist:acct:${account.id}:${kstDay()}`, 2 * 86400);
    if (used > cap) {
      return NextResponse.json({ error: { code: "DAILY_LIMIT", message: `오늘 질문 ${cap}개를 다 쓰셨어요. 내일 다시 물어봐 주세요.` } }, { status: 429 });
    }
  }
  const device = typeof body.device === "string" && /^[A-Za-z0-9_-]{8,40}$/.test(body.device) ? body.device : undefined;
  const record = (reply: AssistantReply | null, steps: Step[], error?: string) => {
    const entry: QLogEntry = {
      id: logId,
      at: startedAt,
      who: { account: account?.name, device, ua: uaSummary(req.headers.get("user-agent")), page: context?.page, stock: context?.stock?.code },
      q: `${image ? "[사진] " : phone ? "[사진·폰에서 읽음] " : ""}${history[history.length - 1].text}`,
      turns: history.length - 1,
      model: reply?.model,
      ms: Date.now() - startedAt,
      calls: reply?.calls ?? [],
      notes: steps.flatMap((s) => (s.type === "model" && s.note ? [s.note] : [])),
      thoughts: steps.flatMap((s) => (s.type === "thought" ? [s.text] : [])).join("\n---\n").slice(0, 1500) || undefined,
      answer: reply?.text.slice(0, 3000), // 관리자 화면에서 답 전체를 보려고 (2026-12-13, 전엔 1,200자)
      cards: reply?.cards?.items.length,
      basDd: reply?.basDd,
      error,
      ...(image || phone
        ? {
            photo: {
              via: phone ? "phone" : "ai",
              count: photoLog?.count,
              total: phone ? phone.total || photoLog?.total : photoLog?.total,
              confidence: photoLog?.confidence,
              reason: photoLog?.reason,
              // 폰이 읽은 모양, AI로 읽었으면 AI가 읽어 찾은 모양
              pattern: phone?.pattern ?? (reply?.calls?.find((c) => c.name === "match_candles")?.args as { pattern?: string } | undefined)?.pattern ?? photoLog?.pattern,
              img: !!photoLog?.thumb,
              ...(phone?.edited ? { edited: true } : {}),
            } satisfies PhotoLog,
          }
        : {}),
    };
    // 관리자 시험(모델 지정·채점용 x-eval)은 질문 기록에 남기지 않음
    if (testModel || (admin && req.headers.get("x-eval") === "1")) return Promise.resolve();
    return Promise.all([writeQLog(entry), photoLog?.thumb ? savePhotoThumb(logId, startedAt, photoLog.thumb) : null]).then(() => undefined);
  };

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
          const steps: Step[] = [];
          try {
            const reply = await ask(history, {
              model: testModel,
              context,
              image,
              phone,
              onStep: (step) => {
                if (step.type !== "result") steps.push(step); // 먼저 보여 줄 결과는 기록에 안 넣음
                send({ type: "step", step });
              },
            });
            await record(reply, steps);
            const { calls: _calls, ...shown } = reply; // 부른 도구 목록은 화면에 안 보냄
            void _calls;
            send({ type: "done", reply: { ...shown, logId, logDay: kstDay(startedAt) } });
          } catch (e) {
            const f = failure(e);
            await record(null, steps, `${f.code}: ${String(e).slice(0, 200)}`);
            send({ type: "error", code: f.code, message: f.message });
          }
        } finally {
          controller.close();
        }
      },
    });
    return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
  }

  try {
    const reply = await ask(history, { model: testModel, context, image, phone });
    await record(reply, reply.steps);
    return NextResponse.json({ ...reply, logId, logDay: kstDay(startedAt) });
  } catch (e) {
    const f = failure(e);
    await record(null, [], `${f.code}: ${String(e).slice(0, 200)}`);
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

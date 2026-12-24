import { NextRequest, NextResponse } from "next/server";
import { guestUseLimit } from "@/lib/auth/guestLimit";
import { hitCounter, storeEnabled } from "@/lib/server/objectStore";
import { notFound, NO_STORE, reportUser } from "@/lib/report/access";
import { AgentError, runTurn } from "@/lib/report/agent";
import { Cancelled, ModelBusy, reportConfigured } from "@/lib/report/llm";
import { versionLabel } from "@/lib/report/html";
import { loadReport, pushVersion, sameSnap, saveReport, snapOf } from "@/lib/report/store";
import type { TurnEvent } from "@/lib/report/types";
import { newRLogId, stepsOf, writeRLog, type RLogEntry } from "@/lib/report/rlog";
import { uaSummary } from "@/lib/assistant/qlog";
import type { CallMeta } from "@/lib/report/llm";

// 대화 한 번 (계획 → 데이터 → HTML 작성 → 검사). 진행 상황을 NDJSON 으로 흘리고, 끝나면 저장한 문서를 보냄.
// 화면이 끊으면(멈춤) 아무것도 저장하지 않음. 하루 한도: 계정마다 80번.
export const maxDuration = 300;
const DAILY_TURNS = 80;

export async function POST(req: NextRequest, ctx: RouteContext<"/api/report/[id]/turn">) {
  const a = await reportUser(req);
  if (a instanceof NextResponse) return a;
  if (!reportConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED", message: "리포트용 AI 키가 아직 없어요" } }, { status: 503, headers: NO_STORE });
  const doc = await loadReport(a.id, (await ctx.params).id);
  if (!doc) return notFound();
  const body = (await req.json().catch(() => ({}))) as { message?: unknown; auto?: unknown };
  const message = typeof body.message === "string" ? body.message.trim().slice(0, 2000) : "";
  const auto = body.auto === true;
  if (!message && !auto) return NextResponse.json({ error: { code: "EMPTY", message: "요청을 입력해 주세요" } }, { status: 400, headers: NO_STORE });
  const over = await guestUseLimit(a.id, "report");
  if (over) return NextResponse.json({ error: { code: "GUEST_LIMIT", message: over } }, { status: 429, headers: NO_STORE });
  if (storeEnabled()) {
    const day = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    if ((await hitCounter(`rl:report:${a.id}:${day}`, 26 * 3600)) > DAILY_TURNS) {
      return NextResponse.json({ error: { code: "TOO_MANY", message: `오늘 리포트 요청 ${DAILY_TURNS}번을 다 썼어요. 내일 다시 해 주세요` } }, { status: 429, headers: NO_STORE });
    }
  }

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (e: TurnEvent) => {
        if (closed) return;
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
        } catch {
          closed = true;
        }
      };
      const before = snapOf(doc.state);
      const firstPage = !doc.state.html;
      const t0 = Date.now();
      const meta: CallMeta = { models: [] };
      // 리포트 기록 (90일) — 성공·실패·멈춤 모두
      const log = (extra: Partial<RLogEntry>) =>
        writeRLog({
          id: newRLogId(),
          at: t0,
          who: { account: a.id, name: a.name, ua: uaSummary(req.headers.get("user-agent")) },
          report: { id: doc.id, title: doc.state.title },
          q: message,
          auto,
          ms: Date.now() - t0,
          models: meta.models,
          steps: [],
          result: "error",
          ...extra,
        });
      try {
        const out = await runTurn(doc.state, doc.messages, message, send, { auto, signal: req.signal, meta });
        if (req.signal.aborted) throw new Cancelled("취소");
        const now = Date.now();
        if (message) doc.messages.push({ role: "user", text: message, at: now });
        doc.state = out.state;
        let ver: number | undefined;
        if (!sameSnap(before, snapOf(out.state))) ver = await pushVersion(doc, firstPage && out.state.html ? "대시보드 생성" : versionLabel(out.trace));
        doc.messages.push({ role: "agent", text: out.reply, at: Date.now(), trace: out.trace, ...(ver ? { ver } : {}) }); // 버전 칩은 이번에 새 버전이 생긴 답에만
        await saveReport(doc);
        send({ type: "done", doc, reply: out.reply });
        const v = ver ? doc.versions.find((x) => x.n === ver) : undefined;
        await log({ steps: stepsOf(out.trace), result: v ? "version" : "reply", ver: v ? { n: v.n, label: v.label } : undefined, reply: out.reply.slice(0, 300) });
      } catch (e) {
        if (e instanceof Cancelled) await log({ result: "cancelled" });
        else {
          console.error("[report] turn", e);
          const msg = e instanceof AgentError || e instanceof ModelBusy ? e.message : "처리하지 못했어요. 잠시 후 다시 해 주세요.";
          send({ type: "error", message: msg });
          await log({ result: "error", error: `${msg}${e instanceof AgentError || e instanceof ModelBusy ? "" : ` (${String((e as Error).message ?? e).slice(0, 200)})`}` });
        }
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          /* 이미 닫힘 */
        }
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } });
}

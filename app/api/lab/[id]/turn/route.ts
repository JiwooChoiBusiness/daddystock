import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportViewer } from "@/lib/report/access";
import { guestUseLimit } from "@/lib/auth/guestLimit";
import { hitCounter, storeEnabled } from "@/lib/server/objectStore";
import { getStrategy, saveStrategy } from "@/lib/lab/store";
import { ruleText, strategyTurn } from "@/lib/lab/ai";
import { llogWho, writeLLog } from "@/lib/lab/llog";
import { latestRows, searchRows } from "@/lib/lab/data";
import { ModelBusy, reportConfigured, type CallMeta } from "@/lib/report/llm";

// 실험실 대화 한 번: {text} → AI가 전략(식)을 만들거나 고치거나 되물음. 고치면 새 버전. 하루 계정마다 80번. 실험실 기록에 남김
export const maxDuration = 120;
const DAILY = 80;

export async function POST(req: NextRequest, ctx: RouteContext<"/api/lab/[id]/turn">) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  if (!reportConfigured()) return NextResponse.json({ error: { code: "NOT_CONFIGURED", message: "AI 키가 아직 없어요" } }, { status: 503, headers: NO_STORE });
  const s = await getStrategy(a.id, (await ctx.params).id);
  if (!s) return notFound();
  const b = (await req.json().catch(() => ({}))) as { text?: unknown; n?: unknown };
  const text = typeof b.text === "string" ? b.text.trim().slice(0, 400) : "";
  if (!text) return NextResponse.json({ error: { code: "EMPTY", message: "하고 싶은 말을 적어 주세요" } }, { status: 400, headers: NO_STORE });
  const over = await guestUseLimit(a.id, "lab");
  if (over) return NextResponse.json({ error: { code: "GUEST_LIMIT", message: over } }, { status: 429, headers: NO_STORE });
  if (storeEnabled()) {
    const day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
    if ((await hitCounter(`rl:lab:${a.id}:${day}`, 26 * 3600)) > DAILY) {
      return NextResponse.json({ error: { code: "TOO_MANY", message: `오늘 실험실 대화 ${DAILY}번을 다 썼어요. 내일 다시 해 주세요` } }, { status: 429, headers: NO_STORE });
    }
  }
  const last = s.tried.length
    ? s.tried
        .slice(0, 3)
        .map((t, i) => {
          const d = Math.round((t.s.totalRet - t.s.holdRet) * 10) / 10;
          return `${i === 0 ? "(가장 최근) " : ""}${t.name} ${t.years}년, 전략 v${t.n}: 거래 ${t.s.trades}번, 이긴 비율 ${t.s.winRate}%, 전략대로 ${t.s.totalRet}%, 그냥 들고 있었으면 ${t.s.holdRet}% → 전략이 보유보다 ${d >= 0 ? `${d}%p 나음` : `${-d}%p 못함`}`;
        })
        .join("\n")
    : null;
  const t0 = Date.now();
  const meta: CallMeta = { models: [] };
  const log = (x: { error?: string; changed?: boolean; n?: number; rule?: string; reply?: string }) =>
    writeLLog({ at: t0, who: llogWho(a, req), kind: "turn", strategy: { id: s.id, title: s.title }, stock: { code: s.code, name: s.name }, ms: Date.now() - t0, q: text, models: meta.models, ...x });
  try {
    const base = typeof b.n === "number" ? (s.versions[b.n - 1]?.rule ?? null) : null;
    const out = await strategyTurn(s, text, last, req.signal, base, meta);
    const now = Date.now();
    s.chat.push({ role: "user", text, at: now });
    let n: number | undefined;
    if (out.rule) {
      n = s.versions.length + 1;
      s.versions.push({ n, rule: out.rule, at: now });
      if (out.title && (s.title === "새 전략" || s.versions.length === 1)) s.title = out.title;
    }
    let stockChanged = false;
    if (out.stock) {
      const hit = searchRows(await latestRows(), out.stock, 1)[0];
      if (hit && hit.code !== s.code) {
        Object.assign(s, hit);
        stockChanged = true;
      }
    }
    s.chat.push({ role: "ai", text: out.reply, n, options: out.options, at: now });
    await saveStrategy(a.id, s);
    console.info(`[lab] turn ${a.id} ${s.id} changed=${!!out.rule} stock=${stockChanged}`);
    await log(out.rule ? { changed: true, n, rule: ruleText(out.rule) } : { changed: false, reply: out.reply.slice(0, 200) });
    return NextResponse.json({ strategy: s, changed: !!out.rule, stockChanged }, { headers: NO_STORE });
  } catch (e) {
    if (req.signal.aborted) {
      await log({ error: "멈춤 (화면을 나감)" });
      return new NextResponse(null, { status: 499 });
    }
    console.error("[lab] turn failed", e);
    const busy = e instanceof ModelBusy;
    await log({ error: busy ? "AI 모델이 모두 바쁨" : String((e as Error)?.message ?? e).slice(0, 160) });
    return NextResponse.json({ error: { code: busy ? "BUSY" : "FAILED", message: busy ? "AI가 잠시 바빠요. 조금 뒤 다시 해 주세요" : "답을 만들지 못했어요. 다시 해 주세요" } }, { status: 503, headers: NO_STORE });
  }
}

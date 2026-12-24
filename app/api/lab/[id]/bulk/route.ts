import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportViewer } from "@/lib/report/access";
import { guestUseLimit } from "@/lib/auth/guestLimit";
import { deleteRuns, getRun, getStrategy, newId, saveRun, saveStrategy, type BulkRun } from "@/lib/lab/store";
import type { LLogEntry } from "@/lib/lab/llogText";
import { loadUniverseBars, UNIVERSE_LABEL, type Universe } from "@/lib/lab/data";
import { parse, varsOf } from "@/lib/lab/formula";
import { runBulk } from "@/lib/lab/bulk";
import { llogWho, writeLLog } from "@/lib/lab/llog";

// 여러 종목 실험 (화면 없는 시뮬레이션): POST {n?, universe, codes?, label?} → 종목별 결과 저장 / GET ?run=ID 저장된 결과. 실행은 실험실 기록에 남김
export const maxDuration = 120;
const KEEP_RUNS = 10;
const UNIVERSES = Object.keys(UNIVERSE_LABEL) as Universe[];

export async function GET(req: NextRequest, ctx: RouteContext<"/api/lab/[id]/bulk">) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const s = await getStrategy(a.id, (await ctx.params).id);
  if (!s) return notFound();
  const id = req.nextUrl.searchParams.get("run") ?? "";
  if (!s.runs.some((r) => r.id === id)) return notFound();
  const run = await getRun(a.id, id);
  return run ? NextResponse.json({ run }, { headers: NO_STORE }) : notFound();
}

export async function POST(req: NextRequest, ctx: RouteContext<"/api/lab/[id]/bulk">) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const s = await getStrategy(a.id, (await ctx.params).id);
  if (!s) return notFound();
  const b = (await req.json().catch(() => ({}))) as { n?: unknown; universe?: unknown; codes?: unknown; label?: unknown };
  const ver = typeof b.n === "number" ? s.versions[b.n - 1] : s.versions.at(-1);
  if (!ver) return NextResponse.json({ error: { code: "NO_RULE", message: "아직 전략이 없어요" } }, { status: 400, headers: NO_STORE });
  const universe = UNIVERSES.includes(b.universe as Universe) ? (b.universe as Universe) : "top100";
  const codes = Array.isArray(b.codes) ? b.codes.filter((c): c is string => typeof c === "string" && /^[0-9A-Z]{6}$/.test(c)).slice(0, 100) : undefined;
  if (universe === "codes" && !codes?.length) return NextResponse.json({ error: { code: "NO_CODES", message: "종목을 골라 주세요" } }, { status: 400, headers: NO_STORE });

  const over = await guestUseLimit(a.id, "bulk");
  if (over) return NextResponse.json({ error: { code: "GUEST_LIMIT", message: over } }, { status: 429, headers: NO_STORE });

  const label = typeof b.label === "string" && b.label.trim() ? b.label.trim().slice(0, 30) : UNIVERSE_LABEL[universe];
  const vars = varsOf(parse(ver.rule.buy));
  if (ver.rule.sell) varsOf(parse(ver.rule.sell, { allowPos: true }), vars);
  const t0 = Date.now();
  const log = (x: { error?: string; bulk?: NonNullable<LLogEntry["bulk"]> }) =>
    writeLLog({ at: t0, who: llogWho(a, req), kind: "bulk", strategy: { id: s.id, title: s.title }, ms: Date.now() - t0, n: ver.n, target: label, ...x });
  let loaded;
  try {
    loaded = await loadUniverseBars(universe, codes, vars);
  } catch (e) {
    console.error("[lab] bulk bars failed", e);
    await log({ error: "시세를 불러오지 못함" });
    return NextResponse.json({ error: { code: "NO_DATA", message: "시세를 불러오지 못했어요. 잠시 뒤 다시 해 주세요" } }, { status: 502, headers: NO_STORE });
  }
  const t1 = Date.now();
  const out = runBulk(loaded.refs, loaded.bars, ver.rule);
  console.info(`[lab] bulk ${universe} stocks=${out.summary.stocks} load=${t1 - t0}ms run=${Date.now() - t1}ms`);
  if (!out.summary.stocks) {
    await log({ error: "계산할 종목이 없음" });
    return NextResponse.json({ error: { code: "EMPTY", message: "계산할 종목이 없어요" } }, { status: 400, headers: NO_STORE });
  }
  const { stocks, withTrades, trades, winRate, avgTotal, avgHold, beatHold } = out.summary;
  await log({ bulk: { stocks, withTrades, trades, winRate, avgTotal, avgHold, beatHold } });
  const run: BulkRun = { id: newId("r"), n: ver.n, universe, label, at: Date.now(), from: out.from, to: out.to, s: out.summary, rule: ver.rule, rows: out.rows.sort((x, y) => y.totalRet - x.totalRet) };
  await saveRun(a.id, run);
  const { rows: _rows, rule: _rule, ...meta } = run;
  void _rows;
  void _rule;
  const drop = s.runs.slice(KEEP_RUNS - 1).map((r) => r.id);
  s.runs = [meta, ...s.runs.slice(0, KEEP_RUNS - 1)];
  await saveStrategy(a.id, s);
  await deleteRuns(a.id, drop);
  return NextResponse.json({ run }, { headers: NO_STORE });
}

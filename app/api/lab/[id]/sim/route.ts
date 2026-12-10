import { NextRequest, NextResponse } from "next/server";
import { notFound, NO_STORE, reportViewer } from "@/lib/report/access";
import { getStrategy, saveStrategy } from "@/lib/lab/store";
import { latestRows, loadStockBars, refOf } from "@/lib/lab/data";
import { Evaluator, FLOW_VARS, lookback, maLinesOf, parse, varsOf } from "@/lib/lab/formula";
import { simulate } from "@/lib/lab/sim";
import { llogWho, writeLLog } from "@/lib/lab/llog";

// 한 종목에 전략 입히기 (AI 안 씀): {n?, code?, years?, quiet?} → 차트용 봉·이평선 + 매매 기록 + 요약. 결과는 '입혀 본 종목'으로 저장.
// 실험실 기록에 남김 (quiet = 화면이 비교용으로 몰래 부른 것 → 안 남김)
export const maxDuration = 60;

const ymd = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const r2 = (v: number) => Math.round(v * 100) / 100;

export async function POST(req: NextRequest, ctx: RouteContext<"/api/lab/[id]/sim">) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const s = await getStrategy(a.id, (await ctx.params).id);
  if (!s) return notFound();
  const b = (await req.json().catch(() => ({}))) as { n?: unknown; code?: unknown; years?: unknown; quiet?: unknown };
  const ver = typeof b.n === "number" ? s.versions[b.n - 1] : s.versions.at(-1);
  if (!ver) return NextResponse.json({ error: { code: "NO_RULE", message: "아직 전략이 없어요" } }, { status: 400, headers: NO_STORE });
  const years = b.years === 1 || b.years === 5 ? b.years : 3;
  const code = typeof b.code === "string" && /^[0-9A-Z]{6}$/.test(b.code) ? b.code : s.code;
  const ref = code === s.code ? { code: s.code, name: s.name, market: s.market } : refOf(await latestRows(), code);
  if (!ref) return NextResponse.json({ error: { code: "NO_STOCK", message: "그 종목을 찾지 못했어요" } }, { status: 404, headers: NO_STORE });
  const t0 = Date.now();
  const log = (x: { error?: string; sim?: { trades: number; winRate: number; totalRet: number; holdRet: number } }) =>
    b.quiet === true ? Promise.resolve() : writeLLog({ at: t0, who: llogWho(a, req), kind: "sim", strategy: { id: s.id, title: s.title }, stock: { code: ref.code, name: ref.name }, ms: Date.now() - t0, n: ver.n, years, ...x });

  const rule = ver.rule;
  const buyN = parse(rule.buy);
  const sellN = rule.sell ? parse(rule.sell, { allowPos: true }) : null;
  const vars = varsOf(buyN);
  if (sellN) varsOf(sellN, vars);
  let bars;
  try {
    bars = await loadStockBars(ref, vars);
  } catch (e) {
    console.error("[lab] bars failed", e);
    await log({ error: "시세를 불러오지 못함" });
    return NextResponse.json({ error: { code: "NO_DATA", message: "시세를 불러오지 못했어요. 잠시 뒤 다시 해 주세요" } }, { status: 502, headers: NO_STORE });
  }
  const n = bars.close.length;
  if (n < 30) {
    await log({ error: "시세가 너무 짧음" });
    return NextResponse.json({ error: { code: "SHORT", message: "이 종목은 시세가 너무 짧아요" } }, { status: 400, headers: NO_STORE });
  }

  const notes: string[] = [];
  const last = bars.dates[n - 1];
  const fromDd = `${Number(last.slice(0, 4)) - years}${last.slice(4)}`;
  let start = bars.dates.findIndex((d) => d > fromDd);
  const warm = Math.max(lookback(buyN), sellN ? lookback(sellN) : 0) + 1;
  if (start < warm) {
    start = Math.min(n - 1, warm);
    notes.push(`지표를 계산하려면 앞 ${warm}일이 필요해서 ${ymd(bars.dates[start]).replace(/-/g, ".")}부터 계산했어요`);
  }
  if ([...vars].some((v) => FLOW_VARS.has(v))) {
    const firstFlow = (bars.foreign ?? []).findIndex((v) => v === v);
    if (firstFlow > start) {
      start = firstFlow;
      notes.push("수급(외국인·기관·개인) 데이터가 최근 1년치뿐이라 그 기간만 계산했어요");
    } else if (firstFlow < 0) notes.push("이 종목은 수급 데이터가 없어요");
  }

  const ev = new Evaluator(bars);
  const result = simulate(bars, rule, start, ev);
  const lines = [...maLinesOf(buyN, sellN ? maLinesOf(sellN) : undefined).values()]
    .sort((x, y) => x.n - y.n)
    .slice(0, 4)
    .map((m) => ({ key: `${m.kind}${m.n}`, label: m.kind === "ma" ? `${m.n}일선` : `${m.n}일 지수이평`, values: Array.from(ev.series(parse(`${m.kind}(${m.n})`)).slice(start), (v) => (v === v ? r2(v) : null)) }));
  const slice = <T,>(xs: T[]) => xs.slice(start);
  const chart = {
    dates: slice(bars.dates).map(ymd),
    o: slice(bars.open).map(r2),
    h: slice(bars.high).map(r2),
    l: slice(bars.low).map(r2),
    c: slice(bars.close).map(r2),
    lines,
  };

  // 입혀 본 기록 (같은 종목·버전·기간은 최신 하나)
  const st = result.stats;
  s.tried = [
    { code: ref.code, name: ref.name, n: ver.n, years, at: Date.now(), s: { trades: st.trades, winRate: st.winRate, totalRet: st.totalRet, holdRet: st.holdRet, from: result.from, to: result.to } },
    ...s.tried.filter((t) => !(t.code === ref.code && t.n === ver.n && t.years === years)),
  ];
  if (ref.code !== s.code) Object.assign(s, { code: ref.code, name: ref.name, market: ref.market });
  await saveStrategy(a.id, s);
  await log({ sim: { trades: st.trades, winRate: st.winRate, totalRet: st.totalRet, holdRet: st.holdRet } });
  return NextResponse.json({ ref, n: ver.n, years, notes, tried: s.tried, result: { ...result, equity: result.equity.map(([d, v, h]) => [d, Math.round(v * 10000) / 10000, Math.round(h * 10000) / 10000]) }, chart }, { headers: NO_STORE });
}

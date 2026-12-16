import { countKrxTradingDays } from "@/lib/market/krxCalendar";
import { isIndividualStock } from "@/lib/krx/movers";
import type { FlowSnapshot } from "@/lib/krx/flows";
import type { KrxSnapshot } from "@/lib/krx/snapshot";
import { adjustedCloses } from "./historyConds";
import type { Parameters } from "./methods";
import type { Card, Ctx, ToolResult } from "./tools";
import { source, type Execution } from "./trace";
import { analyzeMl, type MlEvidence } from "./mlAnalysis";

const round = (x: number) => Math.round(x * 100) / 100;
const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
const iso = (dd: string) => dd.slice(0, 4) + "-" + dd.slice(4, 6) + "-" + dd.slice(6);

export function completeDates(rows: { basDd: string }[], n: number, end: string) {
  return rows.length === n && rows.at(-1)?.basDd === end &&
    rows.every((r, i) => !i || r.basDd > rows[i - 1].basDd) &&
    countKrxTradingDays(iso(rows[0].basDd), iso(end)) === n;
}

function prices(days: KrxSnapshot[], code: string) {
  const rows = days.map(d => d.rows.find(r => r.code === code));
  if (rows.some(r => !r || !(r.close > 0) || !Number.isFinite(r.changePct) || r.changePct <= -100)) return null;
  const returns = rows.slice(1).map(r => r!.changePct);
  const closes = adjustedCloses(rows.map(r => r!.close), rows.map(r => r!.changePct));
  return { returns, closes };
}

function trend(data: ReturnType<typeof prices>) {
  if (!data) return null;
  const c = data.closes, last = c.at(-1)!;
  return { returnPct: round((last / c[0] - 1) * 100), vsMaPct: round((last / mean(c.slice(1)) - 1) * 100) };
}

function risk(data: ReturnType<typeof prices>) {
  if (!data) return null;
  const avg = mean(data.returns);
  const variance = data.returns.reduce((s, v) => s + (v - avg) ** 2, 0) / (data.returns.length - 1);
  let peak = 0, mdd = 0;
  for (const close of data.closes) {
    peak = Math.max(peak, close);
    mdd = Math.min(mdd, close / peak - 1);
  }
  return { dailyVolPct: round(Math.sqrt(variance)), maxDrawdownPct: round(mdd * 100) };
}

function net(days: FlowSnapshot[], code: string) {
  let foreign = 0, institution = 0;
  for (const d of days) {
    const r = d.rows.find(r => r.code === code);
    const f = r?.foreign?.[0], i = r?.institution?.[0];
    if (f == null || i == null || !Number.isFinite(f) || !Number.isFinite(i)) return null;
    foreign += f;
    institution += i;
  }
  return { foreignEok: round(foreign / 1e8), institutionEok: round(institution / 1e8) };
}

function breadth(day: KrxSnapshot) {
  return (["KOSPI", "KOSDAQ"] as const).map(market => {
    const rows = day.rows.filter(r => r.market === market && isIndividualStock(r) && Number.isFinite(r.changePct));
    const up = rows.filter(r => r.changePct > 0).length;
    return { market, total: rows.length, up, upPct: rows.length ? round(up * 100 / rows.length) : null };
  });
}

type Item = Pick<Card, "code" | "name"> & {
  trend: ReturnType<typeof trend>;
  risk: ReturnType<typeof risk>;
  flow: ReturnType<typeof net>;
  ml?: MlEvidence;
};
export interface Analysis {
  basDd: string;
  windows: Pick<Parameters, "trendDays" | "riskDays" | "flowDays">;
  market: ReturnType<typeof breadth>;
  candidates: number;
  items: Item[];
  warnings: string[];
}

export async function analyze(ctx: Ctx, result: ToolResult, p: Parameters, run: Execution): Promise<Analysis> {
  const { trendDays, riskDays, flowDays } = p;
  const dd = (result.data as { basDd?: string }).basDd ?? ctx.days.at(-1)?.basDd ?? "";
  const cards = result.cards?.items ?? [];
  const items: Item[] = cards.slice(0, p.maxSymbols).map(({ code, name }) => ({ code, name, trend: null, risk: null, flow: null }));
  const report: Analysis = { basDd: dd, windows: { trendDays, riskDays, flowDays }, market: [], candidates: cards.length, items, warnings: [] };
  const historical = dd !== ctx.days.at(-1)?.basDd;
  const n = items.length ? Math.max(trendDays + 1, riskDays + 1, flowDays) : 1;
  const [pricesByDay, flows] = await run.measure("tool", "analysis_data", "분석 자료 정렬", async e => {
    const [days, netDays] = await Promise.allSettled([
      historical ? ctx.daysUntil?.(n, dd) : n <= ctx.days.length ? ctx.days : ctx.longDays?.(n),
      items.length ? ctx.flowsUntil?.(flowDays, dd) ?? ctx.flows : [],
    ]);
    const pick = <T extends { basDd: string }>(r: PromiseSettledResult<T[] | undefined>, size: number) =>
      r.status === "fulfilled" ? (r.value ?? []).filter(s => s.basDd <= dd).slice(-size) : [];
    const d = pick(days, n), f = pick(netDays, flowDays);
    source(e, "prices", d);
    if (items.length) source(e, "flows", f);
    if (d.length < n || (items.length && f.length < flowDays)) e.status = "partial";
    return [d, f] as const;
  });

  await run.measure("agent", "market", "시장 분석", e => {
    const day = pricesByDay.at(-1);
    if (!day || day.basDd !== dd || !day.rows.length) {
      e.status = "empty";
      report.warnings.push("기준일 시장 자료가 부족해요.");
      return;
    }
    source(e, "prices", [day]);
    report.market = breadth(day);
    e.count = report.market.reduce((a, b) => a + b.total, 0);
  });
  if (!items.length) return report;

  const windows = { trend: trendDays + 1, risk: riskDays + 1, flow: flowDays };
  for (const key of ["trend", "flow", "risk"] as const) {
    const title = { trend: "추세", flow: "수급", risk: "위험" }[key];
    await run.measure("agent", key, title + " 분석", e => {
      e.codes = items.map(r => r.code);
      const size = windows[key], slice = pricesByDay.slice(-size);
      source(e, "prices", slice);
      if (key === "flow") source(e, "flows", flows);
      if (completeDates(slice, size, dd)) {
        for (const item of items) {
          if (key === "flow") {
            if (slice.every((d, i) => d.basDd === flows[i]?.basDd)) item.flow = net(flows, item.code);
          } else if (key === "trend") item.trend = trend(prices(slice, item.code));
          else item.risk = risk(prices(slice, item.code));
        }
      }
      const missing = items.filter(r => !r[key]);
      e.count = items.length - missing.length;
      if (missing.length) {
        e.status = e.count ? "partial" : "empty";
        e.note = title + " 자료 부족 또는 날짜 불일치 · " + missing.map(r => r.name).join(", ");
        report.warnings.push(e.note);
      }
    });
  }
  if (ctx.ml) {
    const byCode = await analyzeMl(ctx.ml, dd, items.map(item => item.code), run);
    for (const item of items) {
      const evidence = byCode.get(item.code);
      if (evidence) item.ml = evidence;
    }
  }
  return report;
}

// 이미지 판독은 대화 모델을 호출하지 않으므로 계산 결과를 직접 표시한다.
export function analysisText(r: Analysis) {
  const w = r.windows;
  return [
    "종합 분석 · 검색 결과 " + r.candidates + "개 중 " + r.items.length + "개",
    ...r.items.map(x => [
      x.name,
      x.trend && w.trendDays + "일 수익률 " + x.trend.returnPct + "%",
      x.flow && w.flowDays + "일 순매수 외국인 " + x.flow.foreignEok + "억 / 기관 " + x.flow.institutionEok + "억",
      x.risk && w.riskDays + "일 최대 낙폭 " + x.risk.maxDrawdownPct + "%",
      x.ml && "공개 " + x.ml.model + " " + x.ml.grade, x.ml?.reason, x.ml?.review,
    ].filter(Boolean).join(" · ")),
    ...r.warnings,
  ].join("\n");
}

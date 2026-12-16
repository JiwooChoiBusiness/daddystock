import type { KrxSnapshot } from "@/lib/krx/snapshot";
import type { FlowSnapshot } from "@/lib/krx/flows";
import type { Analysis } from "./analysis";
import { AnalysisTimeout } from "./analysisContext";
import { evaluateStrategy } from "./backtest";
import { completeDates } from "./dates";
import { breadth, net, prices, risk, trend } from "./indicators";
import type { Parameters } from "./methods";
import { analyzeMl } from "./mlAnalysis";
import { agentNames, makePlan, type PlanInput } from "./planner";
import type { Ctx, ToolResult } from "./tools";
import { source, type Execution } from "./trace";

function compare(report: Analysis) {
  const notes: string[] = [];
  let conflict = false;
  for (const { name, trend, flow, ml } of report.items) {
    const t = Math.sign(trend?.returnPct ?? 0);
    if (flow) {
      const f = Math.sign(flow.foreignEok), i = Math.sign(flow.institutionEok);
      if (f && i && f !== i) {
        notes.push(name + " · 외국인과 기관의 순매매 방향이 엇갈려요.");
        conflict = true;
      } else if (t && f && f === i) {
        notes.push(name + " · " + report.windows.trendDays + "일 가격 흐름과 " + report.windows.flowDays +
          "일 외국인·기관 수급 방향이 " + (t === f ? "같아요." : "반대예요."));
        if (t !== f) conflict = true;
      }
    }
    if (ml?.grade === "보류") notes.push(name + " · 공개 ML 판단이 보류돼 방향 비교에서 뺐어요.");
    if ((t > 0 && ml?.grade === "주의") || (t < 0 && ml?.grade === "상위")) {
      notes.push(name + " · 과거 가격은 " + (t > 0 ? "올랐지만" : "내렸지만") + " 공개 ML은 " + ml.grade +
        "예요. 향후 5거래일의 상대 성과를 보는 등급이라 기준이 달라요.");
      conflict = true;
    }
  }
  const s = report.strategy;
  if (s && s.trades < s.minTrades) notes.push("종료 거래 " + s.trades + "건으로 기준 " + s.minTrades + "건에 못 미쳐 전략 효과 판단은 보류해요.");
  else if (s && s.avgReturnPct != null && s.medianReturnPct != null && s.avgReturnPct * s.medianReturnPct < 0) {
    notes.push("비용 차감 후 평균과 중앙값의 부호가 달라요. 평균만으로 거래 성과를 해석하기 어려워요.");
  }
  return { notes, conflict };
}

export async function analyze(ctx: Ctx, result: ToolResult, p: Parameters, run: Execution,
  input: PlanInput = { tool: "analysis", question: "" }): Promise<Analysis> {
  const { trendDays, riskDays, flowDays } = p;
  const latest = ctx.days.at(-1)?.basDd;
  const dd = (result.data as { basDd?: string }).basDd ?? latest ?? "";
  const cards = result.cards?.items ?? [];
  const items: Analysis["items"] = cards.slice(0, p.maxSymbols).map(({ code, name }) => ({ code, name, trend: null, risk: null, flow: null }));
  const codes = items.map(item => item.code);
  const plan = await run.measure("agent", "plan", "분석 계획 수립", e => {
    const out = makePlan(input, items.length, !!ctx.ml, dd);
    (run.trace.plans ??= []).push(out.record);
    e.note = out.record.selection;
    e.codes = codes;
    return out;
  });
  const { agents, record, rule } = plan;
  const report: Analysis = { basDd: dd, windows: { trendDays, riskDays, flowDays }, market: [], candidates: cards.length, items, warnings: [], agents };
  input.progress?.(record.intent, record.selection + " · " + record.reason);
  const windows = { trend: trendDays + 1, risk: riskDays + 1, flow: flowDays };
  const size = Math.max(agents.includes("market") ? 1 : 0, ...agents.map(a => a === "trend" || a === "risk" || a === "flow" ? windows[a] : 0));

  // 시장·추세·위험은 일봉을 공유한다. 수급 분석만 두 자료가 모두 필요하다.
  async function read<T extends KrxSnapshot | FlowSnapshot>(id: "prices" | "flows", n: number, get: () => Promise<T[] | undefined> | T[] | undefined) {
    const label = id === "prices" ? "일봉" : "수급";
    return run.measure("tool", "analysis_" + id, label + " 정렬", async e => {
      try {
        const data = ((await get()) ?? []).filter(s => s.basDd <= dd).slice(-n);
        source(e, id, data);
        e.count = data.length;
        if (!completeDates(data, n, dd)) e.status = data.length ? "partial" : "empty";
        return data;
      } catch (err) {
        e.note = label + (err instanceof AnalysisTimeout ? " 조회 시간 초과" : " 조회 실패");
        e.status = "error";
        return [];
      }
    });
  }
  const daily = (n: number) => read<KrxSnapshot>("prices", n, () =>
    dd !== latest ? ctx.daysUntil?.(n, dd) : n <= ctx.days.length ? ctx.days : ctx.longDays?.(n) ?? ctx.days);
  const days = size ? daily(size) : Promise.resolve([]);
  const flows = agents.includes("flow") ? read<FlowSnapshot>("flows", flowDays, () => ctx.flowsUntil?.(flowDays, dd) ?? ctx.flows) : Promise.resolve([]);

  async function indicator(key: keyof typeof windows, priceDays: Promise<KrxSnapshot[]>) {
    const title = { trend: "추세", flow: "수급", risk: "위험" }[key];
    const [d, f] = await Promise.all([priceDays, key === "flow" ? flows : []]);
    return run.measure("agent", key, title + " 분석", e => {
      e.codes = codes;
      const n = windows[key], slice = d.slice(-n);
      source(e, "prices", slice);
      if (key === "flow") source(e, "flows", f);
      if (completeDates(slice, n, dd)) {
        for (const item of items) {
          if (key === "flow") {
            if (slice.every((day, i) => day.basDd === f[i]?.basDd)) item.flow = net(f, item.code);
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

  async function execute(key: typeof agents[number]) {
    if (key === "market") {
      const day = (await days).at(-1);
      return run.measure("agent", "market", "시장 분석", e => {
        if (!day || day.basDd !== dd || !day.rows.length) {
          e.status = "empty";
          report.warnings.push("기준일 시장 자료가 부족해요.");
          return;
        }
        source(e, "prices", [day]);
        report.market = breadth(day);
        e.count = report.market.reduce((a, b) => a + b.total, 0);
      });
    }
    if (key === "ml") {
      const byCode = ctx.ml ? await analyzeMl(ctx.ml, dd, codes, run) :
        await run.measure("agent", "ml", "ML 분석", e => { e.status = "skipped"; e.note = "발표본 없음"; });
      for (const item of items) item.ml = byCode?.get(item.code);
      if (items.some(item => !item.ml)) report.warnings.push("일부 종목은 기준일에 확인할 수 있는 공개 ML 등급이 없어요.");
      return;
    }
    if (key === "strategy") {
      return run.measure("agent", "strategy_check", "선택 종목 전략 검증", async e => {
        e.codes = codes;
        if (plan.wholeMarket) {
          e.status = "clarify";
          e.note = "시장 전체를 검증하려면 전략 검증 모드에서 대상을 선택해 주세요.";
          report.warnings.push(e.note);
          return;
        }
        if (!rule || !dd || dd !== latest) {
          e.status = !rule ? "clarify" : "skipped";
          e.note = !rule ? "전략 검증에 필요한 매수 조건과 청산 조건을 확인해 주세요." : "과거 기준일에 최신 일봉을 섞지 않도록 전략 검증을 보류했어요.";
          report.warnings.push(e.note);
          return;
        }
        const stats = await evaluateStrategy(ctx, { universe: "codes", codes }, rule, p, run);
        if (!stats) {
          e.status = "empty";
          report.warnings.push("전략 검증에 필요한 연속 일봉 또는 수급·지수 자료가 부족해요.");
          return;
        }
        report.strategy = stats;
        if (cards.length > items.length) stats.warnings.unshift("검색된 " + cards.length + "개 중 상세 분석 대상 " + items.length + "개만 검증했어요.");
        input.progress?.("전략 검증", stats.ruleText + " · 종료 거래 " + stats.trades + "건");
        e.note = stats.ruleText;
        e.count = stats.trades;
        if (stats.trades < p.minTrades || stats.excluded) e.status = "partial";
      });
    }
    return indicator(key, days);
  }

  // ML과 전략은 대상 종목이 정해지면 바로 시작할 수 있다. 실패한 분기만 제외한다.
  const completed = await Promise.allSettled(agents.map(execute));
  completed.forEach((s, i) => {
    if (s.status === "rejected") report.warnings.push(agentNames([agents[i]]) + " 분석에 실패해 결과에서 제외했어요.");
  });
  const conflict = await run.measure("agent", "cross_check", "근거 교차 검증", e => {
    const { notes, conflict } = compare(report);
    report.checks = record.checks = notes;
    e.count = notes.length;
    e.note = conflict ? "근거가 엇갈리는 항목 확인" : notes.length ? "비교 결과와 표본 한계 확인" : "방향을 비교할 근거가 제한적이에요.";
    if (!notes.length) e.status = "skipped";
    return conflict;
  });
  if (conflict && !plan.focused && !agents.includes("risk") && !run.trace.plans?.some(p => p.extra)) {
    record.extra = "방향이 엇갈려 변동성과 최대 낙폭을 추가로 확인해요.";
    input.progress?.("위험 추가 분석", record.extra);
    agents.push("risk");
    await indicator("risk", size >= windows.risk ? days : daily(windows.risk))
      .catch(() => report.warnings.push("추가 위험 분석을 마치지 못했어요."));
  }
  if (record.checks.length) input.progress?.("근거 교차 검증", record.checks.join("\n"));
  if (report.warnings.length) input.progress?.("확인하지 못한 항목", report.warnings.join("\n"));
  return report;
}

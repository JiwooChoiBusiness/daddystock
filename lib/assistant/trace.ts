import { METHOD_VERSION, type Settings } from "./methods";
import type { Ctx, ToolResult } from "./tools";
import type { orchestrate } from "@/lib/ml/orchestrator";
import type { PlanRecord } from "./planner";
import type { SummaryInput, SummaryKind } from "./summary";

const SOURCES = {
  prices: "KRX 일봉", flows: "KRX 투자자 수급", index: "KRX 지수", derived: "계산 지표", turns: "OBV·MACD 전환",
  meta: "업종·가치 지표", ml: "ML 등급", disclosures: "네이버 금융 공시", history: "과거 신호 통계",
  phone: "기기 판독 봉", image: "AI 판독 사진", trades: "모의 체결 내역",
};
export interface Source {
  id: keyof typeof SOURCES;
  label: string;
  from?: string;
  to?: string;
  snapshots?: number;
  version?: string;
}
export interface TraceEntry {
  kind: "agent" | "tool" | "model";
  name: string;
  title: string;
  status: "ok" | "empty" | "partial" | "error" | "cached" | "clarify" | "skipped";
  startMs: number;
  ms: number;
  sources: Source[];
  count?: number;
  codes?: string[];
  note?: string;
  model?: string;
  tokens?: number;
  summaries?: number;
  /** 관리자 기록에만 보존한다. AgentProgress 및 대화 모델 입력에는 포함하지 않는다. */
  mlReview?: ReturnType<typeof orchestrate>;
}
export interface Trace {
  methodVersion: number;
  settings?: Settings;
  entries: TraceEntry[];
  plans?: PlanRecord[];
  summary?: SummaryKind;
  retryOf?: string;
  deferredModels?: string[];
  usage?: { calls: number; limit: number; tokens: number; reported: number; fallback?: string };
}
export interface AgentProgress {
  name: string;
  title: string;
  status: "running" | TraceEntry["status"];
  ms: number;
}

type Snapshot = { basDd: string; version?: string };

export function source(entry: TraceEntry, id: Source["id"], data?: readonly Snapshot[] | null) {
  const s: Source = { id, label: SOURCES[id] };
  if (data !== undefined) {
    s.snapshots = data?.length ?? 0;
    s.from = data?.[0]?.basDd;
    s.to = data?.at(-1)?.basDd;
    s.version = data?.at(-1)?.version;
  }
  if (!entry.sources.some(x => x.id === id && x.from === s.from && x.to === s.to)) entry.sources.push(s);
}

// 요청에만 속한 관찰용 컨텍스트. 공유 캐시는 건드리지 않고 도구가 참조한 스냅샷 범위만 남긴다.
export function observed(ctx: Ctx, e: TraceEntry): Ctx {
  function one<T extends Snapshot>(id: Source["id"], value: T | null) {
    source(e, id, value ? [value] : []);
    return value;
  }
  function many<T extends Snapshot>(id: Source["id"], value: T[]) {
    source(e, id, value);
    return value;
  }
  // 자료를 새로 더하고 여기 빠뜨리면 도구가 '자료 없음'으로 답함 (2026-12-26 turns) — 빠지면 타입 검사에서 걸리게 모든 항목을 요구
  const seen: { [K in keyof Required<Ctx>]: Ctx[K] } = {
    get days() { return many("prices", ctx.days); },
    get flows() { return many("flows", ctx.flows); },
    get ml() { return one("ml", ctx.ml); },
    longDays: ctx.longDays && (async n => many("prices", await ctx.longDays!(n))),
    daysUntil: ctx.daysUntil && (async (n, dd) => many("prices", await ctx.daysUntil!(n, dd))),
    derived: ctx.derived && (async () => one("derived", await ctx.derived!())),
    turns: ctx.turns && (async () => one("turns", await ctx.turns!())),
    meta: ctx.meta && (async () => one("meta", await ctx.meta!())),
    indexDays: ctx.indexDays && (async n => many("index", await ctx.indexDays!(n))),
    flowsUntil: ctx.flowsUntil && (async (n, dd) => many("flows", await ctx.flowsUntil!(n, dd))),
  };
  return seen;
}

type Counts = { stats?: { count?: number }; count?: number; error?: unknown; history?: unknown; dataNotes?: string[] };
export function resultCount(data: unknown) {
  const d = data as Counts | null;
  return d?.stats?.count ?? d?.count;
}

export class Execution {
  // 한 요청에서 재시도용 임시 저장소로만 전달한다. 관리자 로그와 브라우저 응답에는 포함하지 않는다.
  summaryInput?: SummaryInput;
  readonly trace: Trace = { methodVersion: METHOD_VERSION, entries: [] };
  readonly started = Date.now();
  onAgent?: (event: AgentProgress) => void;

  async measure<T>(kind: TraceEntry["kind"], name: string, title: string, work: (e: TraceEntry) => Promise<T> | T): Promise<T> {
    const start = Date.now();
    const e: TraceEntry = { kind, name, title, startMs: start - this.started, ms: 0, status: "ok", sources: [] };
    this.trace.entries.push(e);
    if (kind === "agent") this.onAgent?.({ name, title, status: "running", ms: 0 });
    try {
      return await work(e);
    } catch (err) {
      e.status = "error";
      throw err;
    } finally {
      e.ms = Date.now() - start;
      if (kind === "agent") this.onAgent?.({ name, title, status: e.status, ms: e.ms });
    }
  }

  async tool(name: string, title: string, ctx: Ctx, work: (c: Ctx) => ToolResult | Promise<ToolResult>, cached?: ToolResult) {
    return this.measure("tool", name, title, async e => {
      if (cached) {
        e.status = "cached";
        e.count = resultCount(cached.data) ?? cached.cards?.items.length;
        return cached;
      }
      const result = await work(observed(ctx, e));
      const d = result.data as Counts | null;
      if (d?.history) source(e, "history");
      if (name === "get_disclosures" && d?.count != null) source(e, "disclosures");
      e.count = resultCount(d) ?? result.cards?.items.length;
      e.status = d?.error ? "error" : d?.dataNotes?.length ? "partial" : e.count === 0 ? "empty" : "ok";
      if (e.status === "partial") e.note = d?.dataNotes?.join(" ").slice(0, 200);
      return result;
    });
  }
}

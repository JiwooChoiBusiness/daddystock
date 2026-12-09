// 리포트 에이전트의 데이터: 데이터 비서 도구 12개 + 차트용 추이 도구 2개. 결과의 표를 Source 로 바꾼다.
// 새로고침 = 저장해 둔 도구·인자를 다시 실행해 같은 표(part)만 바꿔 끼움 (AI 호출 없음).
import { findRow, loadCtx, TOOL_DECLS, TOOL_IMPL, TOOL_TITLE, type Ctx } from "@/lib/assistant/tools";
import { MAX_ROWS, type Cell, type Source } from "./types";

const eok = (won: number) => Math.round(won / 1e8);
const squash = (s: string) => s.replace(/\s+/g, "");
const clampInt = (v: unknown, lo: number, hi: number, def: number) => Math.min(hi, Math.max(lo, Math.round(Number(v) || def)));

// ───────── 추이 도구 (리포트 전용 — 데이터 비서 도구 목록은 늘리지 않는다) ─────────

async function priceHistory(ctx: Ctx, a: Record<string, unknown>) {
  const days = clampInt(a.days, 5, 120, 60);
  const long = ctx.longDays ? await ctx.longDays(days) : ctx.days;
  const row = findRow(long.at(-1)?.rows ?? [], String(a.query ?? ""));
  if (!row) return { data: { error: "종목을 찾지 못했어요 (이름이나 6자리 코드로 다시)" } };
  const flows = ctx.flowsUntil ? await ctx.flowsUntil(days) : ctx.flows;
  const fl = new Map(flows.map((f) => [f.basDd, f.rows.find((r) => r.code === row.code)]));
  const rows: Cell[][] = [];
  for (const d of long) {
    const r = d.rows.find((x) => x.code === row.code);
    if (!r) continue;
    const f = fl.get(d.basDd);
    rows.push([
      d.basDd,
      r.close,
      r.changePct,
      r.open ?? null,
      r.high ?? null,
      r.low ?? null,
      eok(r.tradeValue ?? 0),
      f ? eok(f.foreign?.[0] ?? 0) : null,
      f ? eok(f.institution?.[0] ?? 0) : null,
      f ? eok(f.individual?.[0] ?? 0) : null,
    ]);
  }
  return {
    data: {
      name: row.name,
      code: row.code,
      market: row.market,
      basDd: long.at(-1)?.basDd,
      history: { columns: ["날짜", "종가", "등락률", "시가", "고가", "저가", "거래대금억", "외국인순매수억", "기관순매수억", "개인순매수억"], rows },
    },
  };
}

async function indexHistory(ctx: Ctx, a: Record<string, unknown>) {
  const days = clampInt(a.days, 5, 250, 60);
  const idx = ctx.indexDays ? await ctx.indexDays(days) : [];
  const withFlows = days <= 40;
  const flows = withFlows && ctx.flowsUntil ? await ctx.flowsUntil(days) : [];
  const fmap = new Map(flows.map((f) => [f.basDd, f]));
  // 시장별 투자자 순매수 합계 (개별 종목 합, 억원)
  const sums = (dd: string) => {
    const f = fmap.get(dd);
    if (!f) return [null, null, null, null, null, null] as Cell[];
    const s = (m: "KOSPI" | "KOSDAQ", k: "foreign" | "institution" | "individual") => eok(f.rows.filter((r) => r.market === m).reduce((t, r) => t + (r[k]?.[0] ?? 0), 0));
    return [s("KOSPI", "foreign"), s("KOSPI", "institution"), s("KOSPI", "individual"), s("KOSDAQ", "foreign"), s("KOSDAQ", "institution"), s("KOSDAQ", "individual")];
  };
  const rows: Cell[][] = idx.map((d) => {
    const k = d.rows.find((r) => squash(r.name) === "코스피");
    const q = d.rows.find((r) => squash(r.name) === "코스닥");
    return [d.basDd, k?.close ?? null, k?.changePct ?? null, q?.close ?? null, q?.changePct ?? null, ...(withFlows ? sums(d.basDd) : [])];
  });
  const columns = ["날짜", "코스피", "코스피등락률", "코스닥", "코스닥등락률"];
  if (withFlows) columns.push("코스피외국인억", "코스피기관억", "코스피개인억", "코스닥외국인억", "코스닥기관억", "코스닥개인억");
  return { data: { basDd: idx.at(-1)?.basDd, note: withFlows ? undefined : "시장 수급은 40일 이하일 때만", history: { columns, rows } } };
}

const EXTRA_IMPL: Record<string, (ctx: Ctx, a: Record<string, unknown>) => Promise<{ data: unknown }>> = {
  price_history: priceHistory,
  index_history: indexHistory,
};

const EXTRA_DECLS = [
  {
    name: "price_history",
    description: "한 종목의 날짜별 추이 (차트용): 종가·등락률·시가·고가·저가·거래대금(억)·외국인·기관·개인 순매수(억)",
    parameters: {
      type: "OBJECT",
      properties: { query: { type: "STRING", description: "종목명 또는 6자리 코드" }, days: { type: "INTEGER", description: "최근 N거래일 (5~120, 기본 60)" } },
      required: ["query"],
    },
  },
  {
    name: "index_history",
    description: "코스피·코스닥 지수의 날짜별 추이 (차트용). 40일 이하면 시장별 외국인·기관·개인 순매수 합계(억)도",
    parameters: { type: "OBJECT", properties: { days: { type: "INTEGER", description: "최근 N거래일 (5~250, 기본 60)" } }, required: [] },
  },
];

/** 계획 모델에게 주는 데이터 도구 선언 (데이터 비서 12개 + 추이 2개) */
export const DATA_DECLS = [...TOOL_DECLS, ...EXTRA_DECLS];
export const DATA_TOOLS = new Set(DATA_DECLS.map((d) => d.name));

const TITLE: Record<string, string> = {
  ...TOOL_TITLE,
  sector_summary: "업종 요약",
  index_status: "지수 보기",
  rank_investor_net: "투자자 순매수 순위",
  compare_stocks: "종목 비교",
  get_disclosures: "공시 보기",
  price_history: "종목 추이",
  index_history: "지수 추이",
};
export const toolTitle = (name: string) => TITLE[name] ?? name;

// ───────── 사람이 읽는 데이터 이름 (화면·데이터 탭에 영어 도구·키 이름이 나오지 않게) ─────────

const SOURCE_TITLE: Record<string, string> = {
  find_streak_movers: "연속 상승·하락 종목",
  find_investor_streaks: "투자자 연속 수급 종목",
  find_reversal_patterns: "반등 패턴 종목",
  screen_stocks: "조건 검색 결과",
  get_stock: "종목 정보",
  market_summary: "장 요약",
  rank_period_returns: "기간 수익률 순위",
  sector_summary: "업종 요약",
  index_status: "지수",
  rank_investor_net: "투자자 순매수 순위",
  compare_stocks: "종목 비교",
  get_disclosures: "공시",
  price_history: "추이",
  index_history: "코스피·코스닥 추이",
};
const PART_LABEL: Record<string, string> = {
  top: "",
  history: "",
  cards: "종목 목록",
  recent: "최근",
  recentDays: "최근 시세",
  investorNetBuyEok: "투자자별 순매수",
  tradeValueTop5: "거래대금 상위",
  "gainersTop5_value10억이상": "상승 상위",
  "losersTop5_value10억이상": "하락 상위",
  요약: "요약",
};
const partLabel = (part: string) => PART_LABEL[part] ?? (/^[\x00-\x7F]+$/.test(part) ? "" : part.replace(/_/g, " "));
const INVESTOR_KO: Record<string, string> = { foreign: "외국인", institution: "기관", individual: "개인", foreignInst: "외국인+기관" };

/** 데이터 이름: 종목이 있으면 '삼성전자 추이', 표가 여럿이면 '장 요약 · 거래대금 상위' */
export function sourceLabel(tool: string, part: string, subject: string | undefined, multi: boolean, args: Record<string, unknown> = {}): string {
  let base = SOURCE_TITLE[tool] ?? toolTitle(tool);
  if (subject) base = tool === "get_stock" ? subject : `${subject} ${base}`;
  const inv = typeof args.investor === "string" ? INVESTOR_KO[args.investor] : undefined;
  if (inv && !subject) base = `${inv} ${base.replace(/^투자자 /, "")}`;
  const p = multi ? partLabel(part) : "";
  return p ? `${base} · ${p}` : base;
}


// ───────── 도구 결과 → 표들 ─────────

export interface Table {
  part: string;
  columns: string[];
  rows: Cell[][];
}

const isTable = (v: unknown): v is { columns: string[]; rows: unknown[][] } =>
  !!v && typeof v === "object" && Array.isArray((v as { columns?: unknown }).columns) && Array.isArray((v as { rows?: unknown }).rows);
const scalar = (v: unknown): v is string | number | boolean | null => v === null || ["string", "number", "boolean"].includes(typeof v);
const cell = (v: unknown): Cell => (v === null || v === undefined ? null : typeof v === "number" ? (Number.isFinite(v) ? v : null) : typeof v === "boolean" ? (v ? "예" : "아니오") : String(v).slice(0, 300));

/** 도구 결과(data)에서 표를 꺼냄: {columns, rows} 표 · 객체 배열 · 나머지 단일 값들은 '요약' 한 줄 */
export function toTables(data: unknown, cards?: { items: Record<string, unknown>[] }): Table[] {
  const out: Table[] = [];
  const d = (data ?? {}) as Record<string, unknown>;
  const summary: [string, Cell][] = [];
  for (const [k, v] of Object.entries(d)) {
    if (isTable(v)) out.push({ part: k, columns: v.columns.map(String), rows: v.rows.slice(0, MAX_ROWS).map((r) => r.map(cell)) });
    else if (Array.isArray(v) && v.length && v.every((x) => x && typeof x === "object" && !Array.isArray(x))) {
      const cols = [...new Set(v.flatMap((x) => Object.keys(x as object)))].slice(0, 40);
      out.push({ part: k, columns: cols, rows: v.slice(0, MAX_ROWS).map((x) => cols.map((c) => cell((x as Record<string, unknown>)[c]))) });
    } else if (scalar(v)) summary.push([k, cell(v)]);
    else if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v)) if (scalar(v2)) summary.push([`${k}.${k2}`, cell(v2)]);
    }
  }
  // 데이터에 표가 없고 화면용 종목 목록만 있으면 그것을 표로 (예: 조건 검색 결과 전체)
  if (!out.length && cards?.items?.length) {
    const cols = ["code", "name", "market", "sub", "chg", "tv"].filter((c) => cards.items.some((x) => x[c] !== undefined));
    out.push({ part: "cards", columns: cols, rows: cards.items.slice(0, MAX_ROWS).map((x) => cols.map((c) => cell(x[c]))) });
  }
  const useful = summary.filter(([k]) => k !== "basDd" && k !== "error");
  if (useful.length) out.push({ part: "요약", columns: useful.map(([k]) => k), rows: [useful.map(([, v]) => v)] });
  return out.slice(0, 4);
}

export const typesOf = (columns: string[], rows: Cell[][]): Record<string, "number" | "text"> =>
  Object.fromEntries(
    columns.map((c, i) => {
      const vals = rows.map((r) => r[i]).filter((v) => v !== null && v !== "");
      return [c, vals.length > 0 && vals.every((v) => typeof v === "number") ? "number" : "text"];
    })
  );

/** 도구 한 번 실행 → 표들 + 기준일. 오류면 예외 (메시지는 사용자에게 그대로) */
export async function runDataTool(name: string, args: Record<string, unknown>): Promise<{ tables: Table[]; basDd?: string; subject?: string }> {
  const ctx = await loadCtx();
  const impl = TOOL_IMPL[name] ?? EXTRA_IMPL[name];
  if (!impl) throw new Error(`알 수 없는 데이터 도구예요: ${name}`);
  const res = (await impl(ctx, args)) as { data: unknown; cards?: { items: Record<string, unknown>[] } };
  const d = (res.data ?? {}) as Record<string, unknown>;
  if (typeof d.error === "string") throw new Error(d.error);
  // 추이 도구의 '요약'(이름·코드뿐)은 쓸모가 없어 뺀다
  const tables = toTables(res.data, res.cards).filter((t) => t.rows.length && t.columns.length && !(EXTRA_IMPL[name] && t.part === "요약"));
  if (!tables.length) throw new Error("조회 결과가 비었어요");
  const subject = (name === "price_history" || name === "get_stock") && typeof d.name === "string" ? d.name : undefined;
  return { tables, basDd: typeof d.basDd === "string" ? d.basDd : ctx.days.at(-1)?.basDd, subject };
}

/** 새로고침: 같은 도구·인자로 다시 실행해 같은 표를 바꿔 끼움 */
export async function refreshSources(sources: Source[]): Promise<{ sources: Source[]; failed: string[] }> {
  const failed: string[] = [];
  const cache = new Map<string, Awaited<ReturnType<typeof runDataTool>>>();
  const out: Source[] = [];
  for (const s of sources) {
    const key = `${s.tool}:${JSON.stringify(s.args)}`;
    try {
      if (!cache.has(key)) cache.set(key, await runDataTool(s.tool, s.args));
      const r = cache.get(key)!;
      const t = r.tables.find((x) => x.part === s.part);
      if (!t) throw new Error("같은 표가 없어요");
      out.push({ ...s, columns: t.columns, rows: t.rows, types: typesOf(t.columns, t.rows), fetchedAt: new Date().toISOString(), basDd: r.basDd ?? s.basDd });
    } catch (e) {
      failed.push(`${s.label}: ${(e as Error).message}`);
      out.push(s);
    }
  }
  return { sources: out, failed };
}

/** 최신 시세 기준일 (새 데이터 있음 표시용) */
export async function latestBasDd(): Promise<string | undefined> {
  return (await loadCtx()).days.at(-1)?.basDd;
}


// 실험용 일봉 불러오기 — 한 종목: 야후 5년 일봉 (+필요하면 수급 1년·지수 5년) / 여러 종목: 우리 KRX 1년치 한 번에
import { fetchChart } from "@/lib/yahoo/chart";
import { loadCtx, type Ctx } from "@/lib/assistant/tools";
import { buildSeries } from "@/lib/assistant/historyConds";
import { isIndividualStock } from "@/lib/krx/movers";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { FlowSnapshot } from "@/lib/krx/flows";
import type { IndexSnapshot } from "@/lib/krx/snapshot";
import { FLOW_VARS, INDEX_VARS, type Bars } from "./formula";

export interface StockRef {
  code: string;
  name: string;
  market: "KOSPI" | "KOSDAQ";
}

/** epoch초 → 한국 날짜 YYYYMMDD */
const kstDd = (sec: number) => {
  const d = new Date((sec + 9 * 3600) * 1000);
  return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, "0")}${String(d.getUTCDate()).padStart(2, "0")}`;
};
/** 장 마감(15:40) 전이면 오늘 봉은 아직 덜 된 봉 */
function todayOpen(): string | null {
  const now = new Date(Date.now() + 9 * 3600 * 1000);
  const hm = now.getUTCHours() * 60 + now.getUTCMinutes();
  return hm < 15 * 60 + 40 ? kstDd(Date.now() / 1000) : null;
}

/** 최근 시세표 (종목 찾기·이름) */
export async function latestRows(): Promise<KrxDailyRow[]> {
  const ctx = await loadCtx();
  return ctx.days.at(-1)?.rows ?? [];
}

export function refOf(rows: KrxDailyRow[], code: string): StockRef | null {
  const r = rows.find((x) => x.code === code);
  return r ? { code: r.code, name: r.name, market: r.market === "KOSDAQ" ? "KOSDAQ" : "KOSPI" } : null;
}

/** 이름·코드로 종목 찾기 (개별 종목만, 거래대금 큰 순) */
export function searchRows(rows: KrxDailyRow[], q: string, limit = 8): StockRef[] {
  const s = q.replace(/\s+/g, "").toLowerCase();
  if (!s) return [];
  const hits = rows.filter((r) => isIndividualStock(r) && (r.code.startsWith(s) || r.name.replace(/\s+/g, "").toLowerCase().includes(s)));
  hits.sort((a, b) => {
    const ea = a.name.replace(/\s+/g, "").toLowerCase() === s ? 1 : 0;
    const eb = b.name.replace(/\s+/g, "").toLowerCase() === s ? 1 : 0;
    return eb - ea || (b.tradeValue ?? 0) - (a.tradeValue ?? 0);
  });
  return hits.slice(0, limit).map((r) => ({ code: r.code, name: r.name, market: r.market === "KOSDAQ" ? "KOSDAQ" : "KOSPI" }));
}

function flowMaps(flows: FlowSnapshot[], code: string) {
  const f = new Map<string, number>();
  const i = new Map<string, number>();
  const p = new Map<string, number>();
  for (const d of flows) {
    const r = d.rows.find((x) => x.code === code);
    if (!r) continue;
    if (r.foreign) f.set(d.basDd, r.foreign[0] / 1e8);
    if (r.institution) i.set(d.basDd, r.institution[0] / 1e8);
    if (r.individual) p.set(d.basDd, r.individual[0] / 1e8);
  }
  return { f, i, p };
}

async function yahooIndex(symbol: string): Promise<Map<string, number>> {
  const r = await fetchChart(symbol, "1d");
  return new Map(r.candles.filter((c) => c.close > 0).map((c) => [kstDd(c.time), c.close]));
}

/** 한 종목 5년 일봉 (식에 쓰인 이름에 따라 수급·지수를 붙임) */
export async function loadStockBars(ref: StockRef, vars: Set<string>): Promise<Bars> {
  const symbol = `${ref.code}.${ref.market === "KOSDAQ" ? "KQ" : "KS"}`;
  const chart = await fetchChart(symbol, "1d");
  const cut = todayOpen();
  const candles = chart.candles.filter((c) => c.close > 0 && c.open > 0 && kstDd(c.time) !== cut);
  const dates = candles.map((c) => kstDd(c.time));
  const bars: Bars = {
    dates,
    open: candles.map((c) => c.open),
    // 야후 봉에 가끔 고가·저가 0 이 섞임 → 시가·종가로 메움
    high: candles.map((c) => Math.max(c.high > 0 ? c.high : 0, c.open, c.close)),
    low: candles.map((c) => Math.min(c.low > 0 ? c.low : Infinity, c.open, c.close)),
    close: candles.map((c) => c.close),
    volume: candles.map((c) => c.volume),
    value: candles.map((c) => (c.close * c.volume) / 1e8),
  };
  const tasks: Promise<void>[] = [];
  if ([...vars].some((v) => FLOW_VARS.has(v))) {
    tasks.push(
      (async () => {
        const ctx = await loadCtx();
        const flows = ctx.flowsUntil ? await ctx.flowsUntil(260) : ctx.flows;
        const { f, i, p } = flowMaps(flows, ref.code);
        bars.foreign = dates.map((d) => f.get(d) ?? NaN);
        bars.inst = dates.map((d) => i.get(d) ?? NaN);
        bars.indiv = dates.map((d) => p.get(d) ?? NaN);
      })()
    );
  }
  if (vars.has("kospi") || vars.has("kospi_change")) tasks.push(yahooIndex("^KS11").then((m) => void (bars.kospi = dates.map((d) => m.get(d) ?? NaN))));
  if (vars.has("kosdaq") || vars.has("kosdaq_change")) tasks.push(yahooIndex("^KQ11").then((m) => void (bars.kosdaq = dates.map((d) => m.get(d) ?? NaN))));
  await Promise.all(tasks);
  return bars;
}

export type Universe = "all" | "KOSPI" | "KOSDAQ" | "top100" | "top300" | "codes";
export const UNIVERSE_LABEL: Record<Universe, string> = {
  all: "전 종목",
  KOSPI: "코스피 전체",
  KOSDAQ: "코스닥 전체",
  top100: "거래대금 상위 100",
  top300: "거래대금 상위 300",
  codes: "고른 종목",
};

/** 여러 종목: KRX 1년치 → 종목별 일봉 (수정주가) */
export async function loadUniverseBars(universe: Universe, codes: string[] | undefined, vars: Set<string>, options?: { ctx: Ctx; historyDays: number }): Promise<{ refs: (StockRef & { tv: number })[]; bars: Map<string, Bars> }> {
  const ctx = options?.ctx ?? await loadCtx();
  const count = options?.historyDays ?? 260;
  const days = ctx.longDays ? await ctx.longDays(count) : ctx.days;
  const last = days.at(-1)?.rows ?? [];
  let pick = last.filter(isIndividualStock);
  if (universe === "KOSPI" || universe === "KOSDAQ") pick = pick.filter((r) => r.market === universe);
  if (universe === "top100" || universe === "top300") pick = [...pick].sort((a, b) => (b.tradeValue ?? 0) - (a.tradeValue ?? 0)).slice(0, universe === "top100" ? 100 : 300);
  if (universe === "codes") {
    const want = new Set((codes ?? []).slice(0, 100));
    pick = last.filter((r) => want.has(r.code));
  }
  const refs = pick.map((r) => ({ code: r.code, name: r.name, market: (r.market === "KOSDAQ" ? "KOSDAQ" : "KOSPI") as StockRef["market"], tv: r.tradeValue ?? 0 }));
  // 비서의 전략 검증은 시가 등이 빠진 날을 종가로 채워 체결하지 않는다.
  // 필요한 값이 전부 있는 최근 연속 구간만 buildSeries에 넘긴다.
  const history = options ? days.map(d => ({ rows: d.rows.filter(r =>
    r.close > 0 && Number.isFinite(r.changePct) && r.changePct > -100 &&
    (!vars.has("open") || (r.open ?? 0) > 0) && (!vars.has("low") || (r.low ?? 0) > 0) &&
    (!vars.has("high") || (r.high ?? 0) > 0) && (!vars.has("volume") || r.volume != null) &&
    (!vars.has("value") || r.tradeValue != null)
  ) })) : days;
  const series = buildSeries(history, new Set(refs.map((r) => r.code)));
  const allDates = days.map((d) => d.basDd);

  let flows: FlowSnapshot[] = [];
  if ([...vars].some((v) => FLOW_VARS.has(v))) flows = ctx.flowsUntil ? await ctx.flowsUntil(count) : ctx.flows;
  const flowByDay = new Map(flows.map((d) => [d.basDd, new Map(d.rows.map((r) => [r.code, r]))]));
  let idx: IndexSnapshot[] = [];
  if ([...vars].some((v) => INDEX_VARS.has(v))) idx = ctx.indexDays ? await ctx.indexDays(count) : [];
  const ixOf = (fam: "KOSPI" | "KOSDAQ") => new Map(idx.map((d) => [d.basDd, d.rows.find((r) => r.family === fam && /^(코스피|코스닥)$/.test(r.name.replace(/\s+/g, "")))?.close ?? NaN]));
  const kospi = ixOf("KOSPI");
  const kosdaq = ixOf("KOSDAQ");

  const bars = new Map<string, Bars>();
  for (const r of refs) {
    const s = series.get(r.code);
    if (!s || s.A.length < 30) continue;
    const dates = allDates.slice(allDates.length - s.A.length);
    const b: Bars = { dates, open: s.o, high: s.h, low: s.l, close: s.A, volume: s.vol, value: s.tv.map((v) => v / 1e8) };
    if (flows.length) {
      const get = (d: string, k: "foreign" | "institution" | "individual") => {
        const row = flowByDay.get(d)?.get(r.code)?.[k];
        return row ? row[0] / 1e8 : NaN;
      };
      b.foreign = dates.map((d) => get(d, "foreign"));
      b.inst = dates.map((d) => get(d, "institution"));
      b.indiv = dates.map((d) => get(d, "individual"));
    }
    if (idx.length) {
      b.kospi = dates.map((d) => kospi.get(d) ?? NaN);
      b.kosdaq = dates.map((d) => kosdaq.get(d) ?? NaN);
    }
    bars.set(r.code, b);
  }
  return { refs, bars };
}

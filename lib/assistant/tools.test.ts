import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { FlowSnapshot } from "@/lib/krx/flows";
import { clampPeriod, describeToolStep, fixScreenArgs, TOOL_DECLS, TOOL_IMPL, withPriorEnd, type Ctx } from "./tools";

const row = (code: string, name: string, changePct: number, close = 10000): KrxDailyRow => ({
  market: "KOSPI", code, name, close, change: 0, changePct, sector: "", open: close, high: close, low: close, tradeValue: 5e9,
});
const dds = ["20261126", "20261127", "20261130"];
const days = dds.map((basDd, i) => ({
  basDd,
  savedAt: 0,
  rows: [row("005930", "삼성전자", [1, 2, 3][i]), row("000660", "SK하이닉스", [-1, 2, 1][i]), row("035420", "NAVER", [-1, -2, -3][i])],
}));
const flows: FlowSnapshot[] = dds.map((basDd, i) => ({
  basDd,
  savedAt: 0,
  rows: [
    { market: "KOSPI", code: "005930", name: "삼성전자", foreign: [[1e9, 1], [2e9, 1], [3e9, 1]][i] as [number, number] },
    { market: "KOSPI", code: "000660", name: "SK하이닉스", foreign: [[-1e9, 1], [1e9, 1], [1e9, 1]][i] as [number, number] },
  ],
}));
const ctx: Ctx = { days, flows, ml: { basDd: "20261130", version: "t", savedAt: 0, rows: [{ code: "005930", market: "KOSPI", p: 0.6, g: 1 }] } };
type Data = { top: { columns: string[]; rows: (string | number | null)[][] }; stats: { count: number }; history: unknown };

describe("데이터 비서 도구", () => {
  it("정확히 N일 연속 + ML 필터, 표·통계·카드", async () => {
    const r2 = (await TOOL_IMPL.find_streak_movers(ctx, { direction: "up", days: 2 })).data as Data;
    expect(r2.top.rows.map((r) => r[0])).toEqual(["SK하이닉스"]); // 삼성은 3일째라 제외
    expect(r2.history).toBeTruthy(); // 과거 성과 첨부
    const r3 = await TOOL_IMPL.find_streak_movers(ctx, { direction: "up", days: 3, ml: "top" });
    expect(r3.cards?.items.map((c) => c.name)).toEqual(["삼성전자"]);
    expect((r3.data as Data).stats.count).toBe(1);
  });

  it("만능 검색: 시가총액 조건 (억 단위, 조건 문구), 시가총액 자료 없으면 못 걸었다고 알림", async () => {
    const cap = (code: string, mktcap?: number) => ({ ...days.at(-1)!.rows.find((r) => r.code === code)!, mktcap });
    const capCtx: Ctx = { ...ctx, days: [...days.slice(0, -1), { ...days.at(-1)!, rows: [cap("005930", 5e14), cap("000660", 8e10), cap("035420", 2e11)] }] };
    const r = (await TOOL_IMPL.screen_stocks(capCtx, { minMktcapEok: 1000 })).data as Data & { conditions: string[] };
    expect(r.top.rows.map((x) => x[0]).sort()).toEqual(["NAVER", "삼성전자"]); // SK하이닉스 800억은 빠짐
    expect(r.conditions).toContain("시가총액 1,000억 이상");
    const both = (await TOOL_IMPL.screen_stocks(capCtx, { minMktcapEok: 1000, maxMktcapEok: 10000 })).data as Data & { conditions: string[] };
    expect(both.top.rows.map((x) => x[0])).toEqual(["NAVER"]);
    expect(both.conditions).toContain("시가총액 1,000억 ~ 1조");
    const none = (await TOOL_IMPL.screen_stocks(ctx, { minMktcapEok: 1000 })).data as Data & { conditions: string[]; dataNotes?: string[] };
    expect(none.dataNotes?.join(" ")).toContain("시가총액 조건은 걸지 못했어요");
    expect(TOOL_DECLS.find((d) => d.name === "screen_stocks")!.parameters.properties).toHaveProperty("minMktcapEok");
  });

  it("만능 검색: 지난 거래일 기준 (asOfDate, 휴장이면 그 전 거래일), 그날 못 구하는 조건은 오류", async () => {
    type D = Data & { conditions: string[]; basDd: string; note?: string; error?: string };
    const y = (await TOOL_IMPL.screen_stocks(ctx, { asOfDate: "2026-11-27", todayChange: "up" })).data as D;
    expect(y.top.rows.map((x) => x[0]).sort()).toEqual(["SK하이닉스", "삼성전자"]); // 11/27 등락: 삼성 +2, SK +2, NAVER -2
    expect(y.basDd).toBe("20261127");
    expect(y.conditions[0]).toBe("11/27 장 기준 (지난 거래일)");
    expect(y.note).toContain("'오늘'은 11/27 장");
    const weekend = (await TOOL_IMPL.screen_stocks(ctx, { asOfDate: "2026-11-29", todayChange: "down" })).data as D;
    expect(weekend.basDd).toBe("20261127"); // 일요일 → 그 전 거래일
    expect((weekend as D & { closed?: string }).closed).toBe("11/29(일)는 휴장일(주말)이라 바로 전 거래일 11/27 장 기준으로 찾았어요.");
    expect((y as D & { closed?: string }).closed).toBeUndefined();
    expect(weekend.top.rows.map((x) => x[0])).toEqual(["NAVER"]);
    const same = (await TOOL_IMPL.screen_stocks(ctx, { asOfDate: "2026-11-30", todayChange: "up" })).data as D;
    expect(same.basDd).toBe("20261130");
    expect(same.conditions[0]).not.toContain("지난 거래일");
    const blocked = (await TOOL_IMPL.screen_stocks(ctx, { asOfDate: "2026-11-27", aboveMa: 20, ml: "top" })).data as D;
    expect(blocked.error).toContain("이평선·ML 등급 조건을 쓸 수 없어요");
  });

  it("만능 검색: 가격 3일 연속 상승 AND 외국인 3일 연속 순매수", async () => {
    const r = (await TOOL_IMPL.screen_stocks(ctx, { priceDirection: "up", priceDays: 3, investor: "foreign", investorSide: "buy", investorDays: 3 })).data as Data;
    expect(r.top.rows.map((x) => x[0])).toEqual(["삼성전자"]);
  });

  it("수급 방향이 빠져도 조건을 버리지 않음 — 기본 순매수 (2026-12-15: 6개 → 600개로 조건이 빠지던 것)", async () => {
    const withSide = (await TOOL_IMPL.screen_stocks(ctx, { priceDirection: "up", priceDays: 3, investor: "foreign", investorSide: "buy", investorDays: 3 })).data as Data & { conditions: string[] };
    const noSide = (await TOOL_IMPL.screen_stocks(ctx, { priceDirection: "up", priceDays: 3, investor: "foreign", investorDays: 3 })).data as Data & { conditions: string[] };
    expect(noSide.top.rows.map((x) => x[0])).toEqual(withSide.top.rows.map((x) => x[0]));
    expect(noSide.conditions.join(" ")).toContain("3일 연속 순매수");
    const sell = (await TOOL_IMPL.screen_stocks(ctx, { investor: "foreign", investorSide: "sell", investorDays: 3 })).data as Data & { conditions: string[] };
    expect(sell.conditions.join(" ")).toContain("순매도");
    const noDays = (await TOOL_IMPL.screen_stocks(ctx, { investor: "foreign" })).data as Data & { conditions: string[] };
    expect(noDays.conditions).toEqual(["오늘 외국인 순매수"]); // 일수가 없으면 그날 하루 (2026-12-26, 예전엔 2일 연속)
  });

  it("종목 깊이 보기: 이름 일부로 찾고 연속일수·수급 표를 준다", async () => {
    const d = (await TOOL_IMPL.get_stock(ctx, { query: "하이닉스" })).data as { name: string; priceStreak: number; investorStreak: Record<string, number> };
    expect(d.name).toBe("SK하이닉스");
    expect(d.priceStreak).toBe(2);
    expect(d.investorStreak.외국인).toBe(2);
    expect(((await TOOL_IMPL.get_stock(ctx, { query: "없는종목" })).data as { error?: string }).error).toBeTruthy();
  });

  it("표는 최대 20행, 통계는 전체 기준", async () => {
    const many: Ctx = { ...ctx, days: ctx.days.map((d) => ({ ...d, rows: Array.from({ length: 60 }, (_, i) => row(String(100000 + i), `종목${i}`, -1)) })) };
    const d = (await TOOL_IMPL.find_streak_movers(many, { direction: "down", days: 3, limit: 999 })).data as Data;
    expect(d.top.rows).toHaveLength(20);
    expect(d.stats.count).toBe(60);
  });

  it("기간 수익률: 등락률을 이어 곱하고, 기간 중 상장·거래대금 미달 종목은 뺀다", async () => {
    const dd8 = ["20261120", "20261123", "20261124", "20261125", "20261126", "20261127", "20261130", "20261201"];
    const long = dd8.map((basDd, i) => ({
      basDd,
      savedAt: 0,
      rows: [
        row("111111", "꾸준상승", i === 0 ? 0 : 10),
        // 액면분할: 종가는 1/5로 떨어져도 등락률은 0 → 수익률 왜곡 없음
        { ...row("222222", "분할종목", i === 0 ? 0 : 1, i < 4 ? 50000 : 10000) },
        ...(i >= 3 ? [row("333333", "신규상장", 30)] : []),
        { ...row("444444", "거래적음", 20), tradeValue: 1e8 },
      ],
    }));
    const lctx: Ctx = { ...ctx, days: long.slice(-6), longDays: async (n = 30) => long.slice(-n) };
    const d = (await TOOL_IMPL.rank_period_returns(lctx, { days: 7, minAvgTradeValueEok: 10 })).data as Data & { stats: { allStocksMedianPeriodPct: number } };
    expect(d.top.rows.map((r) => r[0])).toEqual(["꾸준상승", "분할종목"]); // 신규상장 제외, 거래적음(평균 1억) 제외
    expect(d.top.rows[0][3]).toBeCloseTo((1.1 ** 7 - 1) * 100, 0); // +94.9%
    expect(d.top.rows[1][3]).toBeCloseTo((1.01 ** 7 - 1) * 100, 0); // 분할로 종가가 떨어져도 +7.2%
    const down = (await TOOL_IMPL.rank_period_returns(lctx, { days: 7, direction: "down" })).data as Data;
    expect(down.top.rows[0][0]).toBe("분할종목");
  });

  it("생각 과정: 조회를 사람이 읽는 조건 → 결과 한 줄로", async () => {
    const args = { direction: "up", days: 3 };
    const step = describeToolStep("find_streak_movers", args, (await TOOL_IMPL.find_streak_movers(ctx, args)).data);
    expect(step.title).toBe("연속 상승·하락 종목 찾기");
    expect(step.detail).toContain("정확히 3거래일 연속 상승");
    expect(step.detail).toContain("11월 30일 마감 기준");
    expect(step.result).toContain("1종목");
    expect(step.result).toContain("맨 위 삼성전자");
    const s2 = describeToolStep("get_stock", { query: "하이닉스" }, (await TOOL_IMPL.get_stock(ctx, { query: "하이닉스" })).data);
    expect(s2.result).toContain("SK하이닉스 찾음");
  });

  it("만능 검색: 외국인 3일 연속 순매수 AND 7거래일 수익률 10% 이상을 한 번에, 기간 수익률 순", async () => {
    const dd8 = ["20261120", "20261123", "20261124", "20261125", "20261126", "20261127", "20261130", "20261201"];
    const long = dd8.map((basDd, i) => ({
      basDd,
      savedAt: 0,
      rows: [row("005930", "삼성전자", i === 0 ? 0 : 5), row("000660", "SK하이닉스", i === 0 ? 0 : 1), row("035420", "NAVER", i === 0 ? 0 : 3)],
    }));
    // 외국인: 삼성·NAVER 3일 연속 순매수, 하이닉스는 2일
    const f3 = long.slice(-3).map((d, i) => ({
      basDd: d.basDd,
      savedAt: 0,
      rows: [
        { market: "KOSPI" as const, code: "005930", name: "삼성전자", foreign: [1e9, 1] as [number, number] },
        { market: "KOSPI" as const, code: "000660", name: "SK하이닉스", foreign: [i === 0 ? -1e9 : 1e9, 1] as [number, number] },
        { market: "KOSPI" as const, code: "035420", name: "NAVER", foreign: [3e9, 1] as [number, number] },
      ],
    }));
    const sctx: Ctx = { ...ctx, days: long.slice(-6), flows: f3, longDays: async (n = 30) => long.slice(-n) };
    const r = (await TOOL_IMPL.screen_stocks(sctx, {
      investor: "foreign", investorSide: "buy", investorDays: 3, periodDays: 7, minPeriodReturnPct: 10, sortBy: "periodDesc",
    })).data as Data & { conditions: string[] };
    expect(r.top.rows.map((x) => x[0])).toEqual(["삼성전자", "NAVER"]); // 하이닉스: 수급 2일 + 수익률 7%로 제외
    expect(r.top.columns).toContain("기간수익률%");
    expect(r.conditions.join(" ")).toContain("수익률 10% 이상");
    const byNet = (await TOOL_IMPL.screen_stocks(sctx, { investor: "foreign", investorSide: "buy", investorDays: 3, sortBy: "investorNet" })).data as Data;
    expect(byNet.top.rows[0][0]).toBe("NAVER"); // 누적 순매수 90억 > 30억
  });

  it("기간 수익률: 달력 기간(fromDate~toDate)은 시작 전날 종가 대비, 끝날 시세 기준", async () => {
    const dd8 = ["20261120", "20261123", "20261124", "20261125", "20261126", "20261127", "20261130", "20261201"];
    const long = dd8.map((basDd, i) => ({ basDd, savedAt: 0, rows: [row("111111", "꾸준상승", i === 0 ? 0 : 10, 1000 + i)] }));
    const lctx: Ctx = { ...ctx, days: long.slice(-6), longDays: async (n = 30) => long.slice(-n) };
    const d = (await TOOL_IMPL.rank_period_returns(lctx, { fromDate: "2026-11-24", toDate: "2026-11-27" })).data as Data & { conditions: string[] };
    expect(d.top.rows[0][3]).toBeCloseTo((1.1 ** 4 - 1) * 100, 0); // 11/24~11/27 4거래일 (기준: 11/23 종가)
    expect(d.top.rows[0][2]).toBe(1005); // 기간 끝(11/27) 종가
    expect(d.conditions[0]).toContain("2026-11-23 종가 → 2026-11-27 종가 (4거래일)");
    expect(d.conditions.join(" ")).toContain("(기본 조건)"); // 거래대금 기본 조건 표시
  });

  it("도구 선언과 구현 이름이 일치", () => {
    expect(TOOL_DECLS.map((d) => d.name).sort()).toEqual(Object.keys(TOOL_IMPL).sort());
  });

  it("Gemini 규칙: enum은 문자열(STRING) 매개변수에만, 값도 문자열", () => {
    const bad: string[] = [];
    const walk = (node: unknown, path: string) => {
      if (!node || typeof node !== "object") return;
      const n = node as Record<string, unknown>;
      if (Array.isArray(n.enum) && (n.type !== "STRING" || n.enum.some((v) => typeof v !== "string"))) bad.push(path);
      for (const [k, v] of Object.entries(n)) walk(v, `${path}.${k}`);
    };
    TOOL_DECLS.forEach((d) => walk(d, d.name));
    expect(bad).toEqual([]);
  });
});

describe("모순된 검색 조건 바로잡기 (2026-12-10 기록)", () => {
  it("'3일 연속 떨어지다가 오늘 5% 넘게' → 어제까지 3일 연속 하락 + 오늘 조건", () => {
    expect(fixScreenArgs({ priceDirection: "down", priceDays: 3, todayChange: "up", minTodayChangePct: 5 })).toEqual({ todayChange: "up", minTodayChangePct: 5, priorDownStreak: 3 });
    expect(fixScreenArgs({ priceDirection: "down", priceDays: 3, minTodayChangePct: 5 })).toEqual({ minTodayChangePct: 5, priorDownStreak: 3 });
    expect(fixScreenArgs({ priceDirection: "up", priceDays: 2, todayChange: "down" })).toEqual({ todayChange: "down", priorUpStreak: 2 });
  });
  it("모순이 없으면 그대로", () => {
    const a = { priceDirection: "up", priceDays: 2, minTodayChangePct: 3, maxTodayChangePct: 10 };
    expect(fixScreenArgs(a)).toBe(a);
    const b = { priceDirection: "down", priceDays: 3 };
    expect(fixScreenArgs(b)).toBe(b);
  });
});

describe("기간 일수 (2026-12-12: '2일 동안'이 5일로 계산되던 것)", () => {
  it("1~250일 그대로, 없으면 기본값", () => {
    expect(clampPeriod(2)).toBe(2);
    expect(clampPeriod(1)).toBe(1);
    expect(clampPeriod(0, 20)).toBe(20);
    expect(clampPeriod(999)).toBe(250);
  });
});

// ── 고정 데이터 회귀 시험 (AI 없이 검색 엔진 결과·순서·안내) — 2026-12-12 검토 ──
describe("검색 엔진 회귀 (고정 데이터)", () => {
  const names = (r: Awaited<ReturnType<(typeof TOOL_IMPL)["screen_stocks"]>>) => r.cards?.items.map((c) => c.name);
  it("외국인 순매수 금액 큰 순: 30억 → 10억", async () => {
    const r = await TOOL_IMPL.screen_stocks(ctx, { minForeignNetEok: 5, sortBy: "investorNet" });
    expect(names(r)).toEqual(["삼성전자", "SK하이닉스"]);
  });
  it("수급이 시세보다 늦으면 결과 대신 안내 (어제 수급을 오늘로 쓰지 않음)", async () => {
    const late: Ctx = { ...ctx, flows: flows.slice(0, 2) };
    const r = await TOOL_IMPL.screen_stocks(late, { minForeignNetEok: 5 });
    expect(r.cards).toBeUndefined();
    expect((r.data as { error: string }).error).toContain("수급 자료가 11/27까지만 있어서 11/30 기준으로");
    const s2 = await TOOL_IMPL.screen_stocks(late, { investor: "foreign", investorSide: "buy", investorDays: 2 });
    expect((s2.data as { error: string }).error).toContain("11/27까지만");
  });
  it("ML 등급이 아직 없으면 0개 대신 안내", async () => {
    const noMl: Ctx = { ...ctx, ml: { ...ctx.ml!, basDd: "20261127" } };
    const r = await TOOL_IMPL.screen_stocks(noMl, { ml: "top" });
    expect((r.data as { error: string }).error).toContain("11/30 ML 등급이 아직 계산되지 않아서");
    expect((await TOOL_IMPL.find_streak_movers(noMl, { direction: "up", days: 3, ml: "top" })).cards).toBeUndefined();
  });
  it("기간 2일은 정말 2거래일로 (카드 제목에 실제 기간)", async () => {
    const r = await TOOL_IMPL.screen_stocks(ctx, { periodDays: 2, minPeriodReturnPct: 0 });
    expect(r.cards?.title).toContain("(2거래일)");
  });
  it("종목 상세 수익률은 수정 종가로 (1→5 분할에도 0%)", async () => {
    const split = ["20261126", "20261127", "20261130"].map((basDd, i) => ({ basDd, savedAt: 0, rows: [row("111111", "분할주", 0, [50_000, 50_000, 10_000][i])] }));
    const extra = Array.from({ length: 22 }, (_, i) => ({ basDd: `202610${String(i + 1).padStart(2, "0")}`, savedAt: 0, rows: [row("111111", "분할주", 0, 50_000)] }));
    const c2: Ctx = { days: [...extra, ...split], flows: [], ml: null };
    const d = (await TOOL_IMPL.get_stock(c2, { query: "분할주" })).data as { returns: Record<string, number | null> };
    expect(d.returns["5일%"]).toBe(0);
    expect(d.returns["20일%"]).toBe(0);
    // 최근 장중 최고·최저가도 지금 가격 단위로 (2026-12-14 '20거래일 중 최저가')
    const hl = (d as unknown as { recentHighLow: Record<string, { 최저가: number; 최고가: number } | null> }).recentHighLow;
    expect(hl["20거래일"]).toMatchObject({ 최저가: 10_000, 최고가: 10_000 });
  });
});

describe("2026-12-14 아버지 기록", () => {
  it("오늘 등락에 최소만 주면 '5% 이상' ('5% ~ …%'로 나오던 것)", async () => {
    const r = (await TOOL_IMPL.screen_stocks(ctx, { minTodayChangePct: 2 })).data as { conditions: string[] };
    expect(r.conditions).toContain("오늘 등락 2% 이상");
    const r2 = (await TOOL_IMPL.screen_stocks(ctx, { maxTodayChangePct: -1 })).data as { conditions: string[] };
    expect(r2.conditions).toContain("오늘 등락 -1% 이하");
  });
  it("'N일 하락 후 M일 연속 상승'에 앞 구간 끝을 안 주면 채움", () => {
    expect(withPriorEnd({ priorDays: 20, maxPriorReturnPct: -20, priceDirection: "up", priceDays: 3 })).toMatchObject({ priorEndDaysAgo: 3 });
    expect(withPriorEnd({ priorDays: 12, maxPriorReturnPct: 0, changeSeq: "상상" })).toMatchObject({ priorEndDaysAgo: 2 });
    const today = { priorDays: 5, maxPriorReturnPct: -20, minTodayChangePct: 5 };
    expect(withPriorEnd(today)).toBe(today); // 오늘 하루면 그대로 (어제까지)
    const mixed = { priorDays: 5, maxPriorReturnPct: -5, changeSeq: "하상" };
    expect(withPriorEnd(mixed)).toBe(mixed);
    const given = { priorDays: 5, priorEndDaysAgo: 1, changeSeq: "상상" };
    expect(withPriorEnd(given)).toBe(given);
  });
});

describe("차트 모양 찾기 도구 (2026-12-14)", () => {
  const bar = (code: string, name: string, o: number, h: number, l: number, c: number, prev: number): KrxDailyRow => ({
    market: code.startsWith("1") ? "KOSDAQ" : "KOSPI", code, name, close: c, change: c - prev, changePct: ((c / prev) - 1) * 100, sector: "", open: o, high: h, low: l, tradeValue: 3e9,
  });
  // 오래된 → 오늘. A: 음 음 양 (크게), B: 음 음 양 (작게, 모양 다름), C: 양 양 양
  const series: Record<string, [number, number, number, number][]> = {
    "005930": [[100, 101, 99, 100], [100, 101, 90, 92], [92, 93, 85, 86], [86, 99, 85, 98]],
    "000660": [[100, 101, 99, 100], [100, 100.5, 99, 99.2], [99.2, 99.5, 98.5, 98.8], [98.8, 104, 98.6, 103.5]],
    "100100": [[100, 101, 99, 100], [100, 103, 99.5, 102], [102, 105, 101.5, 104], [104, 107, 103.5, 106]],
  };
  const names: Record<string, string> = { "005930": "에이", "000660": "비", "100100": "씨" };
  const mdays = ["20261209", "20261210", "20261211", "20261214"].map((basDd, i) => ({
    basDd,
    savedAt: 0,
    rows: Object.entries(series).map(([code, b]) => bar(code, names[code], ...b[i], i ? b[i - 1][3] : b[i][0])),
  }));
  const mctx: Ctx = { days: mdays, flows: [], ml: null };
  // 에이의 마지막 3봉을 사진처럼 (최저 85 ~ 최고 101 → 0~100)
  const pattern = "음:94,100,31,44 음:44,50,0,6 양:6,88,0,81";

  it("명시한 색 차이 0개는 그대로, 자료 부족·누락은 0건과 구분", async () => {
    const strict = await TOOL_IMPL.match_candles(mctx, { pattern: "음:100,100,60,70 음:70,75,30,40 음:40,45,0,10", allowMiss: 0 });
    expect(strict.data).toMatchObject({ count: 0 });
    for (const days of [mdays.slice(-2), [mdays[0], mdays[1], mdays[3]]]) {
      const r = await TOOL_IMPL.match_candles({ ...mctx, days }, { pattern });
      expect(r.data).toHaveProperty("error");
      expect(r.data).not.toHaveProperty("count");
    }
    expect((await TOOL_IMPL.match_candles(mctx, { pattern, last: 5 })).data).toHaveProperty("error");
  });

  it("카드 전체를 검색 가능하게 하고 명시적인 상위 개수만 제한", async () => {
    const days = mdays.map(d => ({ ...d, rows: Array.from({ length: 83 }, (_, i) => ({ ...d.rows.find(r => r.code === "005930")!, code: String(100000 + i) })) }));
    const all = await TOOL_IMPL.match_candles({ ...mctx, days }, { pattern });
    expect(all.cards?.items).toHaveLength(83);
    expect((await TOOL_IMPL.match_candles({ ...mctx, days }, { pattern, limit: 2 })).cards?.items).toHaveLength(2);
  });

  it("판독 경로와 이전 구간의 변동 폭이 같은 모양의 점수를 바꾸지 않는다", async () => {
    for (const last of [2, 3]) {
      const normal = await TOOL_IMPL.match_candles(mctx, { pattern, last });
      const priced = await TOOL_IMPL.match_candles(mctx, { pattern, last, rangePct: 200 });
      expect(priced.cards?.items).toEqual(normal.cards?.items);
    }
  });

  it("사진 조건과 당일 등락·거래대금·수급을 겹치고, 날짜가 다른 수급은 거절한다", async () => {
    const args = { pattern, buyer: "foreign", todayChange: "up", minTradeValueEok: 10, minSimilarity: 90 };
    const withFlows = { ...mctx, flows: flows.map((d, i) => ({ ...d, basDd: mdays[i + 1].basDd })) };
    expect((await TOOL_IMPL.match_candles(withFlows, args)).cards?.items.map(r => r.code)).toEqual(["005930"]);
    expect((await TOOL_IMPL.match_candles(withFlows, { ...args, minTradeValueEok: 40 })).data).toMatchObject({ count: 0 });
    expect((await TOOL_IMPL.match_candles({ ...mctx, flows }, args)).data).toHaveProperty("error");
    expect((await TOOL_IMPL.match_candles(mctx, { pattern, aboveMa: 20 })).data).toHaveProperty("error");
  });

  it("같은 색 순서 중 닮은 순, 카드에 맞춘 구간 봉과 읽은 모양", async () => {
    const r = await TOOL_IMPL.match_candles(mctx, { pattern });
    const d = r.data as { count: number; conditions: string[]; pattern: string; top: { rows: (string | number)[][] } };
    expect(d.count).toBe(2);
    expect(d.top.rows.map((x) => x[0])).toEqual(["에이", "비"]);
    expect(Number(d.top.rows[0][1])).toBeGreaterThan(95);
    expect(d.conditions[0]).toBe("봉 3개 모양 (음봉 → 음봉 → 양봉, 마지막이 오늘)");
    expect(r.cards?.pattern).toHaveLength(3);
    expect(r.cards?.items[0].bars).toHaveLength(3);
    expect(r.cards?.items[0].sub).toMatch(/^닮음 \d+(\.\d)?% · 오늘 \+/);
  });

  it("마지막 N개·색 고치기·시장·닮음 % 최소", async () => {
    const two = (await TOOL_IMPL.match_candles(mctx, { pattern, last: 2 })).data as { conditions: string[] };
    expect(two.conditions[0]).toContain("봉 2개 모양 (음봉 → 양봉");
    const allUp = (await TOOL_IMPL.match_candles(mctx, { pattern, colors: "양양양" })).data as { top: { rows: string[][] } };
    expect(allUp.top.rows.map((x) => x[0])).toEqual(["씨"]);
    const kq = (await TOOL_IMPL.match_candles(mctx, { pattern, colors: "양양양", market: "KOSPI" })).data as { count: number };
    expect(kq.count).toBe(0);
    const strict = (await TOOL_IMPL.match_candles(mctx, { pattern, minSimilarity: 95 })).data as { count: number };
    expect(strict.count).toBe(1);
  });

  it("색이 딱 맞는 종목이 없으면 1개 다른 것까지 넓히고 알림, 모양이 없으면 안내", async () => {
    const r = (await TOOL_IMPL.match_candles(mctx, { pattern: "음:100,100,60,70 음:70,75,30,40 음:40,45,0,10" })).data as { count: number; note?: string; conditions: string[] }; // 에이·비는 마지막 하나만 다름
    expect(r.count).toBeGreaterThan(0);
    expect(r.note).toContain("1개까지");
    expect(r.conditions).toContain("봉 색 1개까지 달라도 (딱 맞는 종목이 없어 넓힘)");
    const bad = (await TOOL_IMPL.match_candles(mctx, { pattern: "음음양" })).data as { error: string };
    expect(bad.error).toContain("봉 모양이 없어요");
  });
});


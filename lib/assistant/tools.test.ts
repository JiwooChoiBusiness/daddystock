import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { FlowSnapshot } from "@/lib/krx/flows";
import { TOOL_DECLS, TOOL_IMPL, type Ctx } from "./tools";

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

  it("만능 검색: 가격 3일 연속 상승 AND 외국인 3일 연속 순매수", async () => {
    const r = (await TOOL_IMPL.screen_stocks(ctx, { priceDirection: "up", priceDays: 3, investor: "foreign", investorSide: "buy", investorDays: 3 })).data as Data;
    expect(r.top.rows.map((x) => x[0])).toEqual(["삼성전자"]);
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

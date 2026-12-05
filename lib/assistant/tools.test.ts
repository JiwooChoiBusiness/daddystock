import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { TOOL_DECLS, TOOL_IMPL } from "./tools";

const row = (code: string, name: string, changePct: number, close = 10000): KrxDailyRow => ({
  market: "KOSPI", code, name, close, change: 0, changePct, sector: "", open: close, high: close, low: close, tradeValue: 5e9,
});
const days = ["20261126", "20261127", "20261130"].map((basDd, i) => ({
  basDd,
  savedAt: 0,
  rows: [row("005930", "삼성전자", [1, 2, 3][i]), row("000660", "SK하이닉스", [-1, 2, 1][i]), row("035420", "NAVER", [-1, -2, -3][i])],
}));
const ctx = { days, flows: [], ml: { basDd: "20261130", version: "t", savedAt: 0, rows: [{ code: "005930", market: "KOSPI" as const, p: 0.6, g: 1 as const }] } };

describe("데이터 비서 도구", () => {
  it("정확히 N일 연속 + ML 필터, 카드와 요약을 같이 돌려준다", () => {
    const r2 = TOOL_IMPL.find_streak_movers(ctx, { direction: "up", days: 2 });
    expect((r2.data as { items: { name: string }[] }).items.map((i) => i.name)).toEqual(["SK하이닉스"]); // 삼성은 3일째라 제외
    const r3 = TOOL_IMPL.find_streak_movers(ctx, { direction: "up", days: 3, ml: "top" });
    expect(r3.cards?.items.map((c) => c.name)).toEqual(["삼성전자"]);
    expect(r3.cards?.items[0].sub).toContain("ML 상위");
  });

  it("종목 조회는 이름 일부·코드로 찾고 최근 등락을 준다", () => {
    const r = TOOL_IMPL.get_stock(ctx, { query: "하이닉스" });
    const d = r.data as { name: string; recentDays: unknown[] };
    expect(d.name).toBe("SK하이닉스");
    expect(d.recentDays).toHaveLength(3);
    expect((TOOL_IMPL.get_stock(ctx, { query: "없는종목" }).data as { error?: string }).error).toBeTruthy();
  });

  it("결과는 최대 20개로 잘려 토큰이 커지지 않는다", () => {
    const many = { ...ctx, days: ctx.days.map((d) => ({ ...d, rows: Array.from({ length: 60 }, (_, i) => row(String(100000 + i), `종목${i}`, -1)) })) };
    const r = TOOL_IMPL.find_streak_movers(many, { direction: "down", days: 3, limit: 999 });
    expect((r.data as { items: unknown[]; total: number }).items).toHaveLength(20);
    expect((r.data as { total: number }).total).toBe(60);
  });

  it("도구 선언과 구현 이름이 일치", () => {
    expect(TOOL_DECLS.map((d) => d.name).sort()).toEqual(Object.keys(TOOL_IMPL).sort());
  });
});

import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { realized, scoreOneDay, summarize } from "./scorecard";

const row = (code: string, o: Partial<KrxDailyRow>): KrxDailyRow => ({ market: "KOSPI", code, name: code, close: 100, change: 0, changePct: 0, sector: "", open: 100, ...o });

describe("ML 성적표", () => {
  it("D+1 시가 → D+5 종가 (등락률 연결)", () => {
    const next = [new Map([["A", row("A", { open: 100, close: 110 })]]), ...[1, 2, 3, 4].map(() => new Map([["A", row("A", { changePct: 10 })]]))];
    expect(realized("A", next)).toBeCloseTo(1.1 * 1.1 ** 4 - 1);
    expect(realized("B", next)).toBeNull();
  });
  it("점수 높은 10%가 실제로 나았으면 상위 초과수익이 양수", () => {
    const codes = Array.from({ length: 100 }, (_, i) => `C${i}`);
    const snap = { basDd: "20261201", version: "x", savedAt: 0, rows: codes.map((c, i) => ({ code: c, market: "KOSPI" as const, p: i / 100, g: 0 as const, p2: (100 - i) / 100, e: 0.5 })) };
    const next = [new Map(codes.map((c, i) => [c, row(c, { open: 100, close: 100 + i })])), ...[1, 2, 3, 4].map(() => new Map(codes.map((c) => [c, row(c, {})])))];
    const s = scoreOneDay(snap, next)!;
    expect(s.models.ml1!.top).toBeGreaterThan(0);
    expect(s.models.ml2!.top).toBeLessThan(0);
    expect(summarize([s]).ml1!.days).toBe(1);
  });
});

import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import { buildLevelsMessage, findLevelHits } from "./levels";

const row = (code: string, name: string, close: number, high: number, low: number): KrxDailyRow => ({ market: "KOSPI", code, name, close, change: 0, changePct: 0, sector: "", high, low, open: close });
const rows = new Map([
  ["005930", row("005930", "삼성전자", 201000, 204500, 198000)],
  ["006800", row("006800", "미래에셋증권", 23100, 24000, 22900)],
]);

describe("목표가·손절가 도달", () => {
  it("장중 고가가 목표가 이상이면 도달, 저가가 손절가 이하면 이탈", () => {
    const hits = findLevelHits({ "005930.KS": { target: 204050, stop: 180000 }, "006800.KS": { target: 30000, stop: 23000 }, "AAPL": { target: 1 } }, rows, {});
    expect(hits.map((h) => `${h.name}:${h.kind}`)).toEqual(["삼성전자:target", "미래에셋증권:stop"]);
  });
  it("같은 가격으로 이미 알렸으면 다시 안 알림, 가격을 바꾸면 다시", () => {
    expect(findLevelHits({ "005930.KS": { target: 204050 } }, rows, { "005930.KS": { t: 204050 } })).toHaveLength(0);
    expect(findLevelHits({ "005930.KS": { target: 204000 } }, rows, { "005930.KS": { t: 204050 } })).toHaveLength(1);
  });
  it("메시지는 200자 안, 넘치면 '외 N개'", () => {
    const hits = findLevelHits({ "005930.KS": { target: 204050 }, "006800.KS": { stop: 23000 } }, rows, {});
    const m = buildLevelsMessage("20261209", hits);
    expect(m).toContain("[12/9 목표가·손절가 알림]");
    expect(m).toContain("🎯 삼성전자 목표가 204,050 도달 (고가 204,500, 종가 201,000)");
    expect(m).toContain("⚠️ 미래에셋증권 손절가 23,000 이탈");
    const many = Array.from({ length: 10 }, () => hits[0]);
    const long = buildLevelsMessage("20261209", many);
    expect(long.length).toBeLessThanOrEqual(200);
    expect(long).toMatch(/외 \d+개$/);
  });
});

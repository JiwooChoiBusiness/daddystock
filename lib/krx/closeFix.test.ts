import { describe, expect, it } from "vitest";
import { applyCloses, parseSpark } from "./closeFix";
import type { KrxDailyRow } from "./openapi";

const t = (kst: string) => Math.floor(Date.parse(`${kst}+09:00`) / 1000);

describe("저녁 종가 바로잡기", () => {
  it("spark: 그날 15:30 이후 체결만", () => {
    const body = {
      "005930.KS": { symbol: "005930.KS", timestamp: [t("2026-12-07T15:30:28")], close: [185500] },
      "000660.KS": { symbol: "000660.KS", timestamp: [t("2026-12-04T15:30:09")], close: [1253000] }, // 전날 값
      "035420.KS": { symbol: "035420.KS", timestamp: [t("2026-12-07T14:10:00")], close: [161000] }, // 장중
      "373220.KS": { symbol: "373220.KS", timestamp: [t("2026-12-07T15:30:26")], close: [null] },
    };
    expect([...parseSpark(body, "20261207")]).toEqual([["005930", 185500]]);
  });

  it("다른 종목만 고치고 대비·등락률 다시 계산", () => {
    const row: KrxDailyRow = { market: "KOSPI", code: "005930", name: "삼성전자", close: 186400, change: -2400, changePct: -1.27, sector: "", open: 193000, high: 193700, low: 183100 };
    const same: KrxDailyRow = { ...row, code: "000660", close: 1000, change: 10, changePct: 1.01 };
    const { rows, fixed } = applyCloses([row, same], new Map([["005930", 185500], ["000660", 1000]]));
    expect(fixed).toBe(1);
    expect(rows[0]).toMatchObject({ close: 185500, change: -3300, changePct: -1.75 });
    expect(rows[1]).toBe(same);
  });

  it("고가·저가 밖이면 믿지 않음", () => {
    const row: KrxDailyRow = { market: "KOSPI", code: "005930", name: "x", close: 100, change: 0, changePct: 0, sector: "", high: 110, low: 90 };
    expect(applyCloses([row], new Map([["005930", 200]])).fixed).toBe(0);
  });
});

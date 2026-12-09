import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { FlowSnapshot } from "@/lib/krx/flows";
import { buildStockInfo } from "./info";

const row: KrxDailyRow & { basDd: string } = {
  basDd: "20261209", market: "KOSPI", code: "006800", name: "미래에셋증권", close: 23100, change: 450, changePct: 1.99, sector: "", mktcap: 12_400_000_000_000,
};
const day = (dd: string, f: number, i: number, p: number): FlowSnapshot => ({
  basDd: dd, savedAt: 0, rows: [{ market: "KOSPI", code: "006800", name: "미래에셋증권", foreign: [f * 1e8, 0], institution: [i * 1e8, 0], individual: [p * 1e8, 0] }],
});

describe("종목 정보", () => {
  it("수급: 오늘·5일·20일 합계(억원)와 연속 일수, 시세 기준일 뒤 수급은 제외", () => {
    const flows = Array.from({ length: 21 }, (_, k) => day(`202611${String(10 + k).padStart(2, "0")}`, k >= 18 ? 10 : -5, 1, -1));
    flows.push(day("20261210", 999, 999, 999)); // 시세보다 늦은 날 — 무시
    const info = buildStockInfo("006800", row, flows, undefined, undefined);
    expect(info.flows?.foreign).toEqual({ today: 10, d5: 10 * 3 - 5 * 2, d20: 10 * 3 - 5 * 17, streak: 3 });
    expect(info.flows?.individual.streak).toBe(-21);
    expect(info.flows?.basDd).toBe("20261130");
  });
  it("위치: 52주 범위 안 백분율, 이평선 위아래", () => {
    const info = buildStockInfo("006800", row, [], { market: "KOSPI", code: "006800", days: 250, hi52: 24350, lo52: 14820, ma20: 22000.4, ma60: 20500, ma120: 23500 }, { ind: "증권", per: 11.2, pbr: 0.98, dy: 1.3, dps: 300 });
    expect(info.position?.pct52).toBe(87);
    expect(info.position?.ma.map((m) => `${m.period}:${m.above ? "위" : "아래"}`)).toEqual(["20:위", "60:위", "120:아래"]);
    expect(info.company).toMatchObject({ industry: "증권", mktcap: 12_400_000_000_000, per: 11.2 });
    expect(info.flows).toBeNull();
  });
});

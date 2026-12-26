import { describe, expect, it } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { TurnLeg, TurnRow } from "@/lib/krx/turns";
import { carryOverSplit, staleCarry, turnTradeFloor } from "./gemini";
import { analysisContext } from "./analysisContext";
import { TOOL_IMPL, type Ctx } from "./tools";
import { Execution } from "./trace";

const DD = "20261224";
const leg = (up: boolean, ago: number, pct = 1, since = 0): TurnLeg => ({ up, ago, pct, since, dd: String(20261224 - ago) });
// 이름, 시장, 거래대금(억), OBV, MACD
const S: [string, "KOSPI" | "KOSDAQ", number, TurnLeg, TurnLeg][] = [
  ["오늘맞음", "KOSDAQ", 50, leg(true, 9), leg(true, 0, 3)],
  ["오늘급등", "KOSDAQ", 900, leg(true, 0, 14.4), leg(true, 4)],
  ["이틀전", "KOSPI", 300, leg(true, 2, 2, -4.2), leg(true, 6)],
  ["오래됨", "KOSPI", 200, leg(true, 12), leg(true, 11, 1, 20)],
  ["하나만", "KOSPI", 400, leg(false, 3), leg(true, 0, 6)],
  ["거래적음", "KOSDAQ", 3, leg(true, 1), leg(true, 0, 1)],
];
const row = (i: number): KrxDailyRow => ({ market: S[i][1], code: `${i + 1}00000`.slice(0, 6), name: S[i][0], close: 1000, change: 10, changePct: i, sector: "", tradeValue: S[i][2] * 1e8 });
const turnRows: TurnRow[] = S.map(([name, market, tv, obv, macd], i) => ({ market, name, code: row(i).code, close: 1000, changePct: i, tradeValue: tv * 1e8, obv, macd }));
const ctx = (turns?: Ctx["turns"]): Ctx => ({
  days: [{ basDd: DD, savedAt: 0, rows: S.map((_, i) => row(i)) }], flows: [], ml: null,
  turns: turns ?? (async () => ({ basDd: DD, savedAt: 0, rows: turnRows })),
});
const find = async (args: Record<string, unknown>, c = ctx()) => {
  const r = await TOOL_IMPL.screen_stocks(c, args);
  return { names: r.cards?.items.map((x) => x.name) ?? [], conds: (r.data as { conditions: string[] }).conditions, subs: r.cards?.items.map((x) => x.sub2) ?? [], data: r.data as Record<string, unknown> };
};

describe("데이터 비서: OBV·MACD 상승 전환 찾기", () => {
  it("둘 다 ▲로 오늘 맞춰진 종목을 거래대금 순으로, 탭과 같은 10억 기본 조건", async () => {
    const r = await find({ turnUp: "both" });
    expect(r.names).toEqual(["오늘급등", "오늘맞음"]);
    expect(r.conds).toEqual(["OBV·MACD 둘 다 ▲ (오늘 맞춰짐)", "오늘 거래대금 10억 이상 (기본 조건)"]);
    expect(r.subs[0]).toBe("OBV 12/24 · MACD 12/20");
    expect(r.data.turnNote).toContain("사라는 신호는 아니라고");
  });

  it("기간·맞춰진 날 등락·시장·거래대금 조건과 겹침", async () => {
    expect((await find({ turnUp: "both", turnWithinDays: 3 })).names).toEqual(["오늘급등", "이틀전", "오늘맞음"]);
    expect((await find({ turnUp: "both", turnWithinDays: 3 })).subs[1]).toBe("OBV 12/22 · MACD 12/18 · 그 뒤 -4.2%");
    expect((await find({ turnUp: "both", turnWithinDays: 0 })).names).toEqual(["오늘급등", "이틀전", "오래됨", "오늘맞음"]);
    expect((await find({ turnUp: "both", maxTurnDayPct: 5 })).names).toEqual(["오늘맞음"]);
    expect((await find({ turnUp: "both", turnWithinDays: 3, market: "KOSPI" })).names).toEqual(["이틀전"]);
    const all = await find({ turnUp: "both", minTradeValueEok: 0 });
    expect(all.names).toContain("거래적음");
    expect(all.conds).toEqual(["OBV·MACD 둘 다 ▲ (오늘 맞춰짐)"]);
    expect((await find({ turnUp: "both", minTradeValueEok: 100 })).conds[1]).toBe("오늘 거래대금 100억 이상");
  });

  it("실제 비서가 도구를 부르는 길(기록용·종합 분석용 자료 묶음)에서도 전환 자료가 전달됨", async () => {
    const run = new Execution();
    for (const c of [ctx(), analysisContext(ctx(), Date.now() + 10_000)]) {
      const r = await run.tool("screen_stocks", "찾기", c, (x) => TOOL_IMPL.screen_stocks(x, { turnUp: "both" }));
      expect(r.cards?.items.map((x) => x.name)).toEqual(["오늘급등", "오늘맞음"]);
    }
    expect(run.trace.entries[0].sources.find((s) => s.id === "turns")).toMatchObject({ from: DD, to: DD });
  });

  it("맞춰진 지 며칠째 (오늘 = 1일째)", async () => {
    const mid = await find({ turnUp: "both", turnMinDays: 2, turnWithinDays: 3 });
    expect(mid.names).toEqual(["이틀전"]);
    expect(mid.conds[0]).toBe("OBV·MACD 둘 다 ▲ (맞춰진 지 2~3일째)");
    // 끝을 안 주거나 시작보다 작게 줘도 '이상'으로
    for (const x of [{ turnMinDays: 5 }, { turnMinDays: 5, turnWithinDays: 0 }, { turnMinDays: 5, turnWithinDays: 1 }]) {
      const old = await find({ turnUp: "both", ...x });
      expect(old.names).toEqual(["오래됨"]);
      expect(old.conds[0]).toBe("OBV·MACD 둘 다 ▲ (맞춰진 지 5일째 이상)");
    }
  });

  it("MACD 하나만", async () => {
    const r = await find({ turnUp: "macd" });
    expect(r.names).toEqual(["하나만", "오늘맞음"]);
    expect(r.conds[0]).toBe("MACD ▲ (오늘 전환)");
  });

  it("자료가 없으면 0개라고 하지 않고 못 찾는다고 알림", async () => {
    const r = await TOOL_IMPL.screen_stocks(ctx(async () => null), { turnUp: "both" });
    expect((r.data as { error: string }).error).toContain("전환 자료가 없어서");
    expect((await TOOL_IMPL.screen_stocks(ctx(async () => ({ basDd: "20261223", savedAt: 0, rows: turnRows })), { turnUp: "both" })).cards).toBeUndefined();
  });

  it("한 종목: 언제 돌아섰는지", async () => {
    const r = (await TOOL_IMPL.get_stock(ctx(), { query: "이틀전" })).data as { indicatorTurns: Record<string, unknown> };
    expect(r.indicatorTurns).toEqual({ OBV: "12/22 ▲", MACD: "12/18 ▲", 둘다상승: { 맞춰진날: "12/22", "그날%": 2, "그뒤%": -4.2 } });
  });

  it("거래대금 조건을 빼 달라면 전체로", () => {
    const q = "거래대금 조건 없이 전체로 다시 찾아줘";
    expect(turnTradeFloor("screen_stocks", { turnUp: "both" }, q)).toEqual({ turnUp: "both", minTradeValueEok: 0 });
    expect(turnTradeFloor("screen_stocks", { turnUp: "both" }, "코스닥만")).toEqual({ turnUp: "both" });
    expect(turnTradeFloor("screen_stocks", { minRsi: 70 }, q)).toEqual({ minRsi: 70 });
  });

  it("이어 묻기: 전환 조건은 한 묶음으로 다니고, 새 질문에는 안 따라붙음", () => {
    const prev = { turnUp: "both", turnWithinDays: 3 };
    expect(carryOverSplit(prev, { ...prev, turnWithinDays: 5 })).toBeNull();
    expect(carryOverSplit(prev, { ...prev, market: "KOSDAQ" })!.dropped).toEqual(["turnUp", "turnWithinDays"]);
    const next = staleCarry(prev, { ...prev, ml: "top", minMktcapEok: 1000 }, "ML상위이고 시가총액 1000억 이상");
    expect(next!.args).toEqual({ ml: "top", minMktcapEok: 1000 });
    expect(next!.note).toContain("OBV·MACD 전환");
  });
});

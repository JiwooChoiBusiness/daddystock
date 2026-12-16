import { describe, expect, it, vi } from "vitest";
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { FlowSnapshot } from "@/lib/krx/flows";
import { loadMlScores, saveMlScores, type KrxSnapshot, type MlScoreSnapshot } from "@/lib/krx/snapshot";
import { beforeEntry, checkPrices, eligible, flowsReady, tradingWindow } from "./trading";
import { comparison, recentMl1, scoreOneDay } from "./scorecard";

const data = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/server/objectStore", () => ({
  storeEnabled: () => true,
  getText: async (key: string) => data.get(key) ?? null,
  getTextCached: async (key: string) => data.get(key) ?? null, // 날짜별 자료는 캐시 읽기로 (2026-12-16)
  getManyCached: async (keys: string[]) => keys.map(k => data.get(k) ?? null),
  putText: async (key: string, value: string) => data.set(key, value),
  listKeys: async (prefix: string) => [...data.keys()].filter(k => k.startsWith(prefix)),
  replaceTextIfUnchanged: async (key: string, old: string | null, value: string) => {
    if ((data.get(key) ?? null) !== old) return false;
    data.set(key, value);
    return true;
  },
}));

const end = "20261218";
const at = (when: string) => Date.parse(when + "+09:00");
const fixture = (n = 110): MlScoreSnapshot => ({
  basDd: end, version: "20261202", savedAt: at("2026-12-18T20:05"),
  inputs: { priceFrom: "20260615", flowFrom: "20260923", end, labelsThrough: "20261127", ml2Version: "20261208", priceSavedAt: 1, flowSavedAt: 1 },
  rows: Array.from({ length: n }, (_, i) => ({
    code: String(i), market: i % 2 ? "KOSPI" : "KOSDAQ", p: (n - i) / n,
    rank: i + 1, g: i < n / 10 ? 1 : i >= n * 0.9 ? -1 : 0,
    p2: 0.5, e: 0.5, rank2: n - i, rankEns: i + 1,
  })),
});
function quotes(n = 110): KrxDailyRow[] {
  return fixture(n).rows.map(({ code, market }) => ({ code, market, name: code, sector: "", open: 100, close: 100,
    change: 0, changePct: 0, volume: 1, mktcap: 1e10, tradeValue: 2e9 }));
}
const next = (n = 110) => Array.from({length: 5}, () => new Map(quotes(n).map(r => [r.code, r])));

describe("실전 예측 보존과 수집 상태", () => {
  it("시장 휴장일·주말과 다음 거래일 개장 시각", () => {
    expect(tradingWindow(end, 5)).toEqual(["20261221", "20261222", "20261223", "20261224", "20261228"]);
    expect(tradingWindow("20261225", 5)).toEqual([]);
    expect(beforeEntry(end, at("2026-12-21T08:59"))).toBe(true);
    expect(beforeEntry(end, at("2026-12-21T09:00"))).toBe(false);
    expect(eligible(fixture())).toBe(true);
    expect(eligible({ ...fixture(), inputs: undefined })).toBe(false);
    expect(eligible({ ...fixture(), inputs: { ...fixture().inputs!, labelsThrough: end } })).toBe(false);
  });
  it("첫 공개 · 개장 전 정정 · 개장 후 재계산을 분리하고 늦은 작업이 되돌리지 않는다", async () => {
    const f = fixture();
    const last = { ...f, savedAt: at("2026-12-21T08:20") };
    await saveMlScores(f);
    await saveMlScores(last);
    await saveMlScores({ ...f, savedAt: at("2026-12-18T22:10") });
    expect(await saveMlScores({ ...f, savedAt: at("2026-12-21T09:20") })).toBe("replay");
    expect(await loadMlScores(end, true)).toEqual(f);
    expect(await loadMlScores(end)).toEqual(last);
    expect(data.has("ml-replay/" + end + ".json")).toBe(true);
  });
  it("수급 0원은 유효하고 거래일·시장·주체 누락은 보류", () => {
    const days: KrxSnapshot[] = tradingWindow(end, 130, true).map(basDd => ({ basDd, rows: quotes(2), savedAt: 1 }));
    const flows: FlowSnapshot[] = days.slice(-60).map(d => ({ ...d, rows: d.rows.map(r =>
      ({ ...r, individual: [0, 0], foreign: [0, 0], institution: [0, 0] })) }));
    expect(checkPrices(days, end)).toBeNull();
    expect(checkPrices(days, "20261221")).toBe("PRICE_DATE_GAP");
    expect(flowsReady(days, flows, 60)).toBe(true);
    expect(flowsReady(days, flows.slice(0, -1), 40)).toBe(false);
    delete flows[0].rows[0].institution;
    expect(flowsReady(days, flows, 60)).toBe(false);
    expect(flowsReady(days, flows, 40)).toBe(true);
    days[6].rows.pop();
    expect(checkPrices(days, end)).toBe("PRICE_MARKET_MISSING");
  });
});

describe("채점 후보와 비교 기간 고정", () => {
  it("상위 두 종목이 빠져도 차순위 급등주를 올리지 않는다", () => {
    const m = next();
    m[0].get("0")!.open = 0;
    m[4].get("1")!.volume = 0;
    m[0].get("11")!.close = 120;
    const s = scoreOneDay(fixture(), m)!;
    expect(s.models.ml1?.top).toBeCloseTo(-0.2 / 108);
    expect(s.models.ml1?.topCount).toBe(9);
    expect(s.models.ml2?.bottomCount).toBe(9);
    expect(s.models.ens?.topCount).toBe(9);
    expect(s.excluded).toEqual({ noEntry: 1, noExit: 1, missing: 0 });
    m[2].delete("2");
    expect(scoreOneDay(fixture(), m)!.excluded.missing).toBe(1);
  });
  it("짝수 표본의 중앙값과 스냅샷 등급을 사용한다", () => {
    const f = fixture(100), m = next(100);
    f.rows.forEach((r, i) => { m[0].get(r.code)!.close = 200 - i; });
    f.rows[49].g = 1;
    f.rows[9].g = 0;
    expect(scoreOneDay(f, m)?.models.ml1?.topHit).toBe(1);
  });
  it("세 모델의 공통일만 비교하고 비용을 별도 표시", () => {
    const d = scoreOneDay(fixture(), next())!;
    const other = { ...d, basDd: "20261217", models: { ml1: d.models.ml1 } };
    const result = comparison([other, d]);
    expect(result.days).toEqual([d]);
    expect(result.summary.ml1?.topNet).toBeCloseTo(-0.0025);
    expect(result.summary.ens?.days).toBe(1);
  });
  it("최근 성적도 누락된 거래일을 건너뛰어 채우지 않는다", async () => {
    const prices = [end, ...tradingWindow(end, 6)].map(basDd => ({ basDd, rows: quotes() }));
    expect((await recentMl1(prices, [end], async () => fixture()))?.days).toBe(1);
    prices.splice(3, 1);
    expect(await recentMl1(prices, [end], async () => fixture())).toBeNull();
  });
});

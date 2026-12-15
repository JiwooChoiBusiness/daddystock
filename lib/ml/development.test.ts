import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as adminMl } from "@/app/api/admin/ml/route";
import { GET as publicGrades } from "@/app/api/ml/scores/route";
import { GET as scorecard } from "@/app/api/ml/scorecard/route";
import { analyzeMl } from "@/lib/assistant/mlAnalysis";
import { analyze } from "@/lib/assistant/analysis";
import { DEFAULTS } from "@/lib/assistant/methods";
import { Execution } from "@/lib/assistant/trace";
import * as auth from "@/lib/auth/current";
import * as store from "@/lib/krx/snapshot";
import { developmentDay } from "./development";
import { comparison, scoreOneDay, shadowReady } from "./scorecard";
import { tradingWindow } from "./trading";

const dd = "20261218";
const fixture = (): store.MlScoreSnapshot => {
  const run = { version: "rank-version", ms: 30, labelsThrough: "20261127", status: "ok" as const };
  return {
    basDd: dd, version: "current", savedAt: Date.parse("2026-12-18T20:00:00+09:00"),
    inputs: { priceFrom: "20260615", flowFrom: "20260923", end: dd, labelsThrough: "20261127", priceSavedAt: 1, flowSavedAt: 2,
      ml2Version: "seq-version", ml3: run, ml4: { ...run, version: "class-version" } },
    rows: Array.from({ length: 100 }, (_, i) => ({
      code: String(i).padStart(6, "0"), market: "KOSPI", p: (100 - i) / 100, p2: 0.5, e: 0.4,
      rank: i + 1, rank2: i + 1, rankEns: i + 1, g: i < 10 ? 1 : i >= 90 ? -1 : 0,
      rank3: 100 - i, rank4: i + 1, risk4: i + 1, c3: -1, c4: 3, c4Risk: 2,
    })),
  };
};
const quotes = (basDd: string): store.KrxSnapshot => ({
  basDd, savedAt: 1, rows: fixture().rows.map(({ code, market }, i) => ({
    name: "종목" + code, market, code, sector: "", open: 100, close: 200 - i, change: 0, changePct: 0, volume: 1,
  })),
});
const next = () => tradingWindow(dd, 5).map(d => new Map(quotes(d).rows.map(r => [r.code, r])));
const request = (query = "") => new NextRequest("http://localhost/api/admin/ml" + query);
afterEach(() => { vi.restoreAllMocks(); });

describe("관리자 ML 개발", () => {
  it("ML4의 독립 하위 명단과 모델 간 반대 판단을 구분한다", () => {
    const snap = fixture();
    const info = developmentDay(snap, quotes(dd));
    expect(info.items[0]).toMatchObject({ upper: ["ML1", "ML2", "ML4"], lower: ["ML3", "ML4"], conflict: true, both: true });
    const day = scoreOneDay(snap, next(), true)!;
    expect(day.models.ml4).toMatchObject({ upperHit: 1, lowerHit: 0, lowerInTop: 0 });
    expect(day.models.ml4!.bottom).toBeCloseTo(day.models.ml4!.top);
    expect(day.models.ml3).toMatchObject({ upperHit: 0, lowerHit: 0, lowerInTop: 1 });
    expect(day.models.ml1).toMatchObject({ upperHit: 1, lowerHit: 1, lowerInTop: 0 });
    const old = { ...day, versions: { ...day.versions, ml3: "earlier" } };
    expect(comparison([old, day], true).summary.ml3?.days).toBe(1);
    expect(comparison([old, day]).summary.ml2?.days).toBe(2);
    expect(scoreOneDay(snap, next())!.models.ml3).toBeUndefined();
  });
  it("잘못된 순위·학습 중복을 제외하고 기존 발표 성적은 유지한다", () => {
    const snap = fixture();
    snap.inputs!.ml3!.labelsThrough = dd;
    snap.rows[1].risk4 = 1;
    expect(shadowReady(snap, "ml4")).toBe(false);
    expect(shadowReady(snap, "ml3")).toBe(false);
    expect(developmentDay(snap, quotes("20261217")).items[0]).toMatchObject({ name: undefined, rank4: undefined });
    const day = scoreOneDay(snap, next(), true)!;
    expect(comparison([day], true).days).toHaveLength(0);
    expect(comparison([day]).summary.ml1?.days).toBe(1);
  });
  it("관리자 전용 응답과 기존 성적표 및 공개 등급을 구분한다", async () => {
    const admin = vi.spyOn(auth, "isAdminRequest").mockReturnValue(false);
    vi.spyOn(auth, "currentAccount").mockResolvedValue(null);
    const load = vi.spyOn(store, "loadMlScores").mockResolvedValue(fixture());
    vi.spyOn(store, "loadMlRecent").mockResolvedValue(null);
    vi.spyOn(store, "mlDates").mockResolvedValue([dd]);
    vi.spyOn(store, "priceDates").mockResolvedValue([dd, ...tradingWindow(dd, 5)]);
    vi.spyOn(store, "loadSnapshot").mockImplementation(async d => quotes(d!));
    expect((await adminMl(request())).status).toBe(403);
    expect((await scorecard(request("?view=development"))).status).toBe(403);
    expect(load).not.toHaveBeenCalled();
    admin.mockReturnValue(true);
    expect((await adminMl(request("?d=wrong"))).status).toBe(404);
    const res = await adminMl(request());
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    expect((await res.json()).day.states.ml4).toBe("완료");
    expect((await (await scorecard(request("?view=development"))).json()).summary.ml3.days).toBe(1);
    expect(Object.keys((await (await scorecard(request())).json()).summary)).toEqual(["ml1", "ml2", "ens"]);
    for (const req of [request(), request("?code=000000")]) {
      expect(await (await publicGrades(req)).text()).not.toMatch(/rank3|rank4|risk4|class-version|rank-version|seq-version/);
    }
  });
  it("종합 분석은 공개 시점이 검증된 같은 날짜의 ML1만 읽고 출처를 기록한다", async () => {
    const run = new Execution(), snap = fixture();
    const result = await analyzeMl(snap, dd, ["000000", "unknown"], run);
    expect(result.get("000000")).toEqual({ grade: "상위", model: "ML1", reason: null });
    expect(run.trace.entries[0]).toMatchObject({ name: "ml", count: 1, status: "partial", sources: [{ id: "ml", version: "current", to: dd }] });
    expect((await analyzeMl(snap, "20261217", ["000000"], run)).size).toBe(0);
    snap.savedAt = Date.parse("2026-12-21T09:01:00+09:00");
    expect((await analyzeMl(snap, dd, ["000000"], run)).size).toBe(0);
  });
  it("분석을 조율하는 함수가 ML 근거를 종목에 연결하고 비교용 모델은 전달하지 않는다", async () => {
    const run = new Execution();
    const report = await analyze({ days: [quotes(dd)], flows: [], ml: fixture() }, {
      data: { basDd: dd },
      cards: { title: "검색", items: [{ code: "000000", name: "종목", sub: "", market: "KOSPI" }] },
    }, DEFAULTS, run);
    expect(report.items[0].ml?.model).toBe("ML1");
    expect(JSON.stringify(report)).not.toMatch(/rank3|rank4|risk4|class-version|rank-version|seq-version/);
    expect(run.trace.entries.some(e => e.kind === "agent" && e.name === "ml" && e.status === "ok")).toBe(true);
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MlDevelopment from "@/components/admin/MlDevelopment";
import * as reports from "@/components/admin/useMlReport";
import { developmentDay } from "./development";
import MlChartCard from "@/components/ml/MlChartCard";
import { GET } from "@/app/api/ml/scores/route";
import { analyzeMl } from "@/lib/assistant/mlAnalysis";
import { Execution } from "@/lib/assistant/trace";
import * as store from "@/lib/krx/snapshot";
import { decide } from "./consensus";
import { challengerPicks } from "./challengers";
import { prepareOperation } from "./monitor";
import { auditDay, operation, type AuditDay } from "./operations";
import { modelKey, publishedGrades } from "./orchestrator";
import { trendCheck, verdict } from "./policy";
import { scoreOneDay } from "./scorecard";
import { tradingWindow } from "./trading";

const dd = "20261218";
const calendar = tradingWindow(dd, 66, true);
const market = { version: 1, trend: "up", highVol: false, return20: .06, vol20: .01, cutoff: .02 } as const;
function fixture(date = dd): store.MlScoreSnapshot {
  const savedAt = Date.parse(date.replace(/^(....)(..)(..)$/, "$1-$2-$3") + "T20:00:00+09:00");
  const run = { version: "r", status: "ok" as const, labelsThrough: "20260102", ms: 1 };
  return { basDd: date, version: "v1", savedAt,
    inputs: { priceFrom: "20250101", flowFrom: "20250102", priceSavedAt: savedAt - 1, flowSavedAt: savedAt - 2,
      labelsThrough: "20260102", end: date, ml2Version: "v2", ml3: run, ml4: run, regime: market },
    rows: Array.from({ length: 100 }, (_, i) => ({
      code: String(i).padStart(6, "0"), market: i % 2 ? "KOSPI" : "KOSDAQ",
      p: .6 - i / 500, p2: .6 - i / 500, e: 1 - i / 100, rank: i + 1, rank2: i + 1, rankEns: i + 1,
      rank3: i + 1, rank4: i + 1, risk4: i === 0 ? 1 : i === 99 ? 100 : 100 - i,
      g: i < 10 ? 1 : i >= 90 ? -1 : 0,
    })) };
}
const quotes = (basDd: string): store.KrxSnapshot => ({
  basDd, savedAt: 1, rows: fixture().rows.map(({ code, market }, i) => ({
    name: "종목" + code, market, code, sector: "", open: 100, close: i ? 120 - i / 3 : 70, change: 0, changePct: 0, volume: 1,
  })),
});
const prices = calendar.slice(60, 65).map(quotes);
const maps = () => prices.map(d => new Map(d.rows.map(r => [r.code, { ...r }])));
function published(date: string) {
  const snap = fixture(date);
  snap.operation = operation(snap, []);
  return snap;
}
function history(): AuditDay[] {
  const snap = published(calendar[59]);
  const actual = auditDay(snap, scoreOneDay(snap, maps(), true)!)!;
  return calendar.slice(0, 60).map((date, i) => ({ ...structuredClone(actual),
    date, basDd: date, end: calendar[i + 5], sourceAt: fixture(date).savedAt }));
}
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("통합 판단과 실전 채점", () => {
  it("관리자 보고서에서 재학습 요청과 보류 원인을 표시하고 종목 카드에서 ML1 보정값을 제외한다", () => {
    const snap = fixture(), days = history();
    days.slice(-20).forEach(d => { d.metrics.ML4 = .04; });
    snap.operation = operation(snap, days);
    const day = developmentDay(snap, quotes(dd));
    vi.spyOn(reports, "useMlReport").mockReturnValue({ day, dates: [dd] });
    const html = renderToStaticMarkup(createElement(MlDevelopment));
    expect(html).toContain("ML4 재학습 검토");
    expect(html).toContain("통합 보류");
    expect(html).toContain("ML4가 상위와 주의");
    const href = html.match(/href="data:application\/json;charset=utf-8,([^"]+)"/);
    expect(JSON.parse(decodeURIComponent(href![1]))).toEqual(snap.operation);
    const card = renderToStaticMarkup(createElement(MlChartCard, { base: { sigma: 0.05, close: 100 },
      ml: { grade: 0, held: true, model: "통합", reason: "상반된 의견", basDd: dd } }));
    expect(card).toContain("통합 판단 보류");
    expect(card).not.toMatch(/예상 변동폭|보통|최근 실제 성적/);
  });
  it("재학습 후보를 분리하고 같은 날 전체 명단을 채점할 수 있을 때 버전별 차이를 기록한다", () => {
    const snap = published(calendar[59]);
    const features = snap.rows.map(({ code, market }) => ({ code, market, name: code, value: 10, close: 100, x: { a: 1 } }));
    const candidate = { version: "other", labelsThrough: "2026-01-02", features: ["a"], minValue: 10,
      trees: [{ f: [], t: [], d: [], m: [], l: [], r: [], v: [1] }] };
    const pick = (labelsThrough: string) => challengerPicks([quotes(snap.basDd)], undefined, features, 10,
      { ML1: { ...candidate, labelsThrough } });
    expect(pick(snap.basDd)?.ML1?.status).toBe("overlap");
    snap.challengers = pick(candidate.labelsThrough);
    expect(snap.challengers?.ML1?.codes).toHaveLength(10);
    const day = scoreOneDay(snap, maps(), true)!;
    expect(day.challenges?.ML1?.value).toBeCloseTo(day.models.ml1!.top - .0025);
    const today = { ...fixture(), challengers: snap.challengers };
    const op = operation(today, [auditDay(snap, day)!]);
    expect(op.candidates.ML1?.days).toBe(1);
    expect(op.candidates.ML1?.gap).toBeCloseTo(0);
    today.challengers!.ML1!.version = "new";
    expect(operation(today, [auditDay(snap, day)!]).candidates.ML1?.days).toBe(0);
    const data = maps();
    data[0].delete("000001");
    expect(scoreOneDay(snap, data, true)!.challenges).toBeUndefined();
  });
  it("의견 충돌, ML4 양쪽, 동의 부족, 고변동과 추세 보류를 분리한다", () => {
    const check = (rank2: number, rank3: number, risk4: number, highVol = false, pause = false, rank = 1) =>
      verdict(decide({ code: "a", g: 1, rank2, rank3, rank4: risk4 === 1 ? 1 : 50, risk4 }, 100, true),
        rank, 100, { market: { ...market, highVol }, pause });
    expect(check(1, 1, 1).why).toBe("dual");
    expect(check(1, 98, 50).why).toBe("conflict");
    expect(check(50, 50, 50).why).toBe("weak");
    expect(check(50, 1, 50, true).why).toBe("volatile");
    expect(check(1, 1, 50, true, true).why).toBe("trend");
    expect(check(1, 1, 50, false, false, 50).state).toBe("neutral");
    expect(check(1, 1, 50).state).toBe("upper");
  });
  it("같은 추세에서 전날까지 확정된 10일 이상만 사용한다", () => {
    const days = history().slice(-10).map(d => ({ ...d, rawNet: -.01 }));
    const check = () => trendCheck([...days, days[0]], dd, modelKey(fixture()), "up");
    expect(check()).toMatchObject({ days: 10, pause: true });
    days[9].end = dd;
    expect(check()).toMatchObject({ days: 9, pause: false });
    days[8].key = "other";
    expect(check().days).toBe(8);
  });
  it("사후 재생이나 미기록 예측은 실전 비교에 들어가지 않으며 보류 원 명단은 계속 채점한다", () => {
    expect(scoreOneDay(fixture(), maps(), true)?.assessment).toBeUndefined();
    const snap = published(dd);
    snap.operation!.trend.pause = true;
    const result = scoreOneDay(snap, maps(), true)!.assessment!;
    expect(result.upper).toMatchObject({ n: 0, net: null });
    expect(result.raw.n).toBe(9);
    expect(result.lower.n).toBe(10);
    snap.savedAt = Date.parse("2026-12-21T00:01Z");
    expect(scoreOneDay(snap, maps(), true)?.assessment).toBeUndefined();
  });
  it("60일 및 비교 우위가 모두 필요하며 결측, 버전 혼합, 누락 날짜에 엄격하다", () => {
    const snap = fixture(), days = history();
    expect(operation(snap, days)).toMatchObject({ mode: "live", days: 60, lastEnd: calendar[64] });
    expect(operation(snap, days.slice(1)).mode).toBe("shadow");
    expect(operation(snap, days.filter((_, i) => i !== 39)).days).toBe(20);
    days[0].key = "old";
    expect(operation(snap, days).days).toBe(59);
    days[0].key = modelKey(snap);
    for (const d of days) d.result.upper.n--;
    expect(operation(snap, days).issues).toContain("종합 명단 채점률 98% 미만");
    expect(operation(snap, days, "수집 오류").mode).toBe("baseline");
    expect(operation(snap, days, undefined, true).mode).toBe("baseline");
  });
  it("성능 하락이 두 구간에 걸치면 모델별 재학습 요청을 기록하고 입력 변화를 경고한다", () => {
    const snap = fixture(), days = history();
    days.slice(-10).forEach(d => { d.metrics.ML4 = .03; });
    expect(operation(snap, days).retrain).toEqual([]);
    days.slice(-20).forEach(d => { d.metrics.ML4 = .05; d.metrics.ML2 = -.01; });
    snap.rows.forEach(r => { r.p += .075; });
    const op = operation(snap, days);
    expect(op.retrain).toEqual(["ML2", "ML4"]);
    expect(op.drift).toEqual(["ML1 평균 점수 0.05 이상 변화"]);
    expect(op.mode).toBe("baseline");
    snap.rows.slice(0, 25).forEach(r => { r.f = Array(16).fill(.03); });
    expect(operation(snap, days).drift).toContain("20일 변동성 분포 25%p 이상 변화");
  });
  it("공개 API, 목록과 비서에서 보류가 일치하며 강제 복귀 시 ML1로 돌아간다", async () => {
    const snap = fixture();
    snap.operation = operation(snap, history());
    vi.spyOn(store, "loadMlScores").mockResolvedValue(snap);
    vi.spyOn(store, "loadMlRecent").mockResolvedValue(null);
    const get = async (query = "") => (await GET(new NextRequest("http://localhost/api/ml/scores" + query))).json();
    expect((await get()).grades["000000"]).toBeUndefined();
    expect((await get()).grades["000001"]).toBe(1);
    const single = await get("?code=000000");
    expect(single).toMatchObject({ model: "통합", held: true, grade: 0 });
    expect(single.explain).toBeUndefined();
    const e = await analyzeMl(snap, dd, ["000000"], new Execution());
    expect(e.get("000000")).toMatchObject({ grade: "보류", model: "통합", reason: single.reason });
    vi.stubEnv("ML_FORCE_BASELINE", "1");
    expect((await get()).grades["000000"]).toBe(1);
    vi.stubEnv("ML_FORCE_BASELINE", "0");
    snap.operation.key = "old";
    expect(publishedGrades(snap)).toBeNull();
  });
  it("장 마감 작업에서 최신 확정분만 채점하며 미확정, 사후 실행, 저장 장애를 차단한다", async () => {
    const snap = fixture(), prev = published(calendar[59]);
    vi.spyOn(store, "loadMlAudits").mockResolvedValue(history().slice(0, 57));
    const load = vi.spyOn(store, "loadMlScores").mockImplementation(async date => date === prev.basDd ? prev : null);
    const save = vi.spyOn(store, "saveMlAudit").mockResolvedValue(undefined);
    const op = await prepareOperation(snap, prices);
    expect(op).toMatchObject({ days: 1, lastEnd: calendar[64] });
    expect(save).toHaveBeenCalledTimes(1);
    expect(load.mock.calls.map(([d]) => d)).toEqual(calendar.slice(57, 60));
    const incomplete = structuredClone(prices);
    incomplete[4].final = false;
    expect((await prepareOperation(snap, incomplete))?.days).toBe(0);
    expect(await prepareOperation({ ...snap, savedAt: 1 }, prices)).toBeUndefined();
    vi.spyOn(console, "error").mockImplementation(() => {});
    save.mockRejectedValueOnce(Error("store failed"));
    expect((await prepareOperation(snap, prices))?.mode).toBe("baseline");
  });
});

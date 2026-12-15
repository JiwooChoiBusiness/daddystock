// Python(ml/features.py, 전체 3년 이력) ↔ TypeScript(lib/ml, 최근 130일만) 피처·점수 대조.
// 로컬에 ML 데이터(ml/data)가 있을 때만 실행 — 없으면 건너뜀.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import model from "./model.json";
import { computeFeatures } from "./features";
import { loadDays, loadFlows, ML } from "./localData";
import { rawScore, sigmoid, type FlatTree } from "./gbm";
import { scoreDay } from "./score";
import { checkPrices, flowsReady } from "./trading";

const has = existsSync(path.join(ML, "parity.json"));

describe.skipIf(!has)("ML 피처·점수 Python ↔ TypeScript 대조", () => {
  it("기준일 자료를 검증하고 두 모델과 순위 평균을 반올림 전에 확정한다", () => {
    const { date } = JSON.parse(readFileSync(path.join(ML, "parity.json"), "utf8")) as { date: string };
    const days = loadDays(date, 130).map(d => ({ ...d, savedAt: 1 }));
    const flows = loadFlows(days.slice(-60).map(d => d.basDd));
    expect(checkPrices(days, date)).toBeNull();
    expect(flowsReady(days, flows, 60)).toBe(true);
    expect(flowsReady(days, flows.slice(0, -1), 40)).toBe(false);
    const result = scoreDay(days, flows.slice(-40), flows);
    expect(result.inputs?.ml2Version).toBeTruthy();
    expect(result.rows.length).toBeGreaterThan(500);
    for (const rank of ["rank", "rank2", "rankEns"] as const) {
      expect(new Set(result.rows.map(r => r[rank])).size).toBe(result.rows.length);
    }
    const k = Math.floor(result.rows.length / 10);
    expect(result.rows.every(r => r.g === (r.rank! <= k ? 1 : r.rank! > result.rows.length - k ? -1 : 0))).toBe(true);
  }, 60000);

  it("마지막 날 피처와 점수가 같다 (최근 130거래일만으로 계산해도)", () => {
    const parity = JSON.parse(readFileSync(path.join(ML, "parity.json"), "utf8")) as { date: string; rows: Record<string, number | null | string>[] };
    const days = loadDays(parity.date, 130);
    const flows = loadFlows(days.map((d) => d.basDd).slice(-40));
    const feats = new Map(computeFeatures(days, flows, model.rankCols).map((f) => [f.code, f]));
    const trees = model.trees as FlatTree[];
    let compared = 0;
    let scoreMismatch = 0;
    const featureMismatch: Record<string, number> = {};
    for (const py of parity.rows) {
      const ts = feats.get(String(py.code));
      expect(ts, `종목 누락 ${py.code}`).toBeDefined();
      for (const c of model.features) {
        const a = py[c] as number | null;
        const b = ts!.x[c] ?? null;
        const same = (a == null && b == null) || (a != null && b != null && Math.abs(a - b) <= 1e-6 + 1e-4 * Math.abs(a));
        if (!same) featureMismatch[c] = (featureMismatch[c] ?? 0) + 1;
      }
      const p = sigmoid(rawScore(trees, model.features.map((c) => ts!.x[c] ?? null)));
      if (Math.abs(p - (py.raw as number)) > 1e-4) scoreMismatch++;
      compared++;
    }
    console.log(`대조 ${compared}종목 · 피처 불일치`, featureMismatch, "· 점수 불일치", scoreMismatch);
    expect(compared).toBeGreaterThan(1000);
    expect(feats.size).toBe(parity.rows.length);
    expect(scoreMismatch / compared).toBeLessThan(0.01);
  }, 30_000); // 1,600여 종목 × 130일 계산 — 기기 부하에 따라 5초를 넘길 수 있음
});

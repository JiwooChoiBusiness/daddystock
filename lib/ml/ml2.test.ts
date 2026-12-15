// 서버와 동일한 130일 시세·60일 수급으로 운영 및 로컬 ML2 후보의 Python 점수 대조.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ml2Json from "./ml2.json";
import model from "./model.json";
import { computeFeatures, type FeatureRow } from "./features";
import { loadDays, loadFlows, ML } from "./localData";
import { ml2Forward, ml2Tabular, marketBreadth, predictMl2, type Ml2Model } from "./ml2";

describe("ML2 당일 입력", () => {
  const f: FeatureRow = { code: "000001", name: "a", market: "KOSPI", value: 1e9, close: 100, x: { r: null } };
  const seq = Array.from({ length: 60 }, (_, t) => [0, 0, 0, 0, 0, 0, 0, t < 55 ? 0 : 0.25, t < 55 ? 0.5 : 0]);
  const m = { rankCols: ["r"] };

  it("기존 모델 입력을 유지하고 후보별로 지정한 값만 추가한다", () => {
    expect(ml2Tabular(m, f, seq)).toEqual([0.5]);
    expect(ml2Tabular({ ...m, context: "base" }, f, seq)).toEqual([0.5, 0, 0, 0]);
    expect(ml2Tabular({ ...m, context: "flow" }, f, seq)).toEqual([0.5, 0, 0.25, -0.5]);
    expect(ml2Tabular({ ...m, context: "breadth" }, f, seq, 0.75)).toEqual([0.5, 0.25, 0, 0]);
    expect(() => ml2Tabular({ ...m, context: "breadth" }, f, seq)).toThrow();
    expect(() => ml2Forward(ml2Json as unknown as Ml2Model, seq, [0.5])).toThrow();
  });

  it("상승 비율은 시장별로 보합을 포함하고 거래정지는 제외한다", () => {
    const row = { ...f, change: 1, changePct: 1, sector: "", open: 99, volume: 100 };
    expect(marketBreadth({ basDd: "20260402", rows: [
      row, { ...row, changePct: 0 }, { ...row, volume: 0 }, { ...row, open: 0 },
      { ...row, market: "KOSDAQ", changePct: -1 },
    ] })).toEqual({ KOSPI: 0.5, KOSDAQ: 0 });
  });

  it("거래소 등락률이 같으면 1억 이상 대상에서 평균 순위를 부여하고 첫 거래일은 제외한다", () => {
    const row = { name: "a", open: 100, close: 100, tradeValue: 1e9, sector: "", change: 1, changePct: 1, market: "KOSPI" as const };
    const rows = [{ ...row, code: "A" }, { ...row, code: "B", close: 113 },
      { ...row, code: "C", tradeValue: 2e8, changePct: -1 }];
    const features = computeFeatures([
      { basDd: "20260401", rows },
      { basDd: "20260402", rows: [...rows, { ...row, code: "D" }] },
    ], [], model.rankCols);
    expect(features.map(f => f.x.krx_ret_1_rk)).toEqual([2.5 / 3, 2.5 / 3, 1 / 3, null]);
  });
});

interface Parity {
  date: string;
  version?: string;
  rows: { code: string; p2: number }[];
  samples: { code: string; seq: number[][]; tab: number[]; out: number }[];
}

const variants = ["base", "breadth", "flow"];
const folders = ["ml2_screen", "ml2_research", "ml2_rank_check", "ml2_screen_krx", "ml2_research_krx"]
  .filter(root => existsSync(path.join(ML, root)))
  .flatMap(root => ["fold1", "fold2"].map(fold => path.join(ML, root, fold)));
folders.push(path.join(ML, "ml2_candidate"));

function casesIn(folder: string) {
  if (folder === ML) return existsSync(path.join(ML, "parity_ml2.json")) ? [ML] : [];
  return variants.map(name => path.join(folder, name)).filter(p => existsSync(path.join(p, "parity_ml2.json")));
}

// 점수 오차가 작아도 등급 경계의 종목이 바뀔 수 있어 상·하위 명단을 별도로 대조한다.
function deciles(rows: Parity["rows"]) {
  const ranked = [...rows].sort((a, b) => b.p2 - a.p2 || a.code.localeCompare(b.code));
  const k = Math.max(1, Math.floor(ranked.length / 10));
  return [ranked.slice(0, k), ranked.slice(-k)].map(group => new Set(group.map(r => r.code)));
}

for (const folder of [ML, ...folders]) {
  const cases = casesIn(folder);
  it.skipIf(!cases.length)(`ML2 Python ↔ TypeScript 대조 · ${path.relative(ML, folder) || "운영"}`, () => {
    let date = "";
    let days: ReturnType<typeof loadDays>;
    let flows: ReturnType<typeof loadFlows>;
    let feats: FeatureRow[];
    for (const dir of cases) {
      const m: Ml2Model = dir === ML ? ml2Json as unknown as Ml2Model : JSON.parse(readFileSync(path.join(dir, "ml2.json"), "utf8"));
      const parity: Parity = JSON.parse(readFileSync(path.join(dir, "parity_ml2.json"), "utf8"));
      if (dir !== ML) {
        expect(m.version).toBe(parity.version);
        expect(m.context).toBe(path.basename(dir));
      }
      for (const sample of parity.samples) {
        const raw = sample.seq.map(row => row.map((v, i) => v * m.scale[i]));
        expect(ml2Forward(m, raw, sample.tab)).toBeCloseTo(sample.out, 4);
      }
      if (date !== parity.date) {
        date = parity.date;
        days = loadDays(date, 130);
        flows = loadFlows(days.slice(-60).map(d => d.basDd));
        feats = computeFeatures(days, flows.slice(-40), model.rankCols).filter(f => f.value >= m.minValue);
      }
      const expected = new Map(parity.rows.map(r => [r.code, r.p2]));
      expect(expected.size).toBeGreaterThan(500);
      expect(new Set(feats!.map(f => f.code))).toEqual(new Set(expected.keys()));
      const predicted = predictMl2(m, days!, flows!, feats!);
      const errors = predicted.map((p, i) => Math.abs(p - expected.get(feats![i].code)!));
      const within = errors.filter(e => e < 2e-3).length;
      const py = deciles(parity.rows);
      const ts = deciles(predicted.map((p2, i) => ({ p2, code: feats![i].code })));
      const differences = py.map((group, i) => [...group].filter(code => !ts[i].has(code)));
      console.log(`${m.version} · 상·하위 10% 차이`, differences);
      if (m.rankCols.includes("krx_ret_1_rk")) expect(differences).toEqual([[], []]);
      console.log(`${m.version} · ${date} · 오차 0.002 미만 ${within}/${errors.length} · 최대 ${Math.max(...errors)}`);
      expect(within).toBe(errors.length);
    }
  }, 120_000);
}

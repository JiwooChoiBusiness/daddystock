import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { computeFeatures, type FeatureRow } from "./features";
import { orderRanks, predictShadow, runShadow, SHADOW } from "./shadow";
import { loadDays, loadFlows, ML } from "./localData";
import model from "./model.json";

const price = 1e9;
describe("ML3·ML4 추론", () => {
  it("동점은 코드 순서, 날짜는 결과 확정일 다음부터, 실패는 모델별로 격리", () => {
    expect(orderRanks([{ code: "B" }, { code: "A" }], [5, 5])).toEqual([2, 1]);
    const feat = { code: "A", x: Object.fromEntries(SHADOW.ml3.features.map(f => [f, null])) } as FeatureRow;
    const end = SHADOW.ml3.labelsThrough.replaceAll("-", "");
    expect(runShadow("ml3", end, [feat], price).run.status).toBe("overlap");
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(runShadow("ml3", "20990101", [feat], price, { ...SHADOW.ml3, features: ["bad"] }).run.status).toBe("failed");
      expect(runShadow("ml4", "20990101", [feat], price).rows[0]).toMatchObject({ rank4: 1, risk4: 1 });
    } finally { error.mockRestore(); }
  });
  it("세 클래스의 큰 로짓도 유한한 값으로 계산하고 상위·하위를 뒤바꾸지 않는다", () => {
    const forests = [1001, 1000, 999].map(v => [{ f: [], d: [], l: [], r: [], v: [v], t: [], m: [] }]);
    const s = predictShadow({ ...SHADOW.ml4, forests }, []);
    expect(s.score).toBeCloseTo(0.09003);
    expect(s.risk).toBeCloseTo(0.66524);
  });
});

const file = path.join(ML, "parity_tail.json");
interface Example { code: string; x: (number | null)[]; ml3: number; ml4: number; risk: number }
it.skipIf(!existsSync(file))("실제 KRX 전 종목의 Python 점수와 앱의 명단을 대조한다", () => {
  const ref = JSON.parse(readFileSync(file, "utf8")) as { date: string; versions: Record<string, string>; rows: Example[] };
  expect(ref.versions).toEqual({ ml3: SHADOW.ml3.version, ml4: SHADOW.ml4.version });
  expect(SHADOW.ml3.features).toEqual(SHADOW.ml4.features);
  const days = loadDays(ref.date, 130);
  const flows = loadFlows(days.slice(-40).map(d => d.basDd));
  const feats = computeFeatures(days, flows, model.rankCols).filter(f => f.value >= price);
  const lookup = new Map(ref.rows.map(r => [r.code, r]));
  const rows = feats.map(f => lookup.get(f.code)!);
  expect(feats.length).toBeGreaterThan(500);
  expect(feats.length).toBe(ref.rows.length);
  let diff = 0;
  for (const row of rows) {
    const ranker = predictShadow(SHADOW.ml3, row.x);
    const classifier = predictShadow(SHADOW.ml4, row.x);
    diff = Math.max(diff, Math.abs(ranker.score - row.ml3), Math.abs(classifier.score - row.ml4),
      Math.abs(classifier.risk! - row.risk));
  }
  expect(diff).toBeLessThan(1e-12);
  // 시험 입력 날짜만 학습 후로 설정해 저장 경로와 같은 추론 함수를 대조한다.
  const a = runShadow("ml3", "20990101", feats, price);
  const b = runShadow("ml4", "20990101", feats, price);
  expect([a.run.status, b.run.status]).toEqual(["ok", "ok"]);
  const k = Math.floor(feats.length / 10);
  for (const [key, rank, out] of [["ml3", "rank3", a], ["ml4", "rank4", b], ["risk", "risk4", b]] as const) {
    const expected = orderRanks(feats, rows.map(r => r[key]));
    const misses = out.rows.filter((r, i) => (r[rank]! <= k) !== (expected[i] <= k)).length;
    console.log(key, "종목", rows.length, "최대 오차", diff, "상위 명단 차이", misses, "실행 ms", out.run.ms);
    expect(misses).toBe(0);
  }
}, 60000);

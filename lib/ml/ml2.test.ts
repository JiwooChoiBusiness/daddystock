// ML2 Python(Keras) ↔ TypeScript 대조: 1) 같은 입력이면 같은 출력 2) 원본 데이터로 만든 입력까지 포함해 같은 점수
// 로컬에 ml/data/parity_ml2.json이 있을 때만 실행.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import ml2Json from "./ml2.json";
import model from "./model.json";
import { computeFeatures } from "./features";
import { loadDays, loadFlows, ML } from "./localData";
import { buildSequences, ml2Forward, type Ml2Model } from "./ml2";

const M = ml2Json as unknown as Ml2Model;
const file = path.join(ML, "parity_ml2.json");
const has = existsSync(file);

describe.skipIf(!has)("ML2 Python ↔ TypeScript 대조", () => {
  const parity = has ? (JSON.parse(readFileSync(file, "utf8")) as { date: string; rows: { code: string; p2: number }[]; samples: { code: string; seq: number[][]; tab: number[]; out: number }[] }) : null;

  it("같은 입력 → 같은 출력 (순전파)", () => {
    for (const s of parity!.samples) {
      const raw = s.seq.map((r) => r.map((v, i) => v * M.scale[i])); // 파이썬 샘플은 정규화된 값
      expect(ml2Forward(M, raw, s.tab)).toBeCloseTo(s.out, 4);
    }
  });

  it("원본 데이터 → 일별 값 → 점수가 같다", () => {
    const days = loadDays(parity!.date, 100);
    const flows = loadFlows(days.map((d) => d.basDd).slice(-M.L));
    const feats = new Map(computeFeatures(days, flows.slice(-40), model.rankCols).map((f) => [f.code, f]));
    const codes = parity!.rows.map((r) => r.code).filter((c) => feats.has(c));
    const t0 = Date.now();
    const seqs = buildSequences(days, flows, codes, M.L);
    let ok = 0;
    let worst = 0;
    for (const r of parity!.rows) {
      const f = feats.get(r.code);
      if (!f) continue;
      const tab = M.rankCols.map((c) => f.x[c] ?? 0.5);
      const p = ml2Forward(M, seqs.get(r.code)!, tab);
      const diff = Math.abs(p - r.p2);
      worst = Math.max(worst, diff);
      if (diff < 2e-3) ok++;
    }
    console.log(`ML2 대조 ${codes.length}종목 · 2e-3 이내 ${ok} · 최대 차이 ${worst.toFixed(5)} · 일별 값+계산 ${Date.now() - t0}ms`);
    expect(codes.length).toBeGreaterThan(500);
    expect(ok / codes.length).toBeGreaterThan(0.99);
  }, 60_000); // 원본 100일 읽기 + 700여 종목 계산
});

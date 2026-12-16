import type { FlowSnapshot } from "@/lib/krx/flows";
import type { Model } from "./consensus";
import type { DaySnapshot, FeatureRow } from "./features";
import { rawScore, type FlatTree } from "./gbm";
import { predictMl2, type Ml2Model } from "./ml2";
import { orderRanks, runShadow, type SHADOW } from "./shadow";
import weights from "./challengers.json";

interface Candidates {
  ML1?: { version: string; labelsThrough: string; features: string[]; minValue: number; trees: FlatTree[] };
  ML2?: Ml2Model;
  ML3?: typeof SHADOW.ml3;
  ML4?: typeof SHADOW.ml4;
}
export type Picks = Partial<Record<Model, {
  version: string; labelsThrough: string; codes: string[]; status: "ok" | "overlap" | "failed";
}>>;

/** 후보도 발표 당일에 같은 모집단으로 순위를 고정한다. 운영 모델과 독립적으로 실패할 수 있다. */
export function challengerPicks(days: DaySnapshot[], flows: FlowSnapshot[] | undefined, feats: FeatureRow[],
  minValue: number, models: Candidates = weights as Candidates): Picks | undefined {
  const dd = days.at(-1)!.basDd, k = Math.floor(feats.length / 10);
  const out: Picks = {};
  for (const name of ["ML1", "ML2", "ML3", "ML4"] as const) {
    const m = models[name];
    if (!m) continue;
    const labelsThrough = m.labelsThrough?.replaceAll("-", "") ?? "";
    const item: NonNullable<Picks[Model]> = { version: m.version, labelsThrough, codes: [], status: "failed" };
    out[name] = item;
    if (!m.version || minValue !== m.minValue || !/^\d{8}$/.test(labelsThrough) || !k) continue;
    if (labelsThrough >= dd) { item.status = "overlap"; continue; }
    try {
      let ranks: number[];
      if (name === "ML1") {
        const model = models.ML1!;
        if (!model.trees.length || !model.features.length) continue;
        ranks = orderRanks(feats, feats.map(f => rawScore(model.trees, model.features.map(c => {
          if (!(c in f.x)) throw Error("Missing feature " + c);
          return f.x[c];
        }))));
      } else if (name === "ML2") {
        if (!flows) continue;
        ranks = orderRanks(feats, predictMl2(models.ML2!, days, flows, feats));
      } else {
        const p = runShadow(name === "ML3" ? "ml3" : "ml4", dd, feats, minValue, models[name]);
        if (p.run.status !== "ok") continue;
        ranks = p.rows.map(r => name === "ML3" ? r.rank3! : r.risk4!);
      }
      const codes = feats.filter((_, i) => ranks[i] <= k).map(f => f.code);
      if (codes.length === k) { item.status = "ok"; item.codes = codes; }
    } catch (err) {
      console.error("[ml] candidate", name, err);
    }
  }
  return Object.keys(out).length ? out : undefined;
}

// 서버 전용. ML3·4 가운데 한쪽이 실패해도 다른 모델의 발표와 채점은 유지한다.
import type { ShadowRun } from "@/lib/krx/snapshot";
import { contributions, rawScore, type FlatTree } from "./gbm";
import type { FeatureRow } from "./features";
import { strongest, themeSums } from "./explain";
import ranker from "./ml3.json";
import classifier from "./ml4.json";

type Kind = "ml3" | "ml4";
interface Model {
  kind: string;
  version: string;
  labelsThrough: string;
  features: string[];
  minValue: number;
  forests: FlatTree[][];
}
export const SHADOW: Record<Kind, Model> = { ml3: ranker, ml4: classifier };

export function orderRanks(rows: { code: string }[], values: number[]) {
  if (rows.length !== values.length || !values.every(Number.isFinite)) throw Error("ML score mismatch");
  const rank = new Array<number>(values.length);
  values.map((_, i) => i).sort((i, j) => values[j] - values[i] || rows[i].code.localeCompare(rows[j].code))
    .forEach((index, i) => { rank[index] = i + 1; });
  return rank;
}

/** ML3는 원점수. ML4의 나무는 하위·중간·상위 순서이며, 설명은 각 꼬리와 중간의 로짓 차이 기준이다. */
export function predictShadow(model: Model, x: (number | null)[]) {
  const { forests, features } = model;
  const raw = forests.map(t => rawScore(t, x));
  const c = forests.map(t => contributions(t, x, features.length).c);
  if (!raw.every(Number.isFinite) || !c.every(row => row.every(Number.isFinite))) throw Error("Invalid ML output");
  if (model.kind === "ml3") return { score: raw[0], reason: strongest(themeSums(features, c[0])) };
  const shift = Math.max(...raw);
  const exp = raw.map(z => Math.exp(z - shift));
  const sum = exp[0] + exp[1] + exp[2];
  const reason = (i: number) => strongest(themeSums(features, c[i].map((v, j) => v - c[1][j])));
  return { score: exp[2] / sum, risk: exp[0] / sum, reason: reason(2), riskReason: reason(0) };
}

export function runShadow(kind: Kind, dd: string, feats: FeatureRow[], minValue: number, model = SHADOW[kind]) {
  const start = Date.now();
  const labelsThrough = model.labelsThrough.replaceAll("-", "");
  const run = (status: ShadowRun["status"]): ShadowRun =>
    ({ version: model.version, labelsThrough, status, ms: Date.now() - start });
  try {
    if (!/^\d{8}$/.test(labelsThrough) || model.kind !== kind || !model.version || model.minValue !== minValue ||
        !model.features.length || model.forests.length !== (kind === "ml3" ? 1 : 3) ||
        model.forests.some(t => !t.length || t.length !== model.forests[0].length)) throw Error("Invalid ML model");
    if (labelsThrough >= dd) return { run: run("overlap"), rows: [] };
    const scores = feats.map(f => {
      const x = model.features.map(key => {
        const v = f.x[key];
        if (v === undefined || (v !== null && !Number.isFinite(v))) throw Error("Invalid ML feature " + key);
        return v;
      });
      return predictShadow(model, x);
    });
    const rank = orderRanks(feats, scores.map(s => s.score));
    const risk = kind === "ml4" ? orderRanks(feats, scores.map(s => s.risk!)) : [];
    const rows = scores.map((s, i) => kind === "ml3" ? { rank3: rank[i], c3: s.reason } :
      { rank4: rank[i], risk4: risk[i], c4: s.reason, c4Risk: s.riskReason });
    return { run: run("ok"), rows };
  } catch (err) {
    console.error("[" + kind + "]", err);
    return { run: run("failed"), rows: [] };
  }
}

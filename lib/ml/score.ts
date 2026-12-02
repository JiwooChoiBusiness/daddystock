// 일일 ML 점수: 피처 계산 → LightGBM → 그날 10억+ 종목 중 상위 10% / 하위 10% 등급
import model from "./model.json";
import type { FlowSnapshot } from "@/lib/krx/flows";
import type { MlScoreSnapshot } from "@/lib/krx/snapshot";
import { computeFeatures, type DaySnapshot } from "./features";
import { rawScore, sigmoid, type FlatTree } from "./gbm";

export const ML_MODEL = model as unknown as {
  version: string;
  trainedThrough: string;
  features: string[];
  rankCols: string[];
  minValue: number;
  trees: FlatTree[];
  rangeQuantiles: Record<string, number>;
  lockbox: { auc: number; topExcess5d: number; bottomExcess5d: number; rangeCoverage80: number; rangeCoverage50: number };
};

export function scoreDay(days: DaySnapshot[], flows: FlowSnapshot[]): MlScoreSnapshot {
  const basDd = days[days.length - 1].basDd;
  const feats = computeFeatures(days, flows, ML_MODEL.rankCols).filter((f) => f.value >= ML_MODEL.minValue);
  const scored = feats.map((f) => ({
    code: f.code,
    market: f.market,
    p: sigmoid(rawScore(ML_MODEL.trees, ML_MODEL.features.map((c) => f.x[c] ?? null))),
  }));
  const k = Math.max(1, Math.floor(scored.length * 0.1));
  const order = [...scored].sort((a, b) => b.p - a.p);
  const top = new Set(order.slice(0, k).map((s) => s.code));
  const bottom = new Set(order.slice(-k).map((s) => s.code));
  return {
    basDd,
    version: ML_MODEL.version,
    savedAt: Date.now(),
    rows: scored.map((s) => ({ ...s, p: Math.round(s.p * 1e5) / 1e5, g: top.has(s.code) ? 1 : bottom.has(s.code) ? -1 : 0 })),
  };
}

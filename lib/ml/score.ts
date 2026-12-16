// 일일 ML 점수: 피처 계산 → LightGBM(ML1) → 그날 10억+ 종목 중 상위 10% / 하위 10% 등급
// 원본 ML1 등급은 따로 보존한다. 전환 여부는 실전 채점 후 결정한다.
import model from "./model.json";
import type { FlowSnapshot } from "@/lib/krx/flows";
import type { MlScoreSnapshot } from "@/lib/krx/snapshot";
import { computeFeatures, type DaySnapshot } from "./features";
import { contributions, rawScore, sigmoid, type FlatTree } from "./gbm";
import { FACT_KEYS, pickFacts, themeSums } from "./explain";
import ml2Json from "./ml2.json";
import { predictMl2, type Ml2Model } from "./ml2";
import { tradingWindow } from "./trading";
import { orderRanks, runShadow } from "./shadow";
import { marketRegime } from "./regime";
import { challengerPicks } from "./challengers";

const ML2 = ml2Json as unknown as Ml2Model;

export const ML_MODEL = model as unknown as {
  version: string;
  trainedThrough: string;
  labelsThrough?: string;
  features: string[];
  rankCols: string[];
  minValue: number;
  trees: FlatTree[];
  rangeQuantiles: Record<string, number>;
  lockbox: { auc: number; topExcess5d: number; bottomExcess5d: number; rangeCoverage80: number; rangeCoverage50: number };
};

/** 그날 안 백분위 (같은 값은 평균 순위) */
function pctRanks(vals: number[]): number[] {
  const idx = vals.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(vals.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j + 2) / 2 / vals.length;
    for (let k = i; k <= j; k++) out[idx[k][1]] = r;
    i = j + 1;
  }
  return out;
}

/**
 * days: 오래된 → 최근 (ML1은 마지막 130일, ML2는 마지막 60일 + 거래대금 기준선 20일)
 * flows: ML1 피처용 최근 40일 / flows2: ML2 일별 값용 최근 60일 (없으면 ML2 건너뜀)
 */
export function scoreDay(days: DaySnapshot[], flows: FlowSnapshot[], flows2?: FlowSnapshot[]): MlScoreSnapshot {
  const basDd = days[days.length - 1].basDd;
  const feats = computeFeatures(days.slice(-130), flows, ML_MODEL.rankCols).filter((f) => f.value >= ML_MODEL.minValue);
  const nf = ML_MODEL.features.length;
  const scored = feats.map((f) => {
    const x = ML_MODEL.features.map((c) => f.x[c] ?? null);
    // 설명용: 무엇이 점수를 올리고 내렸는지 (주제별 합) + 문장에 쓸 수치
    const facts = pickFacts(f.x);
    return {
      code: f.code,
      market: f.market,
      p: sigmoid(rawScore(ML_MODEL.trees, x)),
      c: themeSums(ML_MODEL.features, contributions(ML_MODEL.trees, x, nf).c).map((v) => Math.round(v * 1000) / 1000),
      f: FACT_KEYS.map((k) => (facts[k] == null ? null : Math.round(facts[k]! * 1000) / 1000)),
    };
  });
  // 그림자 운영: ML2 점수 + 순위 평균 (실패해도 ML1은 그대로)
  let p2: number[] | null = null;
  if (flows2 && days.length >= ML2.L + 20) {
    try {
      p2 = predictMl2(ML2, days, flows2, feats);
      if (p2.some(v => !Number.isFinite(v))) p2 = null;
    } catch (e) {
      console.error("[ml2]", e);
    }
  }
  const ens = p2 ? (() => {
    const a = pctRanks(scored.map((s) => s.p));
    const b = pctRanks(p2);
    return a.map((v, i) => (v + b[i]) / 2);
  })() : null;
  const k = Math.max(1, Math.floor(scored.length * 0.1));
  const ranks = (values: number[]) => orderRanks(scored, values);
  const rank = ranks(scored.map(s => s.p));
  const rank2 = p2 && ranks(p2), rankEns = ens && ranks(ens);
  const ml3 = runShadow("ml3", basDd, feats, ML_MODEL.minValue);
  const ml4 = runShadow("ml4", basDd, feats, ML_MODEL.minValue);
  const last = days.at(-1)!;
  const labelEnd = (m: { labelsThrough?: string; trainedThrough: string }) =>
    m.labelsThrough?.replaceAll("-", "") ?? tradingWindow(m.trainedThrough.replaceAll("-", ""), 5)[4] ?? "99991231";
  const labelDays = [labelEnd(ML_MODEL), ...(p2 ? [labelEnd(ML2)] : [])];
  return {
    basDd,
    version: ML_MODEL.version,
    challengers: challengerPicks(days, flows2, feats, ML_MODEL.minValue),
    savedAt: Date.now(),
    inputs: {
      end: basDd, priceFrom: days.slice(-130)[0].basDd,
      flowFrom: (p2 ? flows2 : flows)?.[0]?.basDd ?? "",
      treeFlowFrom: flows[0]?.basDd,
      ml3: ml3.run, ml4: ml4.run,
      regime: marketRegime(days),
      priceSavedAt: last.savedAt ?? 0, flowSavedAt: flows.at(-1)?.savedAt ?? 0,
      source: last.source, labelsThrough: labelDays.sort().at(-1)!,
      ...(p2 ? { ml2Version: ML2.version } : {}),
    },
    rows: scored.map((s, i) => ({
      ...s,
      ...ml3.rows[i], ...ml4.rows[i],
      p: Math.round(s.p * 1e5) / 1e5,
      rank: rank[i],
      g: rank[i] <= k ? 1 : rank[i] > scored.length - k ? -1 : 0,
      ...(p2 ? { rank2: rank2![i], rankEns: rankEns![i], p2: Math.round(p2[i] * 1e5) / 1e5, e: Math.round(ens![i] * 1e4) / 1e4 } : {}),
    })),
  };
}

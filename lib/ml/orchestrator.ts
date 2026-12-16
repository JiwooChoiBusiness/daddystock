import type { MlScoreSnapshot } from "@/lib/krx/snapshot";
import { decide, MODELS, RULE_VERSION, type Model } from "./consensus";
import { eligible, tradingWindow } from "./trading";
import { POLICY, REQUIRED, MIN_PAIRED, verdict } from "./policy";
import { validRegime } from "./regime";

type Order = "rank" | "rank2" | "rank3" | "rank4" | "risk4" | "rankEns";

export function modelKey(s: MlScoreSnapshot) {
  const x = s.inputs;
  return JSON.stringify([POLICY, s.version, x?.ml2Version, x?.ml3?.version, x?.ml4?.version,
    x?.labelsThrough, x?.ml3?.labelsThrough, x?.ml4?.labelsThrough]);
}

function validRanks(snap: MlScoreSnapshot, key: Order) {
  const n = snap.rows.length;
  const seen = new Set<number>();
  for (const row of snap.rows) {
    const v = row[key];
    if (v == null || !Number.isInteger(v) || v < 1 || v > n || seen.has(v)) return false;
    seen.add(v);
  }
  return n > 0;
}

export function shadowReady(snap: MlScoreSnapshot, model: "ml3" | "ml4") {
  const run = snap.inputs?.[model];
  if (run?.status !== "ok" || !run.version || !/^\d{8}$/.test(run.labelsThrough) || run.labelsThrough >= snap.basDd) return false;
  return model === "ml3" ? validRanks(snap, "rank3") : validRanks(snap, "rank4") && validRanks(snap, "risk4");
}

/** 한 발표본을 검증하고 요청한 종목만 조합한다. 비교용 결과가 공개 등급을 바꾸지 않는다. */
export function orchestrate(snap: MlScoreSnapshot, dd: string, codes?: readonly string[]) {
  const { rows, inputs } = snap;
  const n = rows.length, k = Math.max(1, Math.floor(n / 10));
  const verified = dd === snap.basDd && eligible(snap);
  const unique = n >= 10 && new Set(rows.map(r => r.code)).size === n && rows.every(r => !!r.code);
  const versions = { ML1: snap.version, ML2: inputs?.ml2Version, ML3: inputs?.ml3?.version, ML4: inputs?.ml4?.version };
  const valid: Record<Model, boolean> = {
    ML1: !!versions.ML1 && validRanks(snap, "rank") && rows.every(r => Number.isFinite(r.p) &&
      r.g === (r.rank! <= k ? 1 : r.rank! > n - k ? -1 : 0)),
    ML2: !!versions.ML2 && validRanks(snap, "rank2") && rows.every(r => Number.isFinite(r.p2)),
    ML3: shadowReady(snap, "ml3"),
    ML4: shadowReady(snap, "ml4"),
  };
  const missing = MODELS.filter(m => !valid[m]);
  const reason = !verified ? "공개 시각 또는 기준일 미확인" : !unique ? "종목 중복 또는 표본 부족" :
    missing.length ? missing.join("·") + " 기록 누락 또는 검증 실패" : null;
  const ready = !reason && n >= 50 && validRanks(snap, "rankEns") &&
    rows.every(r => Number.isFinite(r.e)) && validRegime(inputs?.regime);
  const op = snap.operation;
  const recorded = ready && op?.version === POLICY && op.key === modelKey(snap) && op.date === dd &&
    typeof op.trend?.pause === "boolean" && ["live", "baseline", "shadow"].includes(op.mode);
  const pause = recorded && op.trend.pause;
  const live = recorded && op.mode === "live" && op.days === REQUIRED && op.issues?.length === 0 &&
    op.drift?.length === 0 && op.retrain?.length === 0 && op.summary?.paired >= MIN_PAIRED &&
    !!op.lastEnd && op.lastEnd === tradingWindow(dd, 2, true)[0] && process.env.ML_FORCE_BASELINE !== "1";
  const wanted = codes && new Set(codes);
  const decisions = rows.filter(r => !wanted || wanted.has(r.code)).map(r => {
    const d = decide({
      code: r.code, g: valid.ML1 ? r.g : undefined, rank2: valid.ML2 ? r.rank2 : undefined,
      rank3: valid.ML3 ? r.rank3 : undefined, rank4: valid.ML4 ? r.rank4 : undefined,
      risk4: valid.ML4 ? r.risk4 : undefined,
    }, n, !reason);
    return { ...d, verdict: verdict(d, r.rankEns, n, { market: ready ? inputs?.regime : undefined, pause }) };
  });
  return { rule: RULE_VERSION, basDd: snap.basDd, savedAt: snap.savedAt, valid, versions, reason,
    policy: POLICY, ready, recorded, live, pause, decisions };
}

/** 발표본의 원래 ML1 순위는 보존한다. 공개 모델의 전환은 검증된 날짜 전체에 일괄 적용한다. */
export function publishedGrades(snap: MlScoreSnapshot) {
  if (snap.operation?.mode !== "live") return null;
  const panel = orchestrate(snap, snap.basDd);
  if (!panel.live) return null;
  return new Map(panel.decisions.map(d => [d.code, d.verdict]));
}

export function gradeValue(state: string): 1 | 0 | -1 {
  return state === "upper" ? 1 : state === "lower" ? -1 : 0;
}

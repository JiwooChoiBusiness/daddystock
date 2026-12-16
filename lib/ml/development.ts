import type { KrxSnapshot, MlScoreSnapshot, ShadowRun } from "@/lib/krx/snapshot";
import { strongest } from "./explain";
import { orchestrate } from "./orchestrator";
import { eligible } from "./trading";

function status(run: ShadowRun | undefined, ready: boolean) {
  if (!run) return "미기록";
  if (run.status === "failed") return "계산 실패";
  if (run.status === "overlap") return "학습 기간 중복";
  return ready ? "완료" : "검증 보류";
}

/** 동일한 발표본에서만 종목별 판단을 비교한다. 순위 평균은 별도 모델로 투표하지 않는다. */
export function developmentDay(snap: MlScoreSnapshot, prices: KrxSnapshot | null) {
  const { basDd, rows, inputs, version, savedAt } = snap;
  const names = new Map(prices?.basDd === basDd ? prices.rows.map(r => [r.code, r.name]) : []);
  const { valid, decisions, reason, rule, live, recorded } = orchestrate(snap, basDd);
  const { ML2: ml2, ML3: ml3, ML4: ml4 } = valid;
  const states = {
    ml1: valid.ML1 ? "완료" : rows.length ? "검증 보류" : "대상 없음",
    ml2: ml2 ? "완료" : inputs?.ml2Version ? "검증 보류" : "미기록",
    ml3: status(inputs?.ml3, ml3), ml4: status(inputs?.ml4, ml4),
  };
  const items = rows.map((r, i) => {
    return {
      ...decisions[i], name: names.get(r.code), market: r.market,
      rank: r.rank, rank2: ml2 ? r.rank2 : undefined, rank3: ml3 ? r.rank3 : undefined,
      rank4: ml4 ? r.rank4 : undefined, risk4: ml4 ? r.risk4 : undefined,
      c1: r.c && strongest(r.c), c3: ml3 ? r.c3 : undefined,
      c4: ml4 ? r.c4 : undefined, c4Risk: ml4 ? r.c4Risk : undefined,
    };
  }).sort((a, b) => a.code.localeCompare(b.code));
  return { basDd, version, savedAt, inputs, states, eligible: eligible(snap), items, rule, reason,
    operation: snap.operation, live, recorded };
}
export type DevelopmentDay = ReturnType<typeof developmentDay>;

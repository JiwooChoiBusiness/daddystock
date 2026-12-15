import type { KrxSnapshot, MlScoreSnapshot, ShadowRun } from "@/lib/krx/snapshot";
import { strongest } from "./explain";
import { shadowReady } from "./scorecard";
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
  const n = rows.length, k = Math.max(1, Math.floor(n / 10));
  const ml3 = shadowReady(snap, "ml3"), ml4 = shadowReady(snap, "ml4");
  const ml2 = !!inputs?.ml2Version && rows.every(r => r.rank2 != null && Number.isFinite(r.p2));
  const states = {
    ml1: n ? "완료" : "대상 없음",
    ml2: ml2 ? "완료" : "미기록",
    ml3: status(inputs?.ml3, ml3), ml4: status(inputs?.ml4, ml4),
  };
  const items = rows.map(r => {
    const upper: string[] = [], lower: string[] = [];
    const vote = (model: string, rank?: number) => {
      if (rank == null) return;
      if (rank <= k) upper.push(model);
      else if (rank > n - k) lower.push(model);
    };
    if (r.g === 1) upper.push("ML1");
    if (r.g === -1) lower.push("ML1");
    if (ml2) vote("ML2", r.rank2);
    if (ml3) vote("ML3", r.rank3);
    if (ml4 && r.rank4! <= k) upper.push("ML4");
    if (ml4 && r.risk4! <= k) lower.push("ML4");
    return {
      code: r.code, name: names.get(r.code), market: r.market, upper, lower,
      conflict: upper.some(a => lower.some(b => a !== b)),
      both: upper.includes("ML4") && lower.includes("ML4"),
      rank: r.rank, rank2: ml2 ? r.rank2 : undefined, rank3: ml3 ? r.rank3 : undefined,
      rank4: ml4 ? r.rank4 : undefined, risk4: ml4 ? r.risk4 : undefined,
      c1: r.c && strongest(r.c), c3: ml3 ? r.c3 : undefined,
      c4: ml4 ? r.c4 : undefined, c4Risk: ml4 ? r.c4Risk : undefined,
    };
  }).sort((a, b) => a.code.localeCompare(b.code));
  return { basDd, version, savedAt, inputs, states, eligible: eligible(snap), items };
}
export type DevelopmentDay = ReturnType<typeof developmentDay>;

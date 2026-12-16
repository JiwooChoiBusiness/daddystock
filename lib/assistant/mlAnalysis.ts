import type { MlScoreSnapshot } from "@/lib/krx/snapshot";
import { explain, FACT_KEYS, type Facts } from "@/lib/ml/explain";
import { eligible } from "@/lib/ml/trading";
import { orchestrate } from "@/lib/ml/orchestrator";
import { describeDecision } from "@/lib/ml/consensus";
import { STATE_LABEL, WHY } from "@/lib/ml/policy";
import { source, type Execution } from "./trace";

export type MlEvidence = { model: "ML1" | "통합"; grade: "상위" | "보통" | "주의" | "보류"; reason: string | null; review?: string };

/** 공개 등급과 종목별 교차 검증 요약을 구분한다. 순위, 원점수와 버전은 관리자 기록 전용이다. */
export async function analyzeMl(snap: MlScoreSnapshot, dd: string, codes: string[], run: Execution) {
  return run.measure("agent", "ml", "ML 분석", async e => {
    source(e, "ml", [snap]);
    e.codes = codes;
    const out = new Map<string, MlEvidence>();
    if (snap.basDd !== dd || !eligible(snap)) {
      e.status = "skipped";
      e.note = snap.basDd !== dd ? "분석일과 등급 기준일이 달라요." : "공개 시각 또는 학습 기간을 확인할 수 없어요.";
      return out;
    }
    for (const code of codes) {
      const row = snap.rows.find(r => r.code === code);
      if (!row) continue;
      const facts: Facts | undefined = row.f && Object.fromEntries(FACT_KEYS.map((k, i) => [k, row.f![i]]));
      const grade = row.g === 1 ? "상위" : row.g === -1 ? "주의" : "보통";
      out.set(code, { model: "ML1", grade, reason: explain(row.g, row.c, facts, null).reason });
    }
    e.count = out.size;
    if (out.size !== codes.length) {
      e.status = out.size ? "partial" : "empty";
      e.note = "일부 종목은 등급 산출 대상에 없어요.";
    }
    if (out.size) {
      await run.measure("tool", "ml_cross", "모델 상호 검증", step => {
        const panel = orchestrate(snap, dd, [...out.keys()]);
        step.mlReview = panel;
        step.count = panel.decisions.length;
        step.note = panel.reason ?? (panel.live ? "통합 등급 공개" : "ML1 공개 · 네 모델의 판단은 비교용");
        if (panel.reason) step.status = "skipped";
        for (const d of panel.decisions) {
          const item = out.get(d.code)!;
          const { state, why } = d.verdict;
          const label = STATE_LABEL[state];
          if (panel.live) {
            item.model = "통합";
            item.grade = label;
            item.reason = WHY[why];
            item.review = describeDecision(d);
          } else {
            item.review = "비교용 · " + describeDecision(d) + (panel.reason ? "" :
              " 종합 " + label + " · " + WHY[why]);
          }
        }
      }).catch(() => undefined);
    }
    return out;
  });
}

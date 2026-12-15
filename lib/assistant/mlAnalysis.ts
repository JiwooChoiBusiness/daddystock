import type { MlScoreSnapshot } from "@/lib/krx/snapshot";
import { explain, FACT_KEYS, type Facts } from "@/lib/ml/explain";
import { eligible } from "@/lib/ml/trading";
import { orchestrate } from "@/lib/ml/orchestrator";
import { source, type Execution } from "./trace";

export type MlEvidence = { model: "ML1"; grade: "상위" | "보통" | "주의"; reason: string | null };

/** 종합 분석에서 이미 공개된 등급과 설명만 가져온다. 비교 중인 모델의 출력은 답변·대화 모델에 전달하지 않는다. */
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
      // 같은 질문에서 확인한 발표본으로만 비교한다. 진단 실패는 관리자 기록에만 남긴다.
      await run.measure("tool", "ml_cross", "모델 상호 검증", step => {
        const panel = orchestrate(snap, dd, [...out.keys()]);
        step.mlReview = panel;
        step.count = panel.decisions.length;
        step.note = panel.reason ?? "관리자 비교용 · 답변에는 ML1만 사용";
        if (panel.reason) step.status = "skipped";
      }).catch(() => undefined);
    }
    return out;
  });
}

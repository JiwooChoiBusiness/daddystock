import type { Execution, Trace, TraceEntry } from "./trace";

export class OutOfTime extends Error {}

/** 종합 분석 한 질문의 실제 생성 요청 한도. 번역·HTTP 재시도도 전송 직전에 같은 한도를 쓴다. */
export class GenerationBudget {
  readonly usage: NonNullable<Trace["usage"]> = { calls: 0, limit: 4, tokens: 0, reported: 0 };
  constructor(private run: Execution, readonly deadline: number, limit = 4) {
    this.usage.limit = limit;
    run.trace.usage = this.usage;
  }

  get left() { return this.usage.limit - this.usage.calls; }

  attempt<T>(model: string, title: string, work: (report: (tokens?: number) => void, entry: TraceEntry) => Promise<T>) {
    if (!this.left || Date.now() >= this.deadline) throw new OutOfTime();
    this.usage.calls++;
    return this.run.measure("model", "gemini", title, e => {
      e.model = model;
      return work(tokens => {
        if (tokens == null || !Number.isSafeInteger(tokens) || tokens < 0) return;
        if (e.tokens == null) this.usage.reported++;
        // SSE의 사용량은 누계다. 마지막 값으로 덮어쓴다.
        this.usage.tokens += tokens - (e.tokens ?? 0);
        e.tokens = tokens;
      }, e);
    });
  }
}

// 인스턴스별로 짧게 기억한다. 일시적인 모델 장애와 개별 키의 한도는 구분한다.
const paused = new Map<string, number>();
export function deferModel(model: string, ms = 120_000) {
  paused.set(model, Math.max(paused.get(model) ?? 0, Date.now() + ms));
}

/** 빠른 검색에서 시간 초과·서버 오류가 난 모델은 30분 동안 맨 뒤로
 *  (2026-12-20 아버지 기록: 53개 중 49개가 1·2순위 모델을 15초씩 기다린 뒤 3순위가 1~2초 만에 답 — 평균 24초, 한 번은 55초 넘어 실패) */
export const QUICK_PAUSE_MS = 30 * 60_000;

/** 빠른 검색 모델 순서: 쉬는 모델은 빼지 않고 맨 뒤로 (앞 모델이 다 안 되면 마지막에라도 시도) */
export function quickModels(models: string[], trace: Trace) {
  for (const [id, until] of paused) if (until <= Date.now()) paused.delete(id);
  const late = models.filter(id => paused.has(id));
  if (!late.length || late.length === models.length) return models;
  trace.deferredModels = late;
  return [...models.filter(id => !paused.has(id)), ...late];
}

export function recoveredModel(model: string) {
  paused.delete(model);
}

export function analysisModels(models: string[], trace: Trace) {
  for (const [id, until] of paused) if (until <= Date.now()) paused.delete(id);
  const healthy = models.filter(id => !paused.has(id));
  if (healthy.length && healthy.length !== models.length) trace.deferredModels = models.filter(id => paused.has(id));
  const candidates = healthy.length ? healthy : models;
  // 느린 모델 두 개가 연속으로 계획 예산을 소진하지 않도록 가벼운 모델을 첫 대안으로 둔다.
  const lite = candidates.findIndex(id => id.endsWith("-flash-lite"));
  if (lite <= 1) return candidates;
  return [candidates[0], candidates[lite], ...candidates.slice(1).filter((_, i) => i + 1 !== lite)];
}

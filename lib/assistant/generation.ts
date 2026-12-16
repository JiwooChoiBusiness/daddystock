import type { Execution, Trace } from "./trace";

export class OutOfTime extends Error {}

/** 종합 분석 한 질문의 실제 생성 요청 한도. 번역·HTTP 재시도도 전송 직전에 같은 한도를 쓴다. */
export class GenerationBudget {
  readonly usage: NonNullable<Trace["usage"]> = { calls: 0, limit: 4, tokens: 0, reported: 0 };
  constructor(private run: Execution, readonly deadline: number) {
    run.trace.usage = this.usage;
  }

  get left() { return this.usage.limit - this.usage.calls; }

  attempt<T>(model: string, title: string, work: (report: (tokens?: number) => void) => Promise<T>) {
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
      });
    });
  }
}

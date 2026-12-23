import { getText, putTextTTL, storeEnabled } from "@/lib/server/objectStore";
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

// 2026-12-23: 쉬는 기억이 서버마다 따로라 23:57에 막힌 모델을 00:08에 다른 서버가 또 15초 기다림 → 저장소로 나눔.
// 잇달아 막히는 모델은 30분 → 1시간 → 2시간으로 더 오래 쉼. 한 번 성공하면 처음부터.
interface Rest { until: number; fails: number; at: number }
const rests = new Map<string, Rest>();
const PAUSE_KEY = "assistant:model-pause";
const MAX_PAUSE_MS = 2 * 60 * 60_000;

/** 다른 서버가 남긴 '쉬는 모델'을 가져옴 (늦으면 기다리지 않고 이 서버 기억만) */
export async function loadPauses(waitMs = 400): Promise<void> {
  if (!storeEnabled()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const text = await Promise.race([getText(PAUSE_KEY), new Promise<null>((r) => { timer = setTimeout(() => r(null), waitMs); })]);
    if (text) mergePauses(JSON.parse(text));
  } catch (err) {
    console.info(`[pause] load ${(err as Error).message}`);
  } finally {
    clearTimeout(timer);
  }
}

/** 모델마다 더 최근 기록이 이김 */
export function mergePauses(remote: unknown) {
  if (!remote || typeof remote !== "object") return;
  for (const [id, v] of Object.entries(remote as Record<string, Partial<Rest>>)) {
    const r = { until: Number(v?.until), fails: Number(v?.fails), at: Number(v?.at) };
    if (![r.until, r.fails, r.at].every(Number.isFinite) || r.at <= (rests.get(id)?.at ?? 0)) continue;
    rests.set(id, r);
    if (r.until > Date.now()) paused.set(id, Math.min(r.until, Date.now() + MAX_PAUSE_MS));
    else paused.delete(id);
  }
}

function saveRest(id: string, r: Rest) {
  rests.set(id, r);
  if (storeEnabled()) void putTextTTL(PAUSE_KEY, JSON.stringify(Object.fromEntries(rests)), 86_400).catch((err) => console.info(`[pause] save ${(err as Error).message}`));
}

/** 빠른 검색에서 막힌 모델 쉬게 하기 (모든 서버에) */
export function pauseQuick(model: string) {
  const now = Date.now(), last = rests.get(model);
  const again = last && now - last.at < 60_000; // 같은 질문 안에서 두 번 막힌 것은 한 번으로
  const fails = last && now - last.at < 6 * 60 * 60_000 ? last.fails + (again && last.fails ? 0 : 1) : 1;
  const ms = Math.min(MAX_PAUSE_MS, QUICK_PAUSE_MS * 2 ** (fails - 1));
  deferModel(model, ms);
  saveRest(model, { until: now + ms, fails, at: now });
}

/** 첫 글자를 기다리는 시간: 뒤에 다른 모델이 남았으면 9초 (2026-11-24~12-23 기록: 1·2순위 모델이 성공한 69번 중 10초를 넘긴 적 없음, 실패는 106번이 15초를 다 기다림) */
export const quickIdleMs = (model: string, models: string[]) => (model === models.at(-1) ? 15_000 : 9_000);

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
  if (rests.get(model)?.fails) saveRest(model, { until: 0, fails: 0, at: Date.now() });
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

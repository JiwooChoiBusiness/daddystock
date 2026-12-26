import type { Ctx } from "./tools";

export class AnalysisTimeout extends Error {}

// 요청 내부에서만 공유한다. 종료된 요청의 느린 읽기는 결과나 실행 기록을 수정할 수 없다.
export async function bounded<T>(work: () => Promise<T>, deadline: number): Promise<T> {
  const ms = Math.min(12_000, deadline - Date.now());
  if (ms <= 0) throw new AnalysisTimeout();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new AnalysisTimeout()), ms);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

export function analysisContext(ctx: Ctx, deadline: number): Ctx {
  function series<T>(fetch: (n: number, dd?: string) => Promise<T[]>) {
    const cache = new Map<string, Promise<T[]>>();
    return (n: number, dd?: string) => {
      const key = [n, dd].join("/");
      if (!cache.has(key)) cache.set(key, bounded(() => fetch(n, dd), deadline));
      return cache.get(key)!;
    };
  }
  const long = ctx.longDays && series(n => ctx.longDays!(n));
  return {
    ...ctx,
    longDays: long && ((n = 30) => long(n)),
    daysUntil: ctx.daysUntil && series((n, dd) => ctx.daysUntil!(n, dd!)),
    flowsUntil: ctx.flowsUntil && series((n, dd) => ctx.flowsUntil!(n, dd)),
    indexDays: ctx.indexDays && series(n => ctx.indexDays!(n)),
    derived: ctx.derived && (() => bounded(() => ctx.derived!(), deadline)),
    turns: ctx.turns && (() => bounded(() => ctx.turns!(), deadline)),
    meta: ctx.meta && (() => bounded(() => ctx.meta!(), deadline)),
  };
}

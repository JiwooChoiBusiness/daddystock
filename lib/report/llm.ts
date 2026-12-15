// 리포트 에이전트 전용 Gemini 호출 — 키는 REPORT_GEMINI_API_KEY(쉼표로 여러 개, 앞이 우선), 모델 순서는 데이터 비서와 같은 GEMINI_MODELS.
// 데이터 비서 키와 분리해서 리포트를 많이 만들어도 아버지 데이터 비서가 막히지 않게.
// 체인: 좋은 모델부터, 그 모델을 키 순서대로. 한도(429)·키 오류 → 다음 키 / 시간 초과·서버 오류·없는 모델 → 다음 모델.
import { currentModelChain } from "@/lib/assistant/gemini";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";
const keys = () => (process.env.REPORT_GEMINI_API_KEY ?? "").split(",").map((k) => k.trim()).filter(Boolean);
export const reportConfigured = () => keys().length > 0;

export class Cancelled extends Error {}
export class ModelBusy extends Error {}
class Retry extends Error {
  constructor(message: string, readonly scope: "key" | "model") {
    super(message);
  }
}

type Part = { text?: string; thought?: boolean; functionCall?: { name: string; args?: Record<string, unknown> } };

/** 생각 설정을 거절한 모델 — 생각 강도(low) 거절 → 강도 없이, 생각 요약 거절 → 요약 없이 (데이터 비서 gemini.ts와 같은 방식).
 *  예전엔 한 번 거절되면 그 모델은 생각 설정을 통째로 빼서, 생각 요약을 달라고 해도 안 왔음 (2026-12-15 전략 검증 'AI 생각 과정') */
const noLevel = new Set<string>();
const noThoughts = new Set<string>();

/** 한 턴에서 실제로 답한 모델들 (기록용) */
export interface CallMeta {
  models: string[];
  /** 생각 요약을 달라고 한 호출: 시도마다 모델·생각 설정·받은 생각 조각 수 (관리자 기록 확인용) */
  thinking?: string[];
}

interface Attempt {
  system: string;
  prompt: string;
  tools?: unknown[];
  idleMs: number;
  hardMs: number;
  thinkingLow?: boolean;
  lightFirst?: boolean; // 가벼운 모델부터 (짧은 요약처럼 빨라야 하는 일 — 인플루언서 영상 요약)
  image?: { mime: string; data: string }; // 사진 한 장 (base64) — 차트 캡처 읽기
  onText?: (delta: string) => void;
  /** 생각 요약 단락(**소제목** 단위) — 줄 때만 생각 요약을 받음 (데이터 비서 전략 검증의 'AI 생각 과정', 2026-12-15) */
  onThought?: (section: string) => void;
  signal?: AbortSignal;
  meta?: CallMeta;
}

/** 모델·키 한 조합으로 한 번 (스트리밍으로 받아 글은 onText 로 흘리고, 끝나면 parts 전체) */
async function attempt(model: string, key: string, o: Attempt): Promise<Part[]> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  o.signal?.addEventListener("abort", onAbort);
  const hard = setTimeout(() => ctrl.abort(), o.hardMs);
  let idle = setTimeout(() => ctrl.abort(), o.idleMs);
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => ctrl.abort(), o.idleMs);
  };
  const t0 = Date.now();
  const level = !!o.thinkingLow && !noLevel.has(model);
  const thoughts = !!o.onThought && !noThoughts.has(model);
  const thinkingConfig = level || thoughts ? { ...(level ? { thinkingLevel: "low" } : {}), ...(thoughts ? { includeThoughts: true } : {}) } : null;
  let thoughtBuf = "";
  let thoughtParts = 0;
  const flushThought = () => {
    const t = thoughtBuf.trim();
    thoughtBuf = "";
    if (t) o.onThought?.(t);
  };
  const fail = (e: unknown): never => {
    if (o.signal?.aborted) throw new Cancelled("취소");
    if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw new Retry(`${model} timeout ${Date.now() - t0}ms`, "model");
    throw e;
  };
  try {
    let res: Response;
    try {
      res = await fetch(`${BASE}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: o.system }] },
          contents: [{ role: "user", parts: [...(o.image ? [{ inline_data: { mime_type: o.image.mime, data: o.image.data } }] : []), { text: o.prompt }] }],
          ...(o.tools ? { tools: [{ functionDeclarations: o.tools }] } : {}),
          generationConfig: { temperature: o.tools ? 0.2 : 0.4, ...(thinkingConfig ? { thinkingConfig } : {}) },
        }),
        signal: ctrl.signal,
      });
    } catch (e) {
      return fail(e);
    }
    if (res.status === 429) throw new Retry(`${model} 429`, "key");
    if ([404, 500, 502, 503, 504].includes(res.status)) throw new Retry(`${model} ${res.status}`, "model");
    if (!res.ok || !res.body) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      const msg = body.error?.message ?? "";
      if (res.status === 401 || res.status === 403 || (res.status === 400 && /api key/i.test(msg))) throw new Retry(`key ${res.status}`, "key");
      if (res.status === 400 && thinkingConfig && /think/i.test(msg)) {
        // 같은 모델·같은 키로 바로 다시 — 강도부터 빼고, 그래도 거절하면 생각 요약도 뺌
        if (level) noLevel.add(model);
        else noThoughts.add(model);
        clearTimeout(hard);
        clearTimeout(idle);
        o.signal?.removeEventListener("abort", onAbort);
        return attempt(model, key, o);
      }
      throw new Retry(`${model} ${res.status} ${msg.slice(0, 120)}`, "model");
    }
    const parts: Part[] = [];
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const handle = (json: string) => {
      const chunk = JSON.parse(json) as { candidates?: { content?: { parts?: Part[] } }[]; error?: { code?: number } };
      if (chunk.error) throw new Retry(`${model} ${chunk.error.code ?? 500} stream`, chunk.error.code === 429 ? "key" : "model");
      for (const p of chunk.candidates?.[0]?.content?.parts ?? []) {
        if (p.thought) {
          thoughtParts++;
          if (o.onThought && p.text) {
            if (thoughtBuf.trim() && /^\s*\*\*/.test(p.text)) flushThought(); // 새 소제목 → 앞 단락 내보냄
            thoughtBuf += p.text;
          }
          continue;
        }
        flushThought();
        if (p.functionCall) parts.push({ functionCall: p.functionCall });
        else if (p.text) {
          o.onText?.(p.text);
          const last = parts.at(-1);
          if (last && last.text !== undefined && !last.functionCall) last.text += p.text;
          else parts.push({ text: p.text });
        }
      }
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (value) {
          touch();
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (line.startsWith("data:")) handle(line.slice(5).trim());
          }
        }
        if (done) break;
      }
      if (buf.trim().startsWith("data:")) handle(buf.trim().slice(5).trim());
      flushThought();
    } catch (e) {
      return fail(e);
    }
    if (o.onThought) o.meta?.thinking?.push(`${model} ${JSON.stringify(thinkingConfig)} 생각조각 ${thoughtParts}`);
    console.info(`[report-llm] ${model} 200 ${Date.now() - t0}ms`);
    return parts;
  } finally {
    clearTimeout(hard);
    clearTimeout(idle);
    o.signal?.removeEventListener("abort", onAbort);
  }
}

/** 모델 체인 × 키 체인을 돌며 한 번 성공할 때까지. onReset: 글을 흘리다 실패해 다음 조합으로 처음부터 다시 받을 때 */
async function rotate(o: Attempt, onReset?: () => void): Promise<Part[]> {
  const ks = keys();
  if (!ks.length) throw new ModelBusy("리포트용 Gemini 키(REPORT_GEMINI_API_KEY)가 설정되지 않았어요");
  const chain = await currentModelChain();
  const models = o.lightFirst ? [...chain].reverse() : chain;
  const errors: string[] = [];
  for (const model of models) {
    for (let ki = 0; ki < ks.length; ki++) {
      if (o.signal?.aborted) throw new Cancelled("취소");
      let streamed = false;
      try {
        const parts = await attempt(model, ks[ki], {
          ...o,
          onText: o.onText
            ? (t) => {
                streamed = true;
                o.onText!(t);
              }
            : undefined,
        });
        o.meta?.models.push(model);
        return parts;
      } catch (e) {
        if (e instanceof Cancelled) throw e;
        if (streamed) onReset?.();
        const msg = (e as Error).message;
        errors.push(msg);
        console.info(`[report-llm] ${msg}`);
        if (e instanceof Retry && e.scope === "model") break; // 키를 바꿔도 소용없음 → 다음 모델
        if (!(e instanceof Retry)) break;
      }
    }
  }
  throw new ModelBusy(`AI 모델이 모두 바쁘거나 응답하지 않았어요 (${errors.slice(-2).join(" / ")})`);
}

/** 계획: 함수 호출 (글 답 + 도구 호출 목록) */
export async function generateCalls(
  system: string,
  prompt: string,
  tools: unknown[],
  signal?: AbortSignal,
  meta?: CallMeta,
  quick?: { lightFirst?: boolean; idleMs?: number; hardMs?: number; image?: { mime: string; data: string }; thinkingLow?: boolean; onThought?: (section: string) => void },
) {
  const parts = await rotate({ system, prompt, tools, idleMs: quick?.idleMs ?? 30_000, hardMs: quick?.hardMs ?? 60_000, thinkingLow: quick?.thinkingLow ?? true, signal, meta, lightFirst: quick?.lightFirst, image: quick?.image, onThought: quick?.onThought });
  return {
    text: parts.filter((p) => p.text).map((p) => p.text).join("").trim(),
    calls: parts.filter((p) => p.functionCall).map((p) => ({ name: p.functionCall!.name, args: p.functionCall!.args ?? {} })),
  };
}

/** 작성: 글 스트리밍. onDelta 로 조각을, 다른 조합으로 다시 받기 시작하면 onReset */
export async function streamText(system: string, prompt: string, onDelta: (t: string) => void, onReset: () => void, signal?: AbortSignal, meta?: CallMeta): Promise<string> {
  const parts = await rotate({ system, prompt, idleMs: 60_000, hardMs: 200_000, onText: onDelta, signal, meta }, onReset);
  return parts.filter((p) => p.text).map((p) => p.text).join("");
}

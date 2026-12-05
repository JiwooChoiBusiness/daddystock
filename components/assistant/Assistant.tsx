"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import BottomSheet from "@/components/ui/BottomSheet";

// 데이터 비서: 우리 데이터(연속·수급·반등 패턴·ML 등급·종목 시세)를 조회해 짧게 답한다. 이어지는 질문 가능.

type Card = { code: string; name: string; market: "KOSPI" | "KOSDAQ"; sub: string };
type Step =
  | { type: "model"; model: string; note?: string }
  | { type: "thought"; text: string }
  | { type: "tool"; title: string; detail: string; result: string };
type Msg = {
  role: "user" | "assistant";
  text: string;
  lastQuery?: string;
  cards?: { title: string; items: Card[] };
  error?: boolean;
  steps?: Step[];
  model?: string;
  elapsedMs?: number;
  /** 생각 중 (답 아직 없음) */
  pending?: boolean;
  /** 생각 과정 펼침 — 생각 중엔 펼치고, 답이 오면 접는다 */
  open?: boolean;
};

/** "gemini-3.6-flash" → "Gemini 3.6 Flash" */
const modelLabel = (id: string) => id.split("-").map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
const secs = (ms: number) => `${(ms / 1000).toFixed(1)}초`;

const SUFFIX = { KOSPI: ".KS", KOSDAQ: ".KQ" } as const;

/** **굵게** → <b> (그 외 마크다운 기호는 쓰지 않음) */
function inline(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") && part.length > 4 ? <b key={i}>{part.slice(2, -2)}</b> : part
  );
}

const RULE = /^\s*(?:-{3,}|\*{3,})\s*$/;
const HEADING = /^\s*#{1,6}\s+(.*)$/;
const BULLET = /^(\s*)[*\-•]\s+(.*)$/;

/** AI 답변의 간단한 마크다운(소제목·글머리표·구분선·굵게)을 읽기 좋게 */
function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((raw, i) => {
        const line = raw.trimEnd();
        if (!line.trim()) return <div key={i} className="h-2" />;
        if (RULE.test(line)) return <hr key={i} className="my-2 border-subtle" />;
        const h = HEADING.exec(line);
        if (h) return <div key={i} className="mt-1 font-bold">{inline(h[1].replace(/\*\*/g, ""))}</div>;
        const li = BULLET.exec(line);
        if (li)
          return (
            <div key={i} className={`flex gap-1.5 ${li[1].length >= 2 ? "pl-4" : ""}`}>
              <span className="shrink-0 text-tertiary">•</span>
              <span>{inline(li[2])}</span>
            </div>
          );
        return <div key={i}>{inline(line)}</div>;
      })}
    </>
  );
}
/** 생각 중 지금 무엇을 하는지 (Gemini는 생각을 한 덩어리로 늦게 보내서, 조용한 구간에 진행 단계를 알려줌) */
function phaseOf(steps: Step[]): string {
  const last = steps[steps.length - 1];
  if (!last || last.type === "model") return "질문을 읽고 어떤 데이터를 찾을지 정하는 중…";
  if (last.type === "tool") return "찾은 결과를 읽고 답을 정리하는 중…";
  return "AI가 생각을 이어가는 중…";
}

/** 생각 과정: 모델 시작·전환, AI 생각 요약, 실제 조회(조건 → 결과) */
function StepsView({ steps }: { steps: Step[] }) {
  return (
    <ol className="space-y-2.5">
      {steps.map((st, i) =>
        st.type === "model" ? (
          <li key={i} className="text-[12px] text-tertiary">
            {st.note && <div className="text-down">⚠ {st.note.replace(/gemini-[\w.-]+/g, (id) => modelLabel(id))}</div>}{modelLabel(st.model)}로 AI 생각 시작
          </li>
        ) : st.type === "thought" ? (
          <li key={i} className="text-[12.5px] leading-relaxed text-tertiary">
            <div className="mb-0.5 text-[11px] font-semibold">AI 생각</div>
            <RichText text={st.text} />
          </li>
        ) : (
          <li key={i} className="text-[12.5px] leading-relaxed text-tertiary">
            <div className="font-semibold text-secondary">조회 · {st.title}</div>
            {st.detail && <div>조건: {st.detail}</div>}
            <div>→ {st.result}</div>
          </li>
        )
      )}
    </ol>
  );
}

const EXAMPLES = ["오늘 장 요약해줘", "외국인이 3일 연속 산 종목 중 ML 상위", "삼성전자 수급 어때?", "3개월간 많이 오른 종목 (거래대금 100억+)", "반등 패턴 종목 알려줘"];

export default function Assistant() {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [clock, setClock] = useState<{ startedAt: number; now: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null); // 스크롤되는 곳은 대화 목록 하나뿐
  const lastRef = useRef<HTMLDivElement>(null); // 마지막 답 메시지
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/assistant")
      .then((r) => r.json())
      .then((b: { configured?: boolean }) => !cancelled && setEnabled(!!b.configured))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // 자동 스크롤: 생각하는 동안은 맨 아래(새 단계 보이게), 답이 오면 그 답의 시작이 보이게.
  // 생각 과정 펼치기·접기로는 움직이지 않는다 (키에 펼침 상태가 없음)
  const tail = msgs[msgs.length - 1];
  const scrollKey = `${msgs.length}|${tail?.steps?.length ?? 0}|${tail?.pending ? "p" : "d"}`;
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const last = msgs[msgs.length - 1];
    if (last?.role === "assistant" && !last.pending && lastRef.current) {
      list.scrollTop += lastRef.current.getBoundingClientRect().top - list.getBoundingClientRect().top - 8;
    } else {
      list.scrollTop = list.scrollHeight;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scrollKey가 바뀔 때만
  }, [scrollKey]);

  /** 마지막(진행 중) 답 메시지를 그 자리에서 고친다 */
  const patchLast = (patch: Partial<Msg>) => setMsgs((m) => m.map((x, i) => (i === m.length - 1 ? { ...x, ...patch } : x)));
  const toggle = (idx: number) => setMsgs((m) => m.map((x, i) => (i === idx ? { ...x, open: !x.open } : x)));

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const history = [...msgs, { role: "user" as const, text: q }]
      .filter((m) => !m.error && !m.pending)
      .map(({ role, text, lastQuery }) => ({ role, text, lastQuery }));
    // 질문 + 생각 중인 답 자리 (생각 과정이 여기서 펼쳐졌다가 답이 오면 접힘)
    setMsgs((m) => [...m, { role: "user", text: q }, { role: "assistant", text: "", pending: true, open: true, steps: [] }]);
    setInput("");
    setBusy(true);
    const startedAt = Date.now();
    const steps: Step[] = [];
    setClock({ startedAt, now: startedAt });
    const timer = setInterval(() => setClock((c) => (c ? { ...c, now: Date.now() } : c)), 500);
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ history, stream: true }),
      });
      if (!res.ok || !res.body) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error?.message ?? "답을 가져오지 못했어요");
      }
      // 줄 단위 JSON: step(생각 과정) … done(답) | error
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      type Reply = { text: string; lastQuery?: string; cards?: Msg["cards"]; model: string };
      let done = null as Reply | null;
      for (;;) {
        const { value, done: end } = await reader.read();
        if (value) buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line) as { type: string; step?: Step; reply?: Reply; message?: string };
          if (ev.type === "step" && ev.step) {
            steps.push(ev.step);
            patchLast({ steps: [...steps] });
          } else if (ev.type === "done") done = ev.reply ?? null;
          else if (ev.type === "error") throw new Error(ev.message ?? "답을 가져오지 못했어요");
        }
        if (end) break;
      }
      if (!done) throw new Error("답을 가져오지 못했어요");
      const d: Reply = done;
      patchLast({ text: d.text, lastQuery: d.lastQuery, cards: d.cards, model: d.model, steps, elapsedMs: Date.now() - startedAt, pending: false, open: false });
    } catch (e) {
      patchLast({ text: (e as Error).message, error: true, steps, elapsedMs: Date.now() - startedAt, pending: false, open: false });
    } finally {
      clearInterval(timer);
      setClock(null);
      setBusy(false);
    }
  }

  if (!enabled) return null; // 키 미설정이면 버튼 숨김

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label="데이터 비서 열기"
        className="fixed bottom-[calc(72px+env(safe-area-inset-bottom))] right-4 z-30 flex h-12 items-center gap-1.5 rounded-full bg-accent px-4 text-[14px] font-bold text-white shadow-lg"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        데이터 비서
      </button>

      <BottomSheet open={open} onClose={() => setOpen(false)} title="데이터 비서">
        <div className="flex h-[calc(75dvh-84px)] flex-col px-5 pb-1">
          <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2">
            {msgs.length === 0 && (
              <div>
                <p className="text-[13px] leading-relaxed text-secondary">
                  연속 상승·하락, 수급, 기간 수익률(최대 6개월), 반등 패턴, ML 등급, 종목 시세를 찾아서 요약해 드려요. 이어서 &ldquo;그중 코스닥만&rdquo;처럼 물어봐도 돼요.
                </p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {EXAMPLES.map((e) => (
                    <button key={e} onClick={() => send(e)} className="rounded-full bg-surface px-3 py-1.5 text-[13px] text-secondary">
                      {e}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) =>
              m.role === "user" ? (
                <div key={i} className="mt-3 flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-[14px] text-white">{m.text}</div>
                </div>
              ) : (
                <div key={i} ref={i === msgs.length - 1 ? lastRef : undefined} className="mt-3">
                  {(m.pending || (m.steps && m.steps.length > 0)) && (
                    <div className="mb-1.5 max-w-[92%]">
                      {m.pending ? (
                        <div className="animate-pulse pl-1 text-[12px] font-semibold text-tertiary">
                          AI가 생각하는 중… {clock ? secs(clock.now - clock.startedAt) : ""}
                        </div>
                      ) : (
                        <button onClick={() => toggle(i)} className="pl-1 text-[12px] font-semibold text-secondary">
                          {m.open ? "▾ AI 생각 과정 접기" : "▸ AI 생각 과정 보기"} · {(m.steps ?? []).filter((x) => x.type !== "model").length}단계
                        </button>
                      )}
                      {/* 같은 블록이 그 자리에서 접힌다 (높이 애니메이션) */}
                      <div className={`grid transition-[grid-template-rows] duration-500 ease-out ${m.open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                        <div className="overflow-hidden">
                          {/* 왼쪽 세로줄 안이 생각 과정 — 답(말풍선)과 구분 */}
                          <div className="ml-1.5 mt-1.5 border-l-2 border-subtle pl-3">
                            <StepsView steps={m.steps ?? []} />
                            {m.pending && <div className="mt-2.5 animate-pulse text-[12px] text-tertiary">{phaseOf(m.steps ?? [])}</div>}
                            {!m.pending && (
                              <button onClick={() => toggle(i)} className="mt-2.5 pb-1 text-[12px] font-semibold text-secondary">
                                ▴ 접기
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  {!m.pending && m.steps && m.steps.length > 0 && <div className="mb-1 mt-2 pl-1 text-[12px] font-bold text-accent">답변</div>}
                  {!m.pending && (
                    <div className={`max-w-[92%] break-words rounded-2xl rounded-bl-md bg-surface px-3.5 py-2.5 text-[14px] leading-relaxed ${m.error ? "text-down" : ""}`}>
                      <RichText text={m.text} />
                    </div>
                  )}
                  {(m.model || m.elapsedMs != null) && (
                    <div className="mt-1 pl-1 text-[11px] text-tertiary">
                      {m.model ? modelLabel(m.model) : ""}
                      {m.model && m.elapsedMs != null ? " · " : ""}
                      {m.elapsedMs != null ? secs(m.elapsedMs) : ""}
                    </div>
                  )}
                  {m.cards && m.cards.items.length > 0 && (
                    <div className="mt-1.5 max-w-[92%] rounded-2xl border border-subtle px-3.5 py-2">
                      <div className="text-[12px] font-semibold text-tertiary">{m.cards.title}</div>
                      <ul className="divide-y divide-subtle">
                        {m.cards.items.map((c) => (
                          <li key={c.code}>
                            <Link href={`/stock/${c.code}${SUFFIX[c.market]}`} onClick={() => setOpen(false)} className="flex items-center justify-between gap-2 py-2">
                              <span className="truncate text-[14px] font-semibold">{c.name}</span>
                              <span className="tabular shrink-0 text-[12px] text-tertiary">{c.sub}</span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )
            )}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="mt-2 flex gap-2"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="예: 기관이 연속으로 판 종목은?"
              maxLength={300}
              className="h-11 min-w-0 flex-1 rounded-xl bg-surface px-3.5 text-[14px] outline-none placeholder:text-tertiary"
            />
            <button type="submit" disabled={busy || !input.trim()} className="h-11 shrink-0 rounded-xl bg-accent px-4 text-[14px] font-bold text-white disabled:opacity-40">
              보내기
            </button>
          </form>
          <p className="mt-1.5 text-[11px] text-tertiary">
            저장된 KRX 데이터로 찾아 요약해요. AI가 틀릴 수 있고, 투자 판단은 직접 해주세요.
            {msgs.length > 0 && (
              <button onClick={() => setMsgs([])} className="ml-2 underline">
                새 대화
              </button>
            )}
          </p>
        </div>
      </BottomSheet>
    </>
  );
}

"use client";

import { usePathname, useRouter } from "next/navigation";
import { useMe } from "@/lib/hooks/useIsAdmin";
import MiniCandles, { useMiniCandles } from "./MiniCandles";
import { useEffect, useMemo, useRef, useState } from "react";
import { getKrxName } from "@/lib/krx/search";
import { deleteChat, getCurrentChatId, listChats, newChatId, saveChat, setCurrentChat, type StoredChat } from "@/lib/storage/chats";
import { storageGet, storageSet } from "@/lib/storage/store";
import { logThumb, photoPayload, shrinkImage, type ShrunkImage } from "@/lib/assistant/shrinkImage";
import { readCandlePixels, readPhoto } from "@/lib/assistant/candlePixels";
import { describePattern, encodePattern, fillBar, nextColor, olderBar, recolorBar, requestedCount, type PatternBar as Bar } from "@/lib/assistant/candleMatch";
import { parseCandleQuery } from "@/lib/assistant/candleQuery";
import { isMode, type Mode, type Routing } from "@/lib/assistant/modes";
import type { Analysis } from "@/lib/assistant/analysis";
import type { StrategyReport } from "@/lib/assistant/strategy";
import { FALLBACK_MODES, ModePicker, strategyChoices, TargetPicker, type ModeOption } from "./ModePicker";
import { AgentList, mergeAgent, RoutingLabel, runningAgent, type AgentRow } from "./RunProgress";
import AnalysisCard from "./AnalysisCard";
import StrategyCard from "./StrategyCard";
import SummaryStatus from "./SummaryStatus";
import type { SummaryKind, SummaryTicket } from "@/lib/assistant/summary";

// 데이터 비서: 우리 데이터(연속·수급·반등 패턴·ML 등급·종목 시세)를 조회해 짧게 답한다. 이어지는 질문 가능.
// 폰은 전체 화면 + 왼쪽 서랍(지난 대화), 태블릿·PC는 큰 창 + 접히는 사이드바. 대화는 이 기기 IndexedDB에만 저장(lib/storage/chats).

type Card = { code: string; name: string; market: "KOSPI" | "KOSDAQ"; sub: string; sub2?: string; chg?: number; tv?: number; per?: number; near?: boolean; bars?: [number, number, number, number][] };
/** 차트 사진에서 읽은 봉 (0~100) — 목록 위에 '읽은 모양'으로 */
type PatternBar = { color: string; o: number; h: number; l: number; c: number };
type Cards = { title: string; items: Card[]; pattern?: PatternBar[] };
type Step =
  | { type: "model"; model: string; note?: string }
  | { type: "thought"; text: string; source?: "model" }
  | { type: "analysis"; title: string; result: string }
  | { type: "tool"; title: string; detail: string; result: string }
  | { type: "result"; cards: Cards; conditions: string[]; basDd?: string };
type Msg = {
  role: "user" | "assistant";
  text: string;
  /** 질문에 붙인 차트 사진 미리보기 (작은 JPEG data URL — 원본은 보내기만 하고 저장 안 함) */
  thumb?: string;
  lastQuery?: string;
  cards?: Cards;
  /** 실제로 찾은 조건 (조건 칩 — ×로 빼고 다시 찾기) */
  conditions?: string[];
  error?: boolean;
  summary?: SummaryKind;
  retry?: SummaryTicket;
  retryNotice?: string;
  steps?: Step[];
  model?: string;
  elapsedMs?: number;
  /** 답의 데이터 기준일 (YYYYMMDD) */
  basDd?: string;
  /** [대시보드로 만들기] 처리 중 */
  dashBusy?: boolean;
  /** 서버 질문 기록 번호 ("이상해요" 표시용) */
  logId?: string;
  logDay?: string;
  flagged?: boolean;
  /** 생각 중 (답 아직 없음) */
  pending?: boolean;
  /** 생각 과정 펼침 — 생각 중엔 펼치고, 답이 오면 접는다 */
  open?: boolean;
  /** 이 질문에 고른 분석 방식 (질문·답 모두에 남겨 대화를 다시 열 때 복원) */
  mode?: Mode;
  /** 서버가 정한 실제 방식 (자동 → 종합 분석 등) */
  routing?: Routing;
  /** 서버가 보낸 에이전트 실행 상태 (받은 것만) */
  agents?: AgentRow[];
  /** 종합 분석 결과 (reply.analysis) */
  analysis?: Analysis;
  /** 전략 검증 결과 (reply.strategy) */
  strategy?: StrategyReport;
};

/** 대화를 다시 열 때 마지막 질문의 방식으로 (없으면 기본값) */
const modeOf = (msgs: Msg[], fallback: Mode): Mode => [...msgs].reverse().find((m) => m.role === "user" && m.mode)?.mode ?? fallback;

/** "gemini-3.6-flash" → "Gemini 3.6 Flash" */
const modelLabel = (id: string) => id.split("-").map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
type Reply = Pick<Msg, "text" | "lastQuery" | "cards" | "conditions" | "model" | "basDd" | "logId" | "logDay" | "routing" | "analysis" | "strategy" | "summary" | "retry">;

async function readReply(res: Response, patch: (p: Partial<Msg>) => void, steps: Step[], state: { agents: AgentRow[] }): Promise<Reply> {
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message ?? "답을 가져오지 못했어요");
  }
  // 줄 단위 JSON: step(생각 과정) … done(답) | error
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let done = null as Reply | null;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const ev = JSON.parse(line) as { type: string; step?: Step; reply?: Reply; message?: string; routing?: Routing; agent?: AgentRow };
      if (ev.type === "routing" && ev.routing) patch({ routing: ev.routing });
      else if (ev.type === "agent" && ev.agent) {
        state.agents = mergeAgent(state.agents, ev.agent);
        patch({ agents: state.agents });
      } else if (ev.type === "step" && ev.step?.type === "result") {
        // 종합 분석 중에는 목록이 도착해도 뒤따르는 검증과 모델 요약을 계속 보여 준다.
        patch({ cards: ev.step.cards, conditions: ev.step.conditions, basDd: ev.step.basDd,
          open: state.agents.some(a => a.name === "analysis" && a.status === "running") });
      } else if (ev.type === "step" && ev.step) {
        steps.push(ev.step);
        patch({ steps: [...steps] });
      } else if (ev.type === "done") done = ev.reply ?? null;
      else if (ev.type === "error") throw new Error(ev.message ?? "답을 가져오지 못했어요");
    }
    if (end) break;
  }
  if (!done) throw new Error("답을 가져오지 못했어요");
  return done;
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}초`;

/** 벽시계가 보정되어도 경과 시간은 뒤로 가지 않게 한다. */
function requestTimer(onTick?: (ms: number) => void) {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const timer = onTick && setInterval(() => onTick(elapsed()), 500);
  return { elapsed, stop: () => clearInterval(timer) };
}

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
            {st.note && <div className="text-down">{st.note.replace(/gemini-[\w.-]+/g, (id) => modelLabel(id))}</div>}{modelLabel(st.model)}로 AI 생각 시작
          </li>
        ) : st.type === "thought" ? (
          <li key={i} className="text-[12.5px] leading-relaxed text-tertiary">
            <div className="mb-0.5 text-[11px] font-semibold">{st.source === "model" ? "AI 생각 요약" : "진행 내용"}</div>
            <RichText text={st.text} />
          </li>
        ) : st.type === "analysis" ? (
          <li key={i} className="text-[12.5px] leading-relaxed text-secondary">
            <div className="mb-0.5 font-semibold text-accent">{st.title}</div>
            <div className="whitespace-pre-line">{st.result}</div>
          </li>
        ) : st.type === "result" ? null : (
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

/** "20261204" → "12월 4일" */
const ddLabel = (dd?: string) => (dd && dd.length === 8 ? `${Number(dd.slice(4, 6))}월 ${Number(dd.slice(6, 8))}일` : "");
/** 저장 시각 → "12/5 19:30" */
const whenLabel = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
/** 이 기기 번호 (질문 기록에서 어느 폰인지 구분용, 무작위) */
function deviceId(): string {
  let id = storageGet<string>("deviceId", "");
  if (!id) {
    id = `d${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    storageSet("deviceId", id);
  }
  return id;
}

const isWide = () => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches;

const PER_PAGE = 10;
type SortKey = "base" | "chg" | "tv" | "per";

/** 종목 카드: 10개씩 페이지, 정렬(기본·오늘 등락·거래대금·기간 수익률), 종목명 검색 */
/** 칩 글자 줄이기: '2026-11-12 종가 → 2026-12-11 종가 (21거래일) 수익률 10% 이상' → '21거래일 수익률 10% 이상' */
const shortCond = (c: string) => c.replace(/\d{4}-\d{2}-\d{2} 종가 → \d{4}-\d{2}-\d{2} 종가 \((\d+)거래일\)/, "$1거래일").replace(/^가격 정확히 /, "");

/** 실제로 찾은 조건을 버튼으로 — ×를 누르면 그 조건만 빼고 다시, 시장은 코스피·코스닥 고르기. 기본 조건은 회색 (2026-12-12) */
function ConditionChips({ conditions, busy, onSend }: { conditions: string[]; busy: boolean; onSend: (q: string) => void }) {
  const [pickMarket, setPickMarket] = useState(false);
  const list = conditions.filter((c) => !c.startsWith("조건 없음"));
  const market = list.find((c) => c === "코스피" || c === "코스닥");
  const rest = list.filter((c) => c !== market);
  const chip = (isDefault: boolean) => `inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-[12px] ${isDefault ? "bg-surface text-tertiary" : "bg-accent-bg text-accent"}`;
  const x = (label: string, q: string) => (
    <button disabled={busy} onClick={() => onSend(q)} aria-label={`${label} 빼고 다시 찾기`} className="-mr-1 shrink-0 px-1 font-bold disabled:opacity-40">
      ×
    </button>
  );
  return (
    <div className="mt-2 flex max-w-[92%] flex-wrap items-center gap-1.5">
      {rest.map((c) => {
        const isDefault = c.includes("(기본 조건)");
        return (
          <span key={c} className={chip(isDefault)}>
            <span className="min-w-0 truncate">{shortCond(c.replace(" (기본 조건)", ""))}</span>
            {x(c, isDefault ? "거래대금 조건 없이 전체로 다시 찾아줘" : `'${c}' 조건은 빼고 다시 찾아줘`)}
          </span>
        );
      })}
      {market ? (
        <span className={chip(false)}>
          {market}만
          {x(market, "코스피·코스닥 전체로 다시 찾아줘")}
        </span>
      ) : pickMarket ? (
        <>
          {["코스피", "코스닥"].map((mk) => (
            <button key={mk} disabled={busy} onClick={() => onSend(`그중 ${mk}만`)} className="rounded-full border border-subtle px-2.5 py-1 text-[12px] text-secondary disabled:opacity-40">
              {mk}만
            </button>
          ))}
        </>
      ) : (
        <button onClick={() => setPickMarket(true)} disabled={busy} className={`${chip(true)} disabled:opacity-40`}>
          전체 시장 ▾
        </button>
      )}
    </div>
  );
}

function CardList({ cards, onPick }: { cards: Cards; onPick: (c: Card) => void }) {
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState<SortKey>("base");
  const [q, setQ] = useState("");
  const [loose, setLoose] = useState(false);
  const many = cards.items.length > PER_PAGE;
  const hasPer = cards.items.some((c) => c.per != null);
  const sorts: [SortKey, string][] = [["base", "기본"], ["chg", "오늘 등락"], ["tv", "거래대금"], ...(hasPer ? ([["per", "기간 수익률"]] as [SortKey, string][]) : [])];
  // 차트 모양 찾기: 모양·간격까지 닮은 것만 먼저, 누르면 봉 색 순서만 같은 것까지 (2026-12-23)
  const nearN = cards.items.filter((c) => c.near).length;
  const tiers = nearN > 0 && nearN < cards.items.length;
  const pool = tiers && !loose ? cards.items.filter((c) => c.near) : cards.items;
  const filtered = q ? pool.filter((c) => c.name.includes(q) || c.code.includes(q)) : pool;
  const sorted = sort === "base" ? filtered : [...filtered].sort((a, b) => (b[sort] ?? -Infinity) - (a[sort] ?? -Infinity));
  const pages = Math.max(1, Math.ceil(sorted.length / PER_PAGE));
  const cur = Math.min(page, pages - 1);
  const shown = sorted.slice(cur * PER_PAGE, cur * PER_PAGE + PER_PAGE);
  // 페이지 번호는 최대 5개만 (지금 페이지 주변)
  const start = Math.max(0, Math.min(cur - 2, pages - 5));
  const nums = Array.from({ length: Math.min(5, pages) }, (_, i) => start + i);
  const go = (p: number) => setPage(Math.max(0, Math.min(pages - 1, p)));
  const mini = useMiniCandles(shown.filter((c) => !c.bars).map((c) => c.code)); // 보이는 10개만 미니 봉 (차트 모양 찾기는 맞춘 구간을 이미 받음)
  const pat = cards.pattern;
  const barsN = pat?.length ?? 8;
  const miniW = Math.min(132, Math.max(84, barsN * 10));

  return (
    <div className="mt-1.5 max-w-[92%] rounded-2xl border border-subtle px-3.5 py-2">
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0 text-[12px] font-semibold text-tertiary">{cards.title}</div>
        {many && (
          <div className="tabular shrink-0 text-[11px] text-tertiary">
            {sorted.length === 0 ? "0" : `${cur * PER_PAGE + 1}–${cur * PER_PAGE + shown.length}`} / {sorted.length.toLocaleString("ko-KR")}
          </div>
        )}
      </div>
      {tiers && (
        <div className="mt-1.5 flex gap-1" role="group" aria-label="닮은 정도">
          {([[false, "간격까지 닮은 것", nearN], [true, "색만 같은 것도", cards.items.length]] as const).map(([v, label, n]) => (
            <button
              key={label}
              onClick={() => {
                setLoose(v);
                setPage(0);
              }}
              aria-pressed={loose === v}
              className={`min-h-9 flex-1 rounded-xl px-2 text-[12.5px] ${loose === v ? "bg-fill font-semibold text-primary" : "bg-surface text-tertiary"}`}
            >
              {label} <span className="tabular">{n.toLocaleString("ko-KR")}</span>
            </button>
          ))}
        </div>
      )}
      {many && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {sorts.map(([k, label]) => (
            <button
              key={k}
              onClick={() => {
                setSort(k);
                setPage(0);
              }}
              className={`rounded-full px-2.5 py-1 text-[11.5px] ${sort === k ? "bg-fill font-semibold text-primary" : "bg-surface text-tertiary"}`}
            >
              {label}
            </button>
          ))}
          <input
            value={q}
            onChange={(e) => {
              setQ(e.target.value.trim());
              setPage(0);
            }}
            placeholder="종목명 검색"
            className="h-7 min-w-0 flex-1 basis-24 rounded-full bg-surface px-3 text-[12px] outline-none placeholder:text-tertiary"
          />
        </div>
      )}
      {pat && pat.length > 0 && (
        <div className="mt-1.5 flex items-center gap-2.5 rounded-xl bg-surface px-3 py-2">
          <span className="min-w-0 flex-1 text-[12px] text-secondary">
            <b className="text-primary">사진에서 읽은 모양</b>
            <span className="block text-tertiary">봉 {pat.length}개 · 오른쪽이 오늘</span>
          </span>
          <MiniCandles data={pat.map((b) => [b.o, b.h, b.l, b.c])} count={barsN} width={miniW} height={40} />
        </div>
      )}
      <ul className="divide-y divide-subtle">
        {shown.map((c, i) => (
          <li key={c.code}>
            <button onClick={() => onPick(c)} className="flex w-full items-center gap-2.5 py-2 text-left">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-semibold">
                  {many && <span className="tabular mr-1.5 text-[12px] font-normal text-tertiary">{cur * PER_PAGE + i + 1}</span>}
                  {c.name}
                </span>
                <span className="tabular block truncate text-[12px] text-tertiary">{c.sub}</span>
                {c.sub2 && <span className="tabular block truncate text-[12px] text-tertiary">{c.sub2}</span>}
              </span>
              {c.bars ? <MiniCandles data={c.bars} count={barsN} width={miniW} /> : <MiniCandles data={mini.get(c.code)} />}
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="py-3 text-[12px] text-tertiary">검색 결과가 없어요</li>}
      </ul>
      {pages > 1 && (
        <div className="mt-1 flex items-center justify-center gap-1 pb-1">
          <button onClick={() => go(cur - 1)} disabled={cur === 0} aria-label="이전 페이지" className="rounded-lg px-2.5 py-1 text-[13px] text-secondary disabled:opacity-30">
            ‹
          </button>
          {nums.map((p) => (
            <button
              key={p}
              onClick={() => go(p)}
              className={`tabular min-w-8 rounded-lg px-2 py-1 text-[13px] ${p === cur ? "bg-fill font-bold text-primary" : "text-tertiary"}`}
            >
              {p + 1}
            </button>
          ))}
          <button onClick={() => go(cur + 1)} disabled={cur === pages - 1} aria-label="다음 페이지" className="rounded-lg px-2.5 py-1 text-[13px] text-secondary disabled:opacity-30">
            ›
          </button>
        </div>
      )}
    </div>
  );
}

/** 지난 대화 목록 (사이드바·서랍 공용) */
/** 봉 하나 그림 (0~100 → 세로). 양 빨강·음 파랑·도지 회색 가로줄 */
function BarGlyph({ b }: { b: Bar }) {
  const y = (v: number) => 100 - v;
  const top = y(Math.max(b.o, b.c)), bot = y(Math.min(b.o, b.c));
  const cls = b.color === "양" ? "text-up" : b.color === "음" ? "text-down" : "text-secondary";
  return (
    <svg viewBox="0 0 20 100" preserveAspectRatio="none" className={`h-10 w-5 ${cls}`} aria-hidden="true">
      <line x1="10" x2="10" y1={y(b.h)} y2={y(b.l)} stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      {b.color === "도" ? (
        <line x1="2" x2="18" y1={top} y2={top} stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      ) : (
        <rect x="3" width="14" y={top} height={Math.max(4, bot - top)} fill="currentColor" />
      )}
    </svg>
  );
}

/** 직접 고치기 (2026-12-16): 봉을 누르면 양 → 음 → 도, 못 읽은 자리('?')는 눌러서 채움, 왼쪽 +/−로 오래된 쪽 봉 더하기·빼기. 오른쪽 끝이 오늘 */
function CandleEditor({ bars, onChange }: { bars: (Bar | null)[]; onChange: (b: (Bar | null)[]) => void }) {
  const box = "flex h-14 w-9 shrink-0 flex-col items-center justify-center rounded-md";
  const near = (i: number, d: 1 | -1) => {
    for (let j = i + d; j >= 0 && j < bars.length; j += d) if (bars[j]) return bars[j];
    return null;
  };
  // 봉이 많아 옆으로 넘치면 처음엔 오른쪽 끝(오늘)부터 보이게 (+로 왼쪽에 더할 땐 그대로)
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (row.current) row.current.scrollLeft = row.current.scrollWidth;
  }, []);
  return (
    <div className="mt-2">
      <div ref={row} className="flex items-stretch gap-1 overflow-x-auto pb-1">
        <button type="button" onClick={() => onChange([olderBar(bars.find(Boolean) ?? undefined), ...bars])} aria-label="왼쪽(더 오래된 쪽)에 봉 더하기" className={`${box} border border-dashed border-[var(--border-subtle)] text-[18px] text-tertiary`}>
          +
        </button>
        {bars.length > 2 && (
          <button type="button" onClick={() => onChange(bars.slice(1))} aria-label="맨 왼쪽 봉 빼기" className={`${box} border border-dashed border-[var(--border-subtle)] text-[18px] text-tertiary`}>
            −
          </button>
        )}
        {bars.map((b, i) => {
          const day = i === bars.length - 1 ? "오늘" : `${bars.length - i - 1}일 전`;
          return b ? (
            <button
              key={i}
              type="button"
              onClick={() => onChange(bars.map((x, j) => (j === i && x ? recolorBar(x, nextColor(x.color)) : x)))}
              aria-label={`${day} ${b.color === "도" ? "도지" : `${b.color}봉`} — 눌러서 바꾸기`}
              className={`${box} bg-base`}
            >
              <BarGlyph b={b} />
              <span className={`text-[10px] leading-tight ${i === bars.length - 1 ? "font-semibold text-primary" : "text-tertiary"}`}>{i === bars.length - 1 ? "오늘" : b.color}</span>
            </button>
          ) : (
            <button
              key={i}
              type="button"
              onClick={() => onChange(bars.map((x, j) => (j === i ? fillBar(near(i, -1), near(i, 1)) : x)))}
              aria-label={`${day} 못 읽은 봉 — 눌러서 채우기`}
              className={`${box} border-2 border-dashed border-[var(--accent)] text-[16px] font-bold text-accent`}
            >
              ?<span className="text-[10px] font-normal leading-tight">{i === bars.length - 1 ? "오늘" : "채우기"}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-0.5 text-[11.5px] leading-snug text-tertiary">
        왼쪽이 오래된 봉, 오른쪽 끝이 오늘이에요. 틀린 봉은 눌러서 양봉 → 음봉 → 도지로 바꿔요.{bars.some((b) => !b) ? " '?'는 폰이 못 읽은 자리예요 — 눌러서 채워요." : ""}
      </p>
    </div>
  );
}

function ChatList({
  chats,
  currentId,
  busy,
  onNew,
  onPick,
  onDelete,
}: {
  chats: StoredChat<Msg>[];
  currentId: string | null;
  busy: boolean;
  onNew: () => void;
  onPick: (c: StoredChat<Msg>) => void;
  onDelete: (c: StoredChat<Msg>) => void;
}) {
  return (
    <div className="flex h-full flex-col">
      <button onClick={onNew} disabled={busy} className="m-3 h-10 shrink-0 rounded-xl bg-accent text-[14px] font-bold text-white disabled:opacity-40">
        + 새 대화
      </button>
      <div className="px-4 pb-1 text-[12px] font-semibold text-tertiary">지난 대화 {chats.length > 0 ? `(${chats.length})` : ""}</div>
      <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-3">
        {chats.length === 0 && <li className="px-2 py-3 text-[12px] text-tertiary">아직 저장된 대화가 없어요. 대화 목록은 이 폰에 저장돼요.</li>}
        {chats.map((c) => (
          <li key={c.id} className={`group flex items-start gap-1 rounded-xl ${c.id === currentId ? "bg-surface" : ""}`}>
            <button onClick={() => onPick(c)} disabled={busy} className="min-w-0 flex-1 px-2.5 py-2 text-left disabled:opacity-50">
              <div className="truncate text-[13.5px] font-semibold">{c.title}</div>
              <div className="mt-0.5 text-[11px] text-tertiary">
                {c.basDd ? `${ddLabel(c.basDd)} 마감 데이터 · ` : ""}
                {whenLabel(c.updatedAt)} · {c.msgs.filter((m) => m.role === "user").length}개 질문
              </div>
            </button>
            <button onClick={() => onDelete(c)} disabled={busy} aria-label={`${c.title} 대화 삭제`} className="shrink-0 px-2 py-2 text-[13px] text-tertiary disabled:opacity-40">
              ✕
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Assistant() {
  const [open, setOpen] = useState(false);
  // 지금 대화는 이 폰(IndexedDB)에 저장돼 새로고침·화면 이동 뒤에도 이어진다
  const [chatId, setChatId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [chats, setChats] = useState<StoredChat<Msg>[]>([]);
  const touched = useRef(false); // 불러오기 전에 이미 대화를 시작했으면 덮어쓰지 않음
  const saveQueue = useRef<Promise<void>>(Promise.resolve()); // 저장은 순서대로
  const [drawer, setDrawer] = useState(false); // 폰: 대화 목록 서랍
  // 종목 팝업: 대화창 위에 종목 화면을 띄우고, 닫으면 대화로 돌아온다
  const [stock, setStock] = useState<Card | null>(null);
  const stockRef = useRef<Card | null>(null);
  useEffect(() => {
    stockRef.current = stock;
  }, [stock]);
  const [sideHidden, setSideHidden] = useState(false); // 태블릿·PC: 사이드바 접기
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const retryLock = useRef(false);
  const [photo, setPhoto] = useState<(ShrunkImage & { revision: number }) | null>(null); // 이번 질문에 붙일 차트 사진
  const [photoErr, setPhotoErr] = useState<string | null>(null);
  const photoVersion = useRef(0);
  const [loadingPhoto, setLoadingPhoto] = useState(false);
  const photoQuery = photo ? parseCandleQuery(input) : null;
  // 개수를 안 적었으면 기본 10개, 사진 속 봉이 10개보다 적으면 전부 (2026-12-16 봉 3~9개 사진)
  const explicitCount = photo && photoQuery && !photoQuery.error ? requestedCount(input) : null;
  const queryOk = !!photo && !!photoQuery && !photoQuery.error;
  const photoRead = useMemo(() => (photo && queryOk ? readPhoto(photo.pixels, explicitCount) : null), [photo, queryOk, explicitCount]);
  const phoneRead = photoRead?.read ?? null;
  const photoCount = photoRead?.count ?? null;
  // 직접 고친 봉 — 같은 사진·같은 개수일 때만 (사진을 바꾸거나 '마지막 5개'로 바꾸면 다시 읽은 것으로)
  const [edited, setEdited] = useState<{ photo: ShrunkImage; count: number; bars: (Bar | null)[] } | null>(null);
  const [editing, setEditing] = useState(false);
  // 읽은 봉 + 못 읽은 자리(null) — 자리 순서 그대로 ('?'로 보여 줌)
  const readSlots = useMemo(() => {
    if (!phoneRead?.ok) return [] as (Bar | null)[];
    const gaps = new Set(phoneRead.gaps ?? []);
    const out: (Bar | null)[] = [];
    for (let i = 0, k = 0; i < phoneRead.candles.length + gaps.size; i++) out.push(gaps.has(i) ? null : phoneRead.candles[k++]);
    return out;
  }, [phoneRead]);
  const userSlots = edited && edited.photo === photo && edited.count === photoCount ? edited.bars : null;
  const slots = userSlots ?? readSlots;
  const blanks = slots.filter((b) => !b).length;
  const shownBars = slots.filter((b): b is Bar => !!b);
  const fixedBars = userSlots && !blanks ? shownBars : null; // 고친 봉 (빈 자리 없이 다 채웠을 때만 보냄)
  const editorOpen = queryOk && (editing || !!userSlots || phoneRead?.confidence !== "high");
  const fileRef = useRef<HTMLInputElement>(null);
  const [clock, setClock] = useState(0);
  const listRef = useRef<HTMLDivElement>(null); // 스크롤되는 곳은 대화 목록 하나뿐
  const lastRef = useRef<HTMLDivElement>(null); // 마지막 답 메시지
  const panelRef = useRef<HTMLDivElement>(null);
  const [enabled, setEnabled] = useState(false);
  // 분석 방식 (GET /api/assistant 의 modes·defaultMode·strategyConfigured). 대화마다 유지, 새 대화는 기본(자동)
  const [modes, setModes] = useState<ModeOption[]>(FALLBACK_MODES);
  const [defaultMode, setDefaultMode] = useState<Mode>("auto");
  const [strategyConfigured, setStrategyConfigured] = useState(false);
  const [mode, setMode] = useState<Mode>("auto");
  const [targetKey, setTargetKey] = useState("ask"); // 전략 검증 대상 ('ask' = 질문에서 정함, strategyTarget을 안 보냄)

  // 지금 화면 — 종목 화면이면 그 종목을 알고 시작 ("이거 외국인이 사?"처럼 이름 없이 물어도 됨)
  const pathname = usePathname() ?? "/";
  const router = useRouter();
  const { loggedIn, admin } = useMe();
  // 관리자 점검용: 브라우저에서 픽셀 읽기를 바로 시험 (나무 화면처럼 그린 차트로 정확도 재기)
  useEffect(() => {
    if (admin) (window as unknown as { __candlePixels?: unknown }).__candlePixels = { readCandlePixels, readPhoto, encodePattern };
  }, [admin]);
  const page = pathname === "/" ? "home" : pathname.startsWith("/movers") ? "movers" : pathname.startsWith("/stock/") ? "stock" : pathname.startsWith("/search") ? "search" : pathname.startsWith("/settings") ? "settings" : "other";
  const stockSymbol = page === "stock" ? decodeURIComponent(pathname.slice("/stock/".length)) : null;
  const stockCode = useMemo(() => stockSymbol ? (/^([0-9A-Z]{6})\.(KS|KQ)$/.exec(stockSymbol)?.[1] ?? null) : null, [stockSymbol]);
  const [named, setNamed] = useState<{ symbol: string; name: string | null } | null>(null);
  useEffect(() => {
    if (!stockSymbol) return;
    let cancelled = false;
    getKrxName(stockSymbol)
      .then((name) => !cancelled && setNamed({ symbol: stockSymbol, name }))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [stockSymbol]);
  const stockName = named && named.symbol === stockSymbol ? named.name : null;
  const examples =
    page === "stock" && stockCode
      ? [
          `${stockName ?? "이 종목"} 수급 어때?`,
          `${stockName ?? "이 종목"} 최근 한 달 흐름은?`,
          `${stockName ?? "이 종목"} ML 등급은?`,
          `${stockName ?? "이 종목"}처럼 최근 한 달 오른 종목은?`,
          "오늘 장 요약해줘",
        ]
      : page === "home"
        ? ["오늘 장 요약해줘", "3개월간 많이 오른 종목 (거래대금 100억+)", "외국인이 3일 연속 산 종목 중 ML 상위", "기관이 5일 연속 판 코스피 종목", "반등 패턴 종목 알려줘"]
        : EXAMPLES;

  useEffect(() => {
    // 종목 팝업(iframe ?embed=1) 안에서는 비서를 띄우지 않음
    if (/[?&]embed=1/.test(window.location.search)) return;
    let cancelled = false;
    fetch("/api/assistant")
      .then((r) => r.json())
      .then((b: { configured?: boolean; modes?: unknown; defaultMode?: unknown; strategyConfigured?: unknown }) => {
        if (cancelled) return;
        setEnabled(!!b.configured);
        const ms = Array.isArray(b.modes)
          ? (b.modes as unknown[]).filter((x): x is ModeOption => !!x && typeof x === "object" && isMode((x as ModeOption).id) && typeof (x as ModeOption).label === "string")
          : [];
        if (ms.length) setModes(ms.map((x) => ({ id: x.id, label: x.label, description: typeof x.description === "string" ? x.description : "" })));
        if (isMode(b.defaultMode)) setDefaultMode(b.defaultMode);
        setStrategyConfigured(b.strategyConfigured === true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // 창이 열려 있는 동안: 배경 스크롤 잠금, ESC로 닫기, 폰 뒤로가기 = 창 닫기
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panelRef.current?.focus();
    window.history.pushState({ tdAssistant: true }, "");
    // 뒤로가기: 종목 팝업이 떠 있으면 팝업만 닫고, 아니면 창을 닫는다
    const onPop = () => (stockRef.current ? setStock(null) : setOpen(false));
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("popstate", onPop);
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("popstate", onPop);
      window.removeEventListener("keydown", onKey);
      if (window.history.state?.tdAssistant) window.history.back();
    };
  }, [open]);

  // 처음 한 번: 지난 대화 목록과 지금 대화 불러오기
  useEffect(() => {
    let cancelled = false;
    Promise.all([listChats<Msg>(), getCurrentChatId()])
      .then(([list, cur]) => {
        if (cancelled) return;
        setChats(list);
        const c = list.find((x) => x.id === cur);
        if (c && !touched.current) {
          setChatId(c.id);
          setMsgs(c.msgs.filter((m) => !m.pending).map((m) => ({ ...m, open: false })));
          setMode(modeOf(c.msgs, "auto"));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // 대화가 바뀌면 이 폰에 저장 (생각 중인 동안은 저장하지 않음)
  useEffect(() => {
    if (!chatId || msgs.length === 0 || msgs.some((m) => m.pending)) return;
    const basDd = [...msgs].reverse().find((m) => m.basDd)?.basDd;
    saveQueue.current = saveQueue.current
      .then(() => saveChat(chatId, msgs, basDd))
      .then(() => listChats<Msg>())
      .then(setChats)
      .catch(() => {});
  }, [msgs, chatId]);

  // 자동 스크롤: 생각하는 동안은 맨 아래(새 단계 보이게), 답이 오면 그 답의 시작이 보이게.
  // 생각 과정 펼치기·접기로는 움직이지 않는다 (키에 펼침 상태가 없음)
  const tail = msgs[msgs.length - 1];
  const scrollKey = `${chatId}|${msgs.length}|${tail?.steps?.length ?? 0}|${tail?.pending ? "p" : "d"}|${open}`;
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

  /** [대시보드로 만들기] (로그인한 누구나) — 이 답의 마지막 조회(도구·조건)를 데이터로 담아 리포트 에이전트에서 첫 화면을 바로 씀 */
  async function makeDashboard(idx: number) {
    const m = msgs[idx];
    const q = /^(\w+) (\{[\s\S]*\})$/.exec(m?.lastQuery ?? "");
    if (!q) return;
    let args: Record<string, unknown> = {};
    try {
      args = JSON.parse(q[2]);
    } catch {
      return;
    }
    const question = [...msgs.slice(0, idx)].reverse().find((x) => x.role === "user")?.text ?? "";
    setMsgs((all) => all.map((x, i) => (i === idx ? { ...x, dashBusy: true } : x)));
    const r = await fetch("/api/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: question.slice(0, 40) || undefined, seed: { tool: q[1], args } }),
    }).catch(() => null);
    const b = r ? await r.json().catch(() => ({})) : {};
    setMsgs((all) => all.map((x, i) => (i === idx ? { ...x, dashBusy: false } : x)));
    if (!r?.ok || !b.id) return alert(b.error?.message ?? "대시보드를 만들지 못했어요");
    setOpen(false);
    router.push(`/reports/${b.id}?auto=1`);
  }

  /** "이상해요" — 이 답의 질문 기록에 표시 */
  function flag(idx: number) {
    const m = msgs[idx];
    if (!m?.logId || m.flagged) return;
    setMsgs((all) => all.map((x, i) => (i === idx ? { ...x, flagged: true } : x)));
    void fetch("/api/assistant/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: m.logId, day: m.logDay }),
    }).catch(() => {});
  }

  function newChat() {
    if (busy) return;
    clearPhoto();
    touched.current = true;
    setMode(defaultMode); // 새 대화는 자동으로
    setTargetKey("ask");
    setMsgs([]);
    setChatId(null);
    void setCurrentChat(null);
    setDrawer(false);
  }
  function pickChat(c: StoredChat<Msg>) {
    if (busy) return;
    clearPhoto();
    setMsgs(c.msgs.filter((m) => !m.pending).map((m) => ({ ...m, open: false })));
    setMode(modeOf(c.msgs, defaultMode));
    setTargetKey("ask");
    touched.current = true;
    setChatId(c.id);
    void setCurrentChat(c.id);
    setDrawer(false);
  }
  function removeChat(c: StoredChat<Msg>) {
    if (busy || !window.confirm(`"${c.title}" 대화를 지울까요? 되돌릴 수 없어요.`)) return;
    void deleteChat(c.id)
      .then(() => listChats<Msg>())
      .then(setChats);
    if (c.id === chatId) {
      setMsgs([]);
      setChatId(null);
      setMode(defaultMode);
      setTargetKey("ask");
    }
  }
  function openStock(c: Card) {
    window.history.pushState({ tdStock: true }, "");
    setStock(c);
  }
  function closeStock() {
    if (window.history.state?.tdStock) window.history.back(); // popstate에서 닫힘
    else setStock(null);
  }

  function toggleSide() {
    if (isWide()) setSideHidden((v) => !v);
    else setDrawer((v) => !v);
  }

  function clearPhoto() {
    photoVersion.current++;
    setPhoto(null);
    setPhotoErr(null);
    setLoadingPhoto(false);
    setEdited(null);
    setEditing(false);
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return;
    clearPhoto();
    const version = photoVersion.current;
    setLoadingPhoto(true);
    try {
      const s = await shrinkImage(file);
      if (version === photoVersion.current) setPhoto({ ...s, revision: version });
    } catch (e) {
      if (version === photoVersion.current) setPhotoErr((e as Error).message);
    } finally {
      if (version === photoVersion.current) setLoadingPhoto(false);
    }
  }

  // 전략 검증 대상: 직전 답의 종목 목록(최대 100)·지금 보는 종목도 고를 수 있음
  const lastList = useMemo(() => {
    const last = [...msgs].reverse().find((m) => m.role === "assistant" && !m.pending && !m.error && m.cards?.items.length);
    return last?.cards ? { codes: [...new Set(last.cards.items.map((c) => c.code))], total: last.cards.items.length } : null;
  }, [msgs]);
  const targetOptions = strategyChoices(stockCode ? { code: stockCode, name: stockName } : null, lastList);
  const chosenTarget = mode === "strategy" ? targetOptions.find((c) => c.key === targetKey)?.target : undefined;
  // 전략 검증은 글로 적은 규칙만 — 사진은 안 됨, 실험실 AI가 없으면 안내
  const modeBlock =
    mode !== "strategy" ? null : !strategyConfigured ? "전략 검증은 실험실 AI 설정이 필요해요. 관리자에게 설정을 부탁해 주세요." : photo ? "전략 검증은 사진을 쓰지 않아요. 사진으로 찾으려면 빠른 검색이나 종합 분석을 골라 주세요." : null;
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const x of msgs) for (const c of x.cards?.items ?? []) m.set(c.code, c.name);
    if (stockCode && stockName) m.set(stockCode, stockName);
    return m;
  }, [msgs, stockCode, stockName]);

  async function retryInterpretation(index: number) {
    const original = msgs[index];
    const ticket = original.retry;
    if (!ticket || original.summary !== "automatic" || busy || retryLock.current) return;
    retryLock.current = true;
    setBusy(true);
    setRetrying(ticket.id);
    const timer = requestTimer();
    const steps = [...(original.steps ?? [])];
    const state = { agents: [...(original.agents ?? [])] };
    const patch = (fields: Partial<Msg>) => setMsgs(all => all.map((m, i) =>
      i === index && m.retry?.id === ticket.id ? { ...m, ...fields, routing: original.routing } : m));
    patch({ open: true, retryNotice: undefined });
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ retryId: ticket.id, stream: true, device: deviceId() }),
      });
      const reply = await readReply(res, patch, steps, state);
      if (reply.summary !== "ai" || !reply.text) throw new Error("해석 미완료");
      // 기존 카드, 조건, 직전 조회와 분석 과정은 보존하고 같은 답변의 해석만 교체한다.
      patch({ text: reply.text, summary: "ai", retry: undefined, steps, agents: state.agents, open: false,
        model: reply.model, elapsedMs: (original.elapsedMs ?? 0) + timer.elapsed(),
        logId: reply.logId, logDay: reply.logDay, flagged: false });
    } catch {
      patch({ retry: undefined, retryNotice: "AI 해석을 추가하지 못해 기존 요약을 유지했어요.",
        steps, agents: state.agents, open: false });
    } finally {
      retryLock.current = false;
      setRetrying(null);
      setBusy(false);
    }
  }

  async function send(text: string, opts: { ai?: boolean } = {}) {
    const img = photo;
    const q = text.trim() || (img ? "이 차트랑 오늘 같은 모양인 종목 찾아줘" : "");
    if (!q || busy || loadingPhoto || modeBlock) return;
    if (img && text !== input) {
      setInput(text); // 예시 질문·조건 버튼도 미리보기부터 갱신
      return;
    }
    // 사진: 'AI에게 읽히기'를 눌렀을 때만 사진을 보내고, 아니면 미리보기에 보이는 봉(고쳤으면 고친 봉)만
    if (img && !opts.ai && blanks) {
      setPhotoErr("'?' 자리를 눌러 봉을 채우거나 'AI에게 읽히기'를 눌러 주세요.");
      return;
    }
    const attachment = !img ? {} : photoPayload(img, phoneRead, { edited: fixedBars, ai: opts.ai });
    if (!attachment) {
      if (img) setPhotoErr("보낼 봉이 없어요. 왼쪽 +로 봉을 만들거나 'AI에게 읽히기'를 눌러 주세요.");
      return;
    }
    // 관리자 기록용: 차트 부분만 작게 + 폰 판독 결과 (원본은 안 보냄)
    const photoLog = img
      ? {
          thumb: logThumb(img, phoneRead) ?? undefined,
          count: photoCount ?? undefined,
          edited: !!fixedBars && !opts.ai,
          ...(phoneRead ? { total: phoneRead.total, confidence: phoneRead.confidence, reason: phoneRead.reason } : {}),
          ...(shownBars.length >= 2 ? { pattern: encodePattern(shownBars) } : {}),
        }
      : undefined;
    touched.current = true;
    if (!chatId) setChatId(newChatId()); // 첫 질문에 대화를 만든다
    // 답을 못 받은 질문(바로 뒤가 오류·빈 답)은 빼고 보낸다 — 남겨 두면 AI가 앞 질문의 숫자를 섞어 씀 (2026-12-10 아버지 기록: '10% 하락' → 8%로 찾음)
    const answered = msgs.filter((m, i) => {
      if (m.error || m.pending) return false;
      if (m.role !== "user") return true;
      const next = msgs[i + 1];
      return !!next && next.role === "assistant" && !next.error && !next.pending && !!next.text;
    });
    const history = [...answered, { role: "user" as const, text: q }].map(({ role, text, lastQuery }) => ({ role, text, lastQuery }));
    // 질문 + 생각 중인 답 자리 (생각 과정이 여기서 펼쳐졌다가 답이 오면 접힘)
    const sentMode = mode;
    setMsgs((m) => [...m, { role: "user", text: q, mode: sentMode, ...(img ? { thumb: img.thumb } : {}) }, { role: "assistant", text: "", pending: true, open: true, steps: [], mode: sentMode, agents: [] }]);
    setInput("");
    clearPhoto();
    setBusy(true);
    const timer = requestTimer(setClock);
    const steps: Step[] = [];
    const state = { agents: [] as AgentRow[] };
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: sentMode,
          ...(chosenTarget ? { strategyTarget: chosenTarget } : {}),
          history,
          stream: true,
          device: deviceId(),
          context: { page, ...(stockCode ? { stock: { code: stockCode, name: stockName ?? undefined } } : {}) },
          ...attachment,
          ...(photoLog ? { photoLog } : {}),
        }),
      });
      const d = await readReply(res, patchLast, steps, state);
      patchLast({
        text: d.text,
        summary: d.summary,
        retry: d.retry,
        lastQuery: d.lastQuery,
        cards: d.cards,
        conditions: d.conditions,
        model: d.model,
        basDd: d.basDd,
        logId: d.logId,
        logDay: d.logDay,
        ...(d.routing ? { routing: d.routing } : {}),
        analysis: d.analysis,
        strategy: d.strategy,
        agents: state.agents,
        steps,
        elapsedMs: timer.elapsed(),
        pending: false,
        open: false,
      });
    } catch (e) {
      patchLast({ text: (e as Error).message, error: true, steps, agents: state.agents, elapsedMs: timer.elapsed(), pending: false, open: false });
    } finally {
      timer.stop();
      setClock(0);
      setBusy(false);
    }
  }

  if (!enabled || pathname === "/login" || pathname === "/tour" || pathname.startsWith("/settings") || pathname.startsWith("/reports") || pathname.startsWith("/lab/")) return null; // 키 미설정·로그인·설정·리포트·실험 화면이면 숨김

  const list = (
    <ChatList chats={chats} currentId={chatId} busy={busy} onNew={newChat} onPick={pickChat} onDelete={removeChat} />
  );

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        aria-label="데이터 비서 열기"
        className={`fixed bottom-[calc(72px+var(--guest-h,0px)+env(safe-area-inset-bottom))] right-4 z-30 flex h-12 items-center justify-center gap-1.5 rounded-full bg-accent text-[14px] font-bold text-white shadow-lg ${
          page === "stock" ? "w-12" : "px-4"
        }`}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
        {page !== "stock" && "데이터 비서"}
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center">
          <div className="absolute inset-0 hidden animate-[sheet-fade_.2s_ease-out] bg-black/55 md:block" onClick={() => setOpen(false)} aria-hidden />
          {/* 폰: 전체 화면 / 태블릿·PC: 큰 창 */}
          <div
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="데이터 비서"
            tabIndex={-1}
            className="relative flex h-dvh w-full animate-[sheet-up_.25s_cubic-bezier(.2,.8,.3,1)] overflow-hidden bg-elevated pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] outline-none md:h-[88dvh] md:max-w-5xl md:rounded-2xl md:pb-0 md:pt-0"
          >
            {/* 태블릿·PC: 접을 수 있는 사이드바 */}
            {!sideHidden && <aside className="hidden w-64 shrink-0 border-r border-subtle md:block">{list}</aside>}

            {/* 폰: 왼쪽에서 밀려 나오는 서랍 */}
            <div className={`absolute inset-0 z-20 md:hidden ${drawer ? "" : "pointer-events-none"}`}>
              <div className={`absolute inset-0 bg-black/50 transition-opacity duration-200 ${drawer ? "opacity-100" : "opacity-0"}`} onClick={() => setDrawer(false)} aria-hidden />
              <aside
                className={`absolute inset-y-0 left-0 w-[80%] max-w-[300px] bg-elevated pt-[env(safe-area-inset-top)] shadow-xl transition-transform duration-200 ${
                  drawer ? "translate-x-0" : "-translate-x-full"
                }`}
              >
                {list}
              </aside>
            </div>

            {/* 종목 팝업 (대화창 위) — 같은 종목 화면을 띄워 차트·관심종목·진입가 그대로 */}
            {stock && (
              <div className="absolute inset-0 z-30 flex animate-[sheet-up_.2s_cubic-bezier(.2,.8,.3,1)] flex-col bg-base">
                <div className="flex h-12 shrink-0 items-center gap-1 border-b border-subtle px-2">
                  <button onClick={closeStock} className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-[14px] font-semibold text-secondary">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="m15 5-7 7 7 7" />
                    </svg>
                    대화로 돌아가기
                  </button>
                </div>
                <iframe
                  key={stock.code}
                  src={`/stock/${stock.code}${SUFFIX[stock.market]}?embed=1`}
                  title={`${stock.name} 종목 화면`}
                  className="min-h-0 w-full flex-1 border-0 bg-base"
                />
              </div>
            )}

            {/* 대화 */}
            <div className="flex min-w-0 flex-1 flex-col">
              <header className="flex h-13 shrink-0 items-center gap-1 border-b border-subtle px-2 py-2">
                <button onClick={toggleSide} aria-label="대화 목록" className="rounded-lg p-2 text-secondary">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M4 6h16M4 12h16M4 18h16" />
                  </svg>
                </button>
                <h2 className="min-w-0 flex-1 truncate text-[16px] font-bold">데이터 비서</h2>
                <button onClick={newChat} disabled={busy} className="rounded-lg px-2.5 py-1.5 text-[13px] font-semibold text-accent disabled:opacity-40">
                  + 새 대화
                </button>
                <button onClick={() => setOpen(false)} aria-label="닫기" className="rounded-lg p-2 text-tertiary">
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              </header>

              <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2 md:px-6">
                {msgs.length === 0 && (
                  <div className="pt-4">
                    <p className="text-[13px] leading-relaxed text-secondary">
                      {page === "stock" && stockCode
                        ? `지금 보고 있는 ${stockName ?? "종목"}에 대해 물어보세요. "이거 외국인이 사고 있어?"처럼 이름 없이 물어도 돼요.`
                        : "연속 상승·하락, 수급, 기간 수익률(최대 6개월), 반등 패턴, ML 등급, 종목 시세를 찾아서 요약해 드려요. 이어서 \u201c그중 코스닥만\u201d처럼 물어봐도 돼요."}
                    </p>
                    {/* 예시 질문: 항상 5개, 같은 너비로 한 줄에 하나씩 (위치 고정) */}
                    <div className="mt-4 text-[12px] font-semibold text-tertiary">이렇게 물어보세요</div>
                    <ul className="mt-1.5 overflow-hidden rounded-2xl bg-surface">
                      {examples.slice(0, 5).map((e, i) => (
                        <li key={e} className={i ? "border-t border-subtle" : ""}>
                          <button onClick={() => send(e)} className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-[14px]">
                            <span className="min-w-0 truncate">{e}</span>
                            <span className="shrink-0 text-tertiary" aria-hidden>
                              ›
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {msgs.map((m, i) =>
                  m.role === "user" ? (
                    <div key={i} className="mt-3 flex flex-col items-end gap-1">
                      {/* eslint-disable-next-line @next/next/no-img-element -- 이 기기에 저장한 작은 미리보기 (data URL) */}
                      {m.thumb && <img src={m.thumb} alt="올린 차트 사진" className="max-h-40 max-w-[60%] rounded-xl border border-subtle object-contain" />}
                      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-accent px-3.5 py-2 text-[14px] text-white">{m.text}</div>
                    </div>
                  ) : (
                    <div key={i} ref={i === msgs.length - 1 ? lastRef : undefined} className="mt-3">
                      <RoutingLabel routing={m.routing} pendingMode={m.pending ? m.mode : undefined} />
                      {(m.pending || (m.steps && m.steps.length > 0) || (m.agents && m.agents.length > 0)) && (
                        <div className="mb-1.5 max-w-[92%]">
                          {m.pending ? (
                            <div className="animate-pulse pl-1 text-[12px] font-semibold text-tertiary">
                              {runningAgent(m.agents) ? `${runningAgent(m.agents)!.title} 중…` : m.cards ? "찾은 종목부터 보여 드려요 · AI가 설명을 쓰는 중…" : "AI가 생각하는 중…"} {secs(clock)}
                            </div>
                          ) : (
                            <button onClick={() => toggle(i)} className="pl-1 text-[12px] font-semibold text-secondary">
                              {m.open ? "▾ 생각 과정 접기" : "▸ 생각 과정 보기"} ·{" "}
                              {[m.agents?.length ? `에이전트 ${m.agents.length}` : "", `${(m.steps ?? []).filter((x) => x.type !== "model").length}단계`].filter(Boolean).join(" · ")}
                            </button>
                          )}
                          {/* 같은 블록이 그 자리에서 접힌다 (높이 애니메이션) */}
                          <div className={`grid transition-[grid-template-rows] duration-500 ease-out ${m.open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                            <div className="overflow-hidden">
                              {/* 왼쪽 세로줄 안이 생각 과정 — 답(말풍선)과 구분 */}
                              <div className="ml-1.5 mt-1.5 border-l-2 border-subtle pl-3">
                                <AgentList rows={m.agents ?? []} routing={m.routing} finished={!m.pending && m.retry?.id !== retrying} />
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
                      {!m.pending && m.summary ? (
                        <SummaryStatus key={m.retry?.id ?? m.logId} kind={m.summary} ticket={m.retry}
                          busy={busy} retrying={!!m.retry && retrying === m.retry.id} onRetry={() => void retryInterpretation(i)} />
                      ) : !m.pending && (m.steps?.length || m.agents?.length) ? (
                        <div className="mb-1 mt-2 pl-1 text-[12px] font-bold text-accent">답변</div>
                      ) : null}
                      {!m.pending && (
                        <div className={`max-w-[92%] break-words rounded-2xl rounded-bl-md bg-surface px-3.5 py-2.5 text-[14px] leading-relaxed ${m.error ? "text-down" : ""}`}>
                          <RichText text={m.text} />
                          {m.retryNotice && <p role="status" className="mt-2 text-[12px] text-tertiary">{m.retryNotice}</p>}
                        </div>
                      )}
                      {(m.model || m.elapsedMs != null) && (
                        <div className="mt-1 flex max-w-[92%] items-center justify-between gap-2 pl-1 text-[11px] text-tertiary">
                          <span>{[m.model && (!m.summary || m.summary === "ai") ? modelLabel(m.model) : "", m.elapsedMs != null ? secs(m.elapsedMs) : "", m.basDd ? `${ddLabel(m.basDd)} 마감 기준` : ""].filter(Boolean).join(" · ")}</span>
                          <span className="flex shrink-0 items-center gap-1">
                            {loggedIn && m.lastQuery && !m.pending && !m.lastQuery.startsWith("match_candles") && !m.lastQuery.startsWith("strategy_test") && ( // 차트 모양 찾기·전략 검증은 대시보드로 만들 게 없음
                              <button onClick={() => makeDashboard(i)} disabled={m.dashBusy} className="shrink-0 rounded-full bg-accent-bg px-2 py-0.5 font-semibold text-accent disabled:opacity-50">
                                {m.dashBusy ? "만드는 중…" : "대시보드로 만들기"}
                              </button>
                            )}
                            {m.logId && !m.pending && (
                              <button onClick={() => flag(i)} disabled={m.flagged} className={`shrink-0 rounded-full px-2 py-0.5 ${m.flagged ? "text-accent" : "underline"}`}>
                                {m.flagged ? "알려줘서 고마워요" : "이상해요"}
                              </button>
                            )}
                          </span>
                        </div>
                      )}
                      {m.analysis && !m.error && (
                        <AnalysisCard
                          a={m.analysis}
                          onOpen={(code) => {
                            const c = m.cards?.items.find((x) => x.code === code);
                            return c ? () => openStock(c) : undefined;
                          }}
                        />
                      )}
                      {m.strategy && !m.error && <StrategyCard s={m.strategy} names={nameOf} />}
                      {m.conditions && m.conditions.length > 0 && !m.error && i === msgs.length - 1 && <ConditionChips conditions={m.conditions} busy={busy} onSend={send} />}
                      {m.cards && m.cards.items.length > 0 && <CardList cards={m.cards} onPick={openStock} />}
                    </div>
                  )
                )}
              </div>

              <div className="shrink-0 border-t border-subtle px-4 pb-2 pt-2 md:px-6">
                {photo && (
                  <div className="mb-2 rounded-xl bg-surface p-2">
                    <div className="flex items-center gap-2.5">
                      {/* eslint-disable-next-line @next/next/no-img-element -- 방금 고른 사진 미리보기 (data URL) */}
                      <img src={photo.thumb} alt="고른 차트 사진" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
                      {photoQuery?.error ? (
                        <span role="alert" className="min-w-0 flex-1 text-[12px] text-down">{photoQuery.error}</span>
                      ) : !editorOpen ? (
                        <span className="min-w-0 flex-1 text-[12px] leading-snug text-secondary">
                          <b className="text-primary">이렇게 읽었어요</b> - {describePattern(shownBars)}
                          <span className="block text-tertiary">
                            사진 속 봉 {phoneRead?.total}개 중 오른쪽 {shownBars.length}개 ·{" "}
                            <button type="button" onClick={() => setEditing(true)} className="font-semibold text-accent underline-offset-2">
                              틀렸으면 고치기
                            </button>
                          </span>
                        </span>
                      ) : (
                        <span className="min-w-0 flex-1 text-[12px] leading-snug text-secondary">
                          <b className="text-primary">
                            {blanks ? `못 읽은 봉이 ${blanks}개 있어요` : fixedBars ? "고친 모양으로 찾아요" : shownBars.length < 2 ? "봉을 찾지 못했어요" : phoneRead?.confidence === "high" ? "읽은 모양이에요" : "맞는지 봐 주세요"}
                          </b>
                          {!userSlots && !blanks && phoneRead?.reason ? ` - ${phoneRead.reason}` : ""}
                          <span className="block text-tertiary">
                            {blanks
                              ? "아래 '?'를 눌러 채우면 그 모양으로 찾아요. 어려우면 AI에게 읽혀 보세요."
                              : shownBars.length < 2
                                ? "차트만 보이게 다시 찍거나, 왼쪽 +로 봉을 만들거나, AI에게 읽혀 보세요."
                                : "맞으면 그대로 보내기, 틀린 봉은 아래에서 눌러 고쳐요."}
                          </span>
                        </span>
                      )}
                      {!editorOpen && !photoQuery?.error && shownBars.length >= 2 && <MiniCandles data={shownBars.map((b) => [b.o, b.h, b.l, b.c])} count={shownBars.length} width={Math.min(120, shownBars.length * 10)} height={40} />}
                      <button type="button" onClick={clearPhoto} aria-label="사진 빼기" className="shrink-0 self-start px-1.5 text-[18px] text-tertiary">
                        ×
                      </button>
                    </div>
                    {editorOpen && photoCount != null && (
                      <CandleEditor
                        key={photo.revision}
                        bars={slots}
                        onChange={(bars) => {
                          setPhotoErr(null);
                          setEdited({ photo, count: photoCount, bars });
                        }}
                      />
                    )}
                    {editorOpen && (
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
                        {userSlots && (
                          <button type="button" onClick={() => setEdited(null)} className="font-semibold text-secondary">
                            처음 읽은 대로
                          </button>
                        )}
                        <button type="button" disabled={busy || !!modeBlock} onClick={() => void send(input, { ai: true })} className="font-semibold text-accent disabled:opacity-40">
                          AI에게 읽히기 ↗
                        </button>
                        <span className="text-tertiary">사진이 Google AI로 가요 · 30초쯤</span>
                      </div>
                    )}
                    {!editorOpen && !photoQuery?.error && <p className="mt-1 text-[11.5px] text-tertiary">사진은 폰에서 읽고, 차트 부분만 작게 줄여 기록에 남겨요.</p>}
                  </div>
                )}
                {photoErr && <p className="mb-1.5 text-[12px] text-down">{photoErr}</p>}
                <div className="mb-1.5 flex min-w-0 items-center gap-1.5">
                  <ModePicker
                    modes={modes}
                    value={mode}
                    strategyConfigured={strategyConfigured}
                    disabled={busy}
                    onChange={(m) => {
                      setMode(m);
                      if (m !== "strategy") setTargetKey("ask");
                    }}
                  />
                  {mode === "strategy" && <TargetPicker choices={targetOptions} value={targetKey} onChange={setTargetKey} disabled={busy} />}
                </div>
                {modeBlock && (
                  <p role="status" className="mb-1.5 flex flex-wrap items-center gap-x-2 text-[12px] text-secondary">
                    <span>{modeBlock}</span>
                    {strategyConfigured && photo && (
                      <button type="button" onClick={() => setMode("quick")} className="font-semibold text-accent">
                        빠른 검색으로 바꾸기
                      </button>
                    )}
                  </p>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    send(input);
                  }}
                  className="flex gap-2"
                >
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      void pickPhoto(e.target.files?.[0]);
                      e.target.value = ""; // 같은 사진을 다시 골라도 되게
                    }}
                  />
                  <button type="button" onClick={() => fileRef.current?.click()} disabled={busy} aria-label="차트 사진 올리기" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-surface text-secondary disabled:opacity-40">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <path d="M4 8h3l1.5-2h7L17 8h3v11H4z" />
                      <circle cx="12" cy="13" r="3.5" />
                    </svg>
                  </button>
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={
                      photo
                        ? "예) 마지막 5개"
                        : mode === "analysis"
                          ? "예: 삼성전자 추세·수급·위험 분석해줘"
                          : mode === "strategy"
                            ? "예: 5일선이 20일선을 넘으면 사서 5일 뒤 팔면?"
                            : "예: 기관이 연속으로 판 종목은?"
                    }
                    maxLength={300}
                    className="h-11 min-w-0 flex-1 rounded-xl bg-surface px-3.5 text-[14px] outline-none placeholder:text-tertiary"
                  />
                  <button type="submit" disabled={busy || loadingPhoto || !!photoQuery?.error || !!modeBlock || (!input.trim() && !photo)} className="h-11 shrink-0 rounded-xl bg-accent px-4 text-[14px] font-bold text-white disabled:opacity-40">
                    보내기
                  </button>
                </form>
                <p className="mt-1.5 text-[11px] text-tertiary">저장된 KRX 데이터로 찾아 요약해요. AI가 틀릴 수 있고, 투자 판단은 직접 해주세요. 대화 목록은 이 폰에 저장되고, 질문은 답을 고치는 데 쓰려고 서버에 남겨요 (기록 90일, 월별 정리본은 계속).</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

"use client";
// 전략 하나: 아래 입력창으로 AI와 전략을 만들고 고침(버전) → [한 종목에 써 보기] 차트에 사고판 자리 / [여러 종목에 써 보기] 한꺼번에 돌려 결과표
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LabChart, { lineColor, type LabChartData } from "./LabChart";
import StockPicker, { watchCodes, type PickedStock } from "./StockPicker";
import { describeSrc, josa } from "@/lib/lab/formula";
import type { Rule, SimResult } from "@/lib/lab/sim";
import type { BulkRun, Strategy, Tried } from "@/lib/lab/store";
import type { Universe } from "@/lib/lab/data";
import { useStorageValue } from "@/lib/hooks/useStorage";
import { EMPTY_WATCHLIST, WATCHLIST_KEY, type WatchlistItem } from "@/lib/storage/watchlist";

interface SimResp {
  ref: { code: string; name: string; market: "KOSPI" | "KOSDAQ" };
  n: number;
  years: number;
  notes: string[];
  tried: Tried[];
  result: SimResult;
  chart: LabChartData;
}

const EXAMPLES = [
  "5일선이 20일선을 뚫고 올라가면 사고, 다시 내려가면 팔아",
  "3일 연속 떨어지다가 5% 넘게 오른 날 사서 5일 뒤에 팔아",
  "외국인이 3일 연속 사면 사고, 외국인이 팔기 시작하면 팔아",
  "RSI가 30 아래에서 올라오면 사고, +10% 익절 -5% 손절",
  "매달 첫 거래일에 사서 20일 들고 있기",
];
const UNIVERSES: [Universe, string][] = [
  ["top100", "거래대금 상위 100"],
  ["top300", "상위 300"],
  ["KOSPI", "코스피 전체"],
  ["KOSDAQ", "코스닥 전체"],
  ["all", "전 종목"],
  ["codes", "직접 고르기"],
];

const sign = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`;
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");
const dd = (d: string | null | undefined) => (d && d.length >= 8 ? `${d.slice(2, 4)}.${Number(d.slice(4, 6))}.${Number(d.slice(6, 8))}` : "");
const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "방금" : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`;
};

function Card({ title, right, children, className = "" }: { title?: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`mt-3 rounded-2xl bg-surface p-4 ${className}`}>
      {title && (
        <div className="mb-2 flex items-baseline justify-between gap-2">
          <h2 className="text-[15px] font-bold">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

function Kpi({ k, v, c = "" }: { k: string; v: string; c?: string }) {
  return (
    <div className="rounded-xl bg-base px-3 py-2">
      <div className="text-[11.5px] text-tertiary">{k}</div>
      <div className={`tabular text-[16px] font-bold ${c}`}>{v}</div>
    </div>
  );
}

function RuleCard({ rule, n, latest, onLatest, raw, setRaw }: { rule: Rule; n: number; latest: number; onLatest: () => void; raw: boolean; setRaw: (v: boolean) => void }) {
  const buy = describeSrc(rule.buy);
  const sell = rule.sell ? describeSrc(rule.sell, true) : [];
  const extra = [rule.stopLossPct ? `손절 −${rule.stopLossPct}% (장중에 닿으면)` : "", rule.takeProfitPct ? `익절 +${rule.takeProfitPct}% (장중에 닿으면)` : "", rule.maxHoldDays ? `최대 ${rule.maxHoldDays}일 들고 있기` : ""].filter(Boolean);
  return (
    <Card
      title={`전략 v${n}`}
      right={
        <span className="flex items-center gap-2 text-[12px]">
          {n !== latest && (
            <button onClick={onLatest} className="font-semibold text-accent">
              최신 v{latest}로
            </button>
          )}
          <button onClick={() => setRaw(!raw)} className="text-tertiary underline decoration-dotted underline-offset-4">
            {raw ? "식 닫기" : "식 보기"}
          </button>
        </span>
      }
    >
      <div className="space-y-2.5 text-[14px]">
        <div>
          <div className="text-[12px] font-semibold text-up">살 때 · {rule.entry === "close" ? "그날 종가에" : "다음 날 시가에"}</div>
          {buy.map((x, i) => (
            <div key={i} className="mt-0.5 leading-snug">
              · {x}
            </div>
          ))}
        </div>
        <div>
          <div className="text-[12px] font-semibold text-down">팔 때 · 먼저 오는 것</div>
          {sell.map((x, i) => (
            <div key={i} className="mt-0.5 leading-snug">
              · {x} <span className="text-[12px] text-tertiary">({rule.exit === "close" ? "그날 종가" : "다음 날 시가"})</span>
            </div>
          ))}
          {extra.map((x) => (
            <div key={x} className="mt-0.5 leading-snug">
              · {x}
            </div>
          ))}
        </div>
        {raw && (
          <pre className="whitespace-pre-wrap break-all rounded-xl bg-base p-3 font-mono text-[12px] leading-relaxed text-secondary">
            {`살 때: ${rule.buy}\n팔 때: ${rule.sell ?? "-"}\n사는 시점: ${rule.entry} / 파는 시점: ${rule.exit}\n손절 ${rule.stopLossPct ?? "-"} · 익절 ${rule.takeProfitPct ?? "-"} · 최대 보유 ${rule.maxHoldDays ?? "-"}`}
          </pre>
        )}
      </div>
    </Card>
  );
}

function EquityLines({ equity }: { equity: SimResult["equity"] }) {
  const W = 340;
  const H = 120;
  const P = 4;
  if (equity.length < 2) return null;
  const vals = equity.flatMap(([, v, h]) => [v, h]);
  const hi = Math.max(...vals, 1);
  const lo = Math.min(...vals, 1);
  const x = (i: number) => P + (i / (equity.length - 1)) * (W - 2 * P);
  const y = (v: number) => P + ((hi - v) / (hi - lo || 1)) * (H - 2 * P);
  const path = (k: 1 | 2) => equity.map((e, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(e[k]).toFixed(1)}`).join("");
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" aria-label="전략과 그냥 보유의 계좌 변화">
        <line x1={P} x2={W - P} y1={y(1)} y2={y(1)} stroke="var(--border-subtle)" strokeDasharray="3 3" />
        <path d={path(2)} fill="none" stroke="var(--text-tertiary)" strokeWidth={1.5} />
        <path d={path(1)} fill="none" stroke="var(--accent)" strokeWidth={2} />
      </svg>
      <div className="mt-1 flex justify-between text-[11px] text-tertiary">
        <span>{dd(equity[0][0])}</span>
        <span className="flex gap-3">
          <span>
            <span className="mr-1 inline-block h-0.5 w-3 bg-accent align-middle" />
            전략
          </span>
          <span>
            <span className="mr-1 inline-block h-0.5 w-3 bg-[var(--text-tertiary)] align-middle" />
            그냥 들고 있기
          </span>
        </span>
        <span>{dd(equity[equity.length - 1][0])}</span>
      </div>
    </div>
  );
}

const Disclaimer = () => (
  <p className="mt-4 px-1 text-[11.5px] leading-relaxed text-tertiary">
    지난 데이터로 계산한 참고용이에요. 수수료·세금 0.25%를 빼고 계산했고, 실제로는 원하는 가격에 못 사고팔 수도 있어요. 앞으로도 같은 결과가 난다는 뜻은 아니에요.
  </p>
);

export default function LabStrategy({ id }: { id: string }) {
  const router = useRouter();
  const [s, setS] = useState<Strategy | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"chart" | "bulk">("chart");
  const [viewN, setViewN] = useState<number | null>(null);
  const [years, setYears] = useState<1 | 3 | 5>(3);
  const [sim, setSim] = useState<SimResp | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [simErr, setSimErr] = useState<string | null>(null);
  const cache = useRef(new Map<string, SimResp>());
  const [raw, setRaw] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState<string | null>(null);
  const [turnErr, setTurnErr] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [picker, setPicker] = useState<"chart" | "bulk" | null>(null);
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [lockHint, setLockHint] = useState(false);
  const [tradesShown, setTradesShown] = useState(20);
  // 여러 종목
  const [universe, setUniverse] = useState<Universe>("top100");
  const [picked, setPicked] = useState<PickedStock[]>([]);
  const [run, setRun] = useState<BulkRun | null>(null);
  const [running, setRunning] = useState(false);
  const [runErr, setRunErr] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<"totalRet" | "edge" | "trades" | "winRate">("totalRet");
  const [onlyActive, setOnlyActive] = useState(true);
  const [rowsShown, setRowsShown] = useState(30);
  const watch = watchCodes(useStorageValue<WatchlistItem[]>(WATCHLIST_KEY, EMPTY_WATCHLIST));
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // 보낸 뒤 입력창 높이 되돌리기
  useEffect(() => {
    if (!text && inputRef.current) inputRef.current.style.height = "";
  }, [text]);

  useEffect(() => {
    let alive = true;
    fetch(`/api/lab/${id}`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!alive) return;
        if (!r.ok) return setLoadErr(b.error?.message ?? "전략을 열지 못했어요");
        setS(b.strategy);
      })
      .catch(() => alive && setLoadErr("전략을 열지 못했어요"));
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 2500);
    return () => clearTimeout(t);
  }, [notice]);

  const latest = s?.versions.length ?? 0;
  const n = viewN ?? latest;
  const rule = s?.versions[n - 1]?.rule ?? null;
  const code = s?.code ?? "";

  // 차트: 버전·종목·기간이 바뀌면 다시 계산 (같은 조합은 다시 부르지 않음)
  const loadSim = useCallback(
    async (force = false) => {
      if (!n || !code) return;
      const key = `${n}:${code}:${years}`;
      const hit = cache.current.get(key);
      if (hit && !force) {
        setSim(hit);
        setSimErr(null);
        return;
      }
      setSimBusy(true);
      setSimErr(null);
      try {
        const r = await fetch(`/api/lab/${id}/sim`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ n, code, years }) });
        const b = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(b.error?.message ?? "계산하지 못했어요");
        cache.current.set(key, b as SimResp);
        setSim(b as SimResp);
        setTradesShown(20);
        setS((cur) => (cur ? { ...cur, tried: (b as SimResp).tried } : cur));
      } catch (e) {
        setSimErr((e as Error).message);
      } finally {
        setSimBusy(false);
      }
    },
    [id, n, code, years]
  );
  useEffect(() => {
    if (tab === "chart") void loadSim();
  }, [tab, loadSim]);

  // 비교용: 바로 전 버전을 같은 종목·기간으로 (화면은 그대로, 기록만 채움)
  const prevN = n > 1 ? n - 1 : 0;
  const hasPrev = !!s?.tried.some((t) => t.code === code && t.years === years && t.n === prevN);
  const simReady = !!sim && sim.n === n && sim.ref.code === code && sim.years === years;
  useEffect(() => {
    if (!prevN || hasPrev || !simReady || !code) return;
    const key = `${prevN}:${code}:${years}`;
    if (cache.current.has(key)) return;
    let alive = true;
    fetch(`/api/lab/${id}/sim`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ n: prevN, code, years, quiet: true }) })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: SimResp | null) => {
        if (!b || !alive) return;
        cache.current.set(key, b);
        setS((cur) => (cur ? { ...cur, tried: b.tried } : cur));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [id, prevN, hasPrev, simReady, code, years]);

  async function send(t?: string) {
    const msg = (t ?? text).trim();
    if (!msg || sending || !s) return;
    setSending(msg);
    setTurnErr(null);
    setText("");
    try {
      const r = await fetch(`/api/lab/${id}/turn`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: msg, n: viewN ?? undefined }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error?.message ?? "답을 받지 못했어요");
      setS(b.strategy);
      if (b.changed) {
        setViewN(null);
        setTab((cur) => (cur === "bulk" && run ? "bulk" : "chart"));
      }
    } catch (e) {
      setTurnErr((e as Error).message);
      setText(msg);
    } finally {
      setSending(null);
    }
  }

  function pickStock(p: PickedStock) {
    if (!s) return;
    setS({ ...s, code: p.code, name: p.name, market: p.market ?? s.market });
    setTab("chart");
    // 전략이 아직 없으면 계산이 안 돌아 서버에 종목이 안 남음 → 따로 저장
    if (!s.versions.length) void fetch(`/api/lab/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: p.code }) });
  }

  async function rename() {
    if (!s) return;
    const t = prompt("전략 이름", s.title);
    if (!t?.trim()) return;
    const r = await fetch(`/api/lab/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: t }) });
    if (r.ok) setS({ ...s, title: t.trim().slice(0, 30) });
  }
  async function remove() {
    if (!s || !confirm(`'${s.title}' 전략을 지울까요? 대화·기록도 같이 지워져요.`)) return;
    await fetch(`/api/lab/${id}`, { method: "DELETE" });
    router.push("/lab");
  }

  async function runBulk() {
    if (!s || running || !latest) return;
    const codes = universe === "codes" ? picked.map((p) => p.code) : undefined;
    if (universe === "codes" && !codes?.length) return setRunErr("종목을 골라 주세요");
    setRunning(true);
    setRunErr(null);
    try {
      const isWatch = watch.length > 0 && picked.length === watch.length && picked.every((p, i) => p.code === watch[i].code);
      const label = universe === "codes" ? (isWatch ? "관심 종목" : picked.length === 1 ? picked[0].name : `${picked[0].name} 외 ${picked.length - 1}종목`) : undefined;
      const r = await fetch(`/api/lab/${id}/bulk`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ n, universe, codes, label }) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error?.message ?? "실행하지 못했어요");
      setRun(b.run);
      setRowsShown(30);
      const g = await fetch(`/api/lab/${id}`, { cache: "no-store" }).then((x) => x.json());
      if (g.strategy) setS(g.strategy);
    } catch (e) {
      setRunErr((e as Error).message);
    } finally {
      setRunning(false);
    }
  }
  async function openRun(runId: string) {
    const r = await fetch(`/api/lab/${id}/bulk?run=${runId}`, { cache: "no-store" });
    const b = await r.json().catch(() => ({}));
    if (r.ok) {
      setRun(b.run);
      setRowsShown(30);
    } else setNotice(b.error?.message ?? "결과를 열지 못했어요");
  }

  const rows = useMemo(() => {
    if (!run) return [];
    const xs = run.rows.filter((r) => !onlyActive || r.trades > 0 || r.holding);
    const key = (r: (typeof xs)[number]) => (sortBy === "edge" ? r.totalRet - r.holdRet : r[sortBy]);
    return [...xs].sort((a, b) => key(b) - key(a));
  }, [run, onlyActive, sortBy]);

  const lastAi = s ? [...s.chat].reverse().find((m) => m.role === "ai") : null;
  const triedStocks: PickedStock[] = s ? [...new Map(s.tried.map((t) => [t.code, { code: t.code, name: t.name }])).values()] : [];

  if (loadErr)
    return (
      <div className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-3 bg-base p-6 text-center">
        <p className="text-[15px]">{loadErr}</p>
        <Link href="/lab" className="rounded-xl bg-surface px-4 py-2 text-[14px] font-semibold">
          실험실로
        </Link>
      </div>
    );
  if (!s) return <div className="fixed inset-0 z-[60] animate-pulse bg-base" />;

  const st = sim?.result.stats;
  const simMatches = sim && sim.n === n && sim.ref.code === code && sim.years === years;

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-base pt-[env(safe-area-inset-top)]">
      {/* 머리 */}
      <header className="mx-auto flex w-full max-w-2xl items-center gap-1 px-2 pt-2">
        <Link href="/lab" aria-label="실험실로" className="flex h-10 w-10 items-center justify-center rounded-xl text-secondary">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m15 5-7 7 7 7" />
          </svg>
        </Link>
        <button onClick={rename} className="min-w-0 flex-1 truncate text-left text-[18px] font-bold">
          {s.title}
        </button>
        <div className="relative">
          <button onClick={() => setMenu((v) => !v)} aria-label="메뉴" className="flex h-10 w-10 items-center justify-center rounded-xl text-secondary">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
              <circle cx="5" cy="12" r="1.8" />
              <circle cx="12" cy="12" r="1.8" />
              <circle cx="19" cy="12" r="1.8" />
            </svg>
          </button>
          {menu && (
            <>
              <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
              <div className="absolute right-0 top-11 z-20 w-40 overflow-hidden rounded-xl bg-elevated text-[14px] shadow-xl">
                <button onClick={() => (setMenu(false), rename())} className="block w-full px-4 py-3 text-left">
                  이름 바꾸기
                </button>
                <button onClick={() => (setMenu(false), setChatOpen(true))} className="block w-full px-4 py-3 text-left">
                  대화 전체 보기
                </button>
                <button onClick={() => (setMenu(false), remove())} className="block w-full px-4 py-3 text-left text-down">
                  전략 지우기
                </button>
              </div>
            </>
          )}
        </div>
      </header>
      <div className="mx-auto flex w-full max-w-2xl gap-1.5 px-4 pb-2 pt-1">
        {(
          [
            ["chart", "한 종목에 써 보기", "차트로 볼 수 있어요"],
            ["bulk", "여러 종목에 써 보기", "결과만 나와요"],
          ] as const
        ).map(([k, label, sub]) => {
          // 전략이 생기기 전엔 여러 종목에 써 보기는 잠금 (누르면 안내만)
          const locked = k === "bulk" && !latest;
          return (
            <button
              key={k}
              onClick={() => (locked ? setLockHint(true) : setTab(k))}
              aria-disabled={locked}
              className={`flex h-12 flex-1 flex-col items-center justify-center rounded-xl leading-tight ${locked ? "bg-surface text-tertiary" : tab === k ? "bg-accent text-white" : "bg-surface text-secondary"}`}
            >
              <span className={`flex items-center gap-1 text-[14px] font-bold ${locked ? "opacity-60" : ""}`}>
                {label}
                {locked && (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-label="안내">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 11v5M12 7.5v.5" />
                  </svg>
                )}
              </span>
              <span className={`mt-0.5 text-[11px] ${!locked && tab === k ? "text-white/80" : "text-tertiary"}`}>{locked ? "전략을 만든 뒤에" : sub}</span>
            </button>
          );
        })}
      </div>

      {lockHint && !latest && (
        <div className="mx-auto w-full max-w-2xl px-4 pb-2">
          <div className="flex items-start gap-2 rounded-xl bg-accent-bg px-3 py-2.5 text-[13px] leading-snug text-accent">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="mt-px shrink-0" aria-hidden>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 11v5M12 7.5v.5" />
            </svg>
            <span className="min-w-0 flex-1">여러 종목에 써 보기는 전략을 만든 다음에 할 수 있어요. 아래 입력창에 언제 사고 언제 팔지 적어 주세요.</span>
            <button onClick={() => setLockHint(false)} className="shrink-0 px-1" aria-label="안내 닫기">
              ✕
            </button>
          </div>
        </div>
      )}

      {/* 본문 */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-2xl px-4 pb-6">
          {!rule ? (
            <Card title="어떤 전략을 실험할까요?">
              <p className="text-[13.5px] leading-relaxed text-secondary">
                언제 사고 언제 팔지 아래 입력창에 말로 적어 주세요. 차트에 사고판 자리가 찍히고, 그냥 들고 있었을 때와 비교해 드려요. 지금 종목은 <b className="text-primary">{s.name}</b>
                {josa(s.name, "이에요", "예요")}.{" "}
                <button onClick={() => setPicker("chart")} className="rounded-lg bg-base px-2 py-0.5 text-[12px] font-semibold text-secondary">
                  바꾸기
                </button>
              </p>
              <div className="mt-3 space-y-1.5">
                {EXAMPLES.map((x) => (
                  <button key={x} onClick={() => send(x)} disabled={!!sending} className="block w-full rounded-xl bg-base px-3.5 py-2.5 text-left text-[13.5px] disabled:opacity-50">
                    {x}
                  </button>
                ))}
              </div>
              <p className="mt-3 text-[11.5px] leading-relaxed text-tertiary">가격·거래량·이평선·RSI·볼린저·수급(최근 1년)·코스피·날짜로 만들 수 있어요. 분봉·뉴스·재무제표는 아직 못 써요.</p>
            </Card>
          ) : tab === "chart" ? (
            <>
              <Card>
                <div className="flex items-center gap-2">
                  <button onClick={() => setPicker("chart")} className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[17px] font-bold">{s.name}</span>
                    <span className="shrink-0 rounded-lg bg-base px-2 py-1 text-[12px] font-semibold text-secondary">종목 바꾸기</span>
                  </button>
                  <div className="ml-auto flex shrink-0 gap-1">
                    {([1, 3, 5] as const).map((y) => (
                      <button key={y} onClick={() => setYears(y)} className={`h-8 rounded-lg px-2.5 text-[12.5px] font-semibold ${years === y ? "bg-accent text-white" : "bg-base text-secondary"}`}>
                        {y}년
                      </button>
                    ))}
                  </div>
                </div>
                <div className="relative mt-2">
                  {sim && simMatches ? (
                    <LabChart data={sim.chart} trades={sim.result.trades} />
                  ) : (
                    <div className="flex h-[300px] items-center justify-center text-[13px] text-tertiary">{simErr ?? "차트에 전략을 입히는 중…"}</div>
                  )}
                  {simBusy && sim && <div className="absolute inset-0 flex items-center justify-center bg-base/50 text-[13px] text-secondary">계산 중…</div>}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11.5px] text-tertiary">
                  <span>
                    <span className="text-up">▲</span> 산 날
                  </span>
                  <span>
                    <span className="text-down">▼</span> 판 날
                  </span>
                  <span>
                    <span className="mr-1 inline-block h-2.5 w-3 rounded-sm bg-accent-bg align-middle" />
                    들고 있던 기간
                  </span>
                  {sim?.chart.lines.map((l, i) => (
                    <span key={l.key}>
                      <span className="mr-1 inline-block h-0.5 w-3 align-middle" style={{ background: lineColor(i) }} />
                      {l.label}
                    </span>
                  ))}
                </div>
                {simErr && sim && <p className="mt-2 text-[12.5px] text-down">{simErr}</p>}
                {sim && simMatches && sim.notes.map((x) => <p key={x} className="mt-2 rounded-lg bg-base px-3 py-2 text-[12px] text-secondary">{x}</p>)}
              </Card>

              <RuleCard rule={rule} n={n} latest={latest} onLatest={() => setViewN(null)} raw={raw} setRaw={setRaw} />
              {latest > 1 && (
                <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
                  {s.versions.map((v) => (
                    <button key={v.n} onClick={() => setViewN(v.n === latest ? null : v.n)} className={`h-8 shrink-0 rounded-full px-3 text-[12.5px] font-semibold ${v.n === n ? "bg-accent text-white" : "bg-surface text-secondary"}`}>
                      v{v.n}
                    </button>
                  ))}
                </div>
              )}

              {st && simMatches && (
                <>
                  <Card title="결과" right={<span className="text-[11.5px] text-tertiary">{dd(sim.result.from)} ~ {dd(sim.result.to)}</span>}>
                    <p className="text-[14px] leading-relaxed">
                      {st.trades === 0 && !st.holding ? (
                        <>이 기간에는 살 신호가 한 번도 안 났어요. 조건을 조금 느슨하게 해 보세요.</>
                      ) : (
                        <>
                          {st.trades}번 사고팔아 <b>{st.wins}번</b> 수익이 났고, 전략대로 했으면 <b className={tone(st.totalRet)}>{sign(st.totalRet)}</b>, 그냥 들고 있었으면 <b className={tone(st.holdRet)}>{sign(st.holdRet)}</b>예요.
                        </>
                      )}
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Kpi k="전략대로" v={sign(st.totalRet)} c={tone(st.totalRet)} />
                      <Kpi k="그냥 들고 있었으면" v={sign(st.holdRet)} c={tone(st.holdRet)} />
                      <Kpi k="거래 · 이긴 비율" v={`${st.trades}번 · ${st.winRate}%`} />
                      <Kpi k="한 번 평균" v={st.trades ? sign(st.avgRet) : "—"} c={tone(st.avgRet)} />
                      <Kpi k="가장 크게 빠졌던 폭" v={sign(st.mdd)} c="text-down" />
                      <Kpi k="들고 있던 기간" v={`${st.exposure}%`} />
                    </div>
                    {(() => {
                      const p = s.tried.find((t) => t.code === code && t.years === years && t.n === n - 1);
                      if (!p) return null;
                      const d = (a: number, b: number) => (b > a ? "text-up" : b < a ? "text-down" : "");
                      return (
                        <div className="tabular mt-3 rounded-xl bg-base px-3 py-2.5 text-[12.5px] leading-relaxed">
                          <div className="mb-0.5 font-semibold text-secondary">v{p.n}와 비교</div>
                          전략 {sign(p.s.totalRet)} → <b className={d(p.s.totalRet, st.totalRet)}>{sign(st.totalRet)}</b> · 이긴 비율 {p.s.winRate}% → <b className={d(p.s.winRate, st.winRate)}>{st.winRate}%</b> · 거래 {p.s.trades} → {st.trades}번
                        </div>
                      );
                    })()}
                    {(st.holding || st.signalToday || st.sellToday) && (
                      <div className="mt-3 rounded-xl bg-accent-bg px-3 py-2.5 text-[13px] text-accent">
                        {st.signalToday && <p>마지막 날 살 신호가 났어요. 다음 거래일 {rule.entry === "close" ? "" : "시가에 "}살 차례예요.</p>}
                        {st.sellToday && <p>마지막 날 팔 신호가 났어요. 다음 거래일 시가에 팔 차례예요.</p>}
                        {st.holding && !st.sellToday && <p>지금은 들고 있는 중이에요 ({sign(sim.result.trades[0]?.retPct ?? 0)}).</p>}
                      </div>
                    )}
                    <div className="mt-3">
                      <EquityLines equity={sim.result.equity} />
                    </div>
                  </Card>

                  <button onClick={() => setTab("bulk")} className="mt-3 flex w-full items-center gap-3 rounded-2xl bg-accent-bg px-4 py-3 text-left">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] font-bold text-accent">{s.name}에서만 잘 된 걸까요?</span>
                      <span className="block text-[12px] text-secondary">여러 종목에 똑같이 써 보고, 오늘 살 신호가 난 종목도 찾아요</span>
                    </span>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-accent" aria-hidden>
                      <path d="m9 6 6 6-6 6" />
                    </svg>
                  </button>

                  {sim.result.trades.length > 0 && (
                    <Card title={`사고판 기록 ${sim.result.trades.length}번`}>
                      <ul className="divide-y divide-[var(--border-subtle)]">
                        {sim.result.trades.slice(0, tradesShown).map((t, i) => (
                          <li key={`${t.entryDd}-${i}`} className="flex items-center gap-2 py-2.5">
                            <span className="min-w-0 flex-1">
                              <span className="tabular block text-[13.5px]">
                                {dd(t.entryDd)} <span className="text-tertiary">{won(t.entry)}</span> → {t.exitDd ? dd(t.exitDd) : "지금"} <span className="text-tertiary">{won(t.exit)}</span>
                              </span>
                              <span className="block text-[11.5px] text-tertiary">
                                {t.reason === "규칙" ? "팔 때 조건" : t.reason} · {t.days}일
                              </span>
                            </span>
                            <span className={`tabular shrink-0 text-[14px] font-bold ${tone(t.retPct)}`}>{sign(t.retPct)}</span>
                          </li>
                        ))}
                      </ul>
                      {sim.result.trades.length > tradesShown && (
                        <button onClick={() => setTradesShown((v) => v + 30)} className="mt-1 w-full py-2 text-[13px] font-semibold text-secondary">
                          더 보기
                        </button>
                      )}
                    </Card>
                  )}
                </>
              )}

              {s.tried.length > 0 && (
                <Card title="입혀 본 종목">
                  <ul className="divide-y divide-[var(--border-subtle)]">
                    {s.tried.slice(0, 12).map((t) => (
                      <li key={`${t.code}-${t.n}-${t.years}`}>
                        <button
                          onClick={() => {
                            setS({ ...s, code: t.code, name: t.name });
                            setYears(t.years === 1 || t.years === 5 ? t.years : 3);
                            setViewN(t.n === latest ? null : t.n);
                          }}
                          className="flex w-full items-center gap-2 py-2.5 text-left"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-semibold">{t.name}</span>
                            <span className="block text-[11.5px] text-tertiary">
                              v{t.n} · {t.years}년 · {t.s.trades}번 거래 · {ago(t.at)}
                            </span>
                          </span>
                          <span className="tabular shrink-0 text-right text-[12.5px]">
                            <span className={`block font-bold ${tone(t.s.totalRet)}`}>{sign(t.s.totalRet)}</span>
                            <span className="block text-tertiary">보유 {sign(t.s.holdRet)}</span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <Disclaimer />
            </>
          ) : (
            /* 여러 종목 */
            <>
              <Card title="이 전략, 다른 종목에도 통할까요?">
                <p className="text-[13px] leading-relaxed text-secondary">
                  한 종목에서 잘 된 건 운일 수도 있어요. 아래에서 고른 종목들에 전략 v{n}을 최근 1년 동안 똑같이 써 봤다면 어땠을지 한꺼번에 계산해요. 대체로 통하는 전략인지, 오늘 살 신호가 난 종목은 어디인지 알려 드려요.
                </p>
                <p className="mt-1.5 text-[12px] text-tertiary">차트는 안 나오고, 종목별 결과표와 요약만 보여 드려요. 표에서 종목을 누르면 그 종목 차트로 넘어가요.</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {[...UNIVERSES.slice(0, 5), ...(watch.length ? ([["watch", `관심 종목 ${watch.length}개`]] as const) : []), UNIVERSES[5]].map(([u, label]) => {
                    const on = u === "watch" ? universe === "codes" && picked.length === watch.length && picked.every((p, i) => p.code === watch[i].code) : u === universe && !(u === "codes" && watch.length && picked.length === watch.length && picked.every((p, i) => p.code === watch[i].code));
                    return (
                      <button
                        key={u}
                        onClick={() => {
                          if (u === "watch") {
                            setUniverse("codes");
                            setPicked(watch);
                          } else {
                            setUniverse(u as Universe);
                            if (u === "codes") {
                              setPicked([]);
                              setPicker("bulk");
                            }
                          }
                        }}
                        className={`h-9 rounded-xl px-3 text-[13px] font-semibold ${on ? "bg-accent text-white" : "bg-base text-secondary"}`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {universe === "codes" && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    {picked.map((p) => (
                      <span key={p.code} className="flex items-center rounded-full bg-accent-bg pl-3 text-[12.5px] font-semibold text-accent">
                        {p.name}
                        <button onClick={() => setPicked(picked.filter((x) => x.code !== p.code))} className="px-2 py-1" aria-label={`${p.name} 빼기`}>
                          ✕
                        </button>
                      </span>
                    ))}
                    <button onClick={() => setPicker("bulk")} className="h-8 rounded-full bg-base px-3 text-[12.5px] font-semibold text-secondary">
                      + 종목 더하기
                    </button>
                  </div>
                )}
                <button onClick={runBulk} disabled={running} className="mt-3 h-12 w-full rounded-2xl bg-accent text-[15px] font-bold text-white disabled:opacity-50">
                  {running ? "1년치 시세로 계산 중… (10~30초)" : "돌리기"}
                </button>
                {runErr && <p className="mt-2 text-center text-[13px] text-down">{runErr}</p>}
              </Card>

              {run && (
                <>
                  <Card title={`${run.label} · v${run.n}`} right={<span className="text-[11.5px] text-tertiary">{dd(run.from)} ~ {dd(run.to)}</span>}>
                    <p className="text-[14px] leading-relaxed">
                      {run.s.stocks}종목 중 <b>{run.s.withTrades}종목</b>에서 {run.s.trades.toLocaleString("ko-KR")}번 사고팔았고, 한 번 평균 <b className={tone(run.s.avgTrade)}>{sign(run.s.avgTrade)}</b>, 이긴 비율 <b>{run.s.winRate}%</b>예요.
                    </p>
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      <Kpi k="종목별 전략 평균" v={sign(run.s.avgTotal)} c={tone(run.s.avgTotal)} />
                      <Kpi k="그냥 들고 있었으면" v={sign(run.s.avgHold)} c={tone(run.s.avgHold)} />
                      <Kpi k="보유보다 나은 종목" v={`${run.s.beatHold} / ${run.s.withTrades}`} />
                      <Kpi k="오늘 살 신호" v={`${run.s.signals}종목`} c={run.s.signals ? "text-up" : ""} />
                    </div>
                    {run.rule && n !== run.n && <p className="mt-2 text-[12px] text-tertiary">이 결과는 v{run.n} 전략으로 돌린 거예요.</p>}
                  </Card>

                  {run.s.signals > 0 && (
                    <Card title="오늘 살 신호가 난 종목" right={<span className="text-[11.5px] text-tertiary">다음 거래일 매수 차례</span>}>
                      <div className="flex flex-wrap gap-1.5">
                        {run.rows
                          .filter((r) => r.signal)
                          .slice(0, 40)
                          .map((r) => (
                            <button
                              key={r.code}
                              onClick={() => {
                                pickStock({ code: r.code, name: r.name, market: r.market });
                                setYears(1);
                                setViewN(run.n === latest ? null : run.n);
                              }}
                              className="h-9 rounded-full bg-up-bg px-3 text-[13px] font-semibold text-up"
                            >
                              {r.name}
                            </button>
                          ))}
                      </div>
                    </Card>
                  )}

                  <Card title="종목별 결과">
                    <div className="mb-2 flex flex-wrap items-center gap-1.5">
                      {(
                        [
                          ["totalRet", "전략 수익순"],
                          ["edge", "보유보다 나은 순"],
                          ["trades", "거래 많은 순"],
                          ["winRate", "이긴 비율순"],
                        ] as const
                      ).map(([k, label]) => (
                        <button key={k} onClick={() => setSortBy(k)} className={`h-8 rounded-lg px-2.5 text-[12px] font-semibold ${sortBy === k ? "bg-accent text-white" : "bg-base text-secondary"}`}>
                          {label}
                        </button>
                      ))}
                      <label className="ml-auto flex items-center gap-1 text-[12px] text-secondary">
                        <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />
                        거래 있던 종목만
                      </label>
                    </div>
                    <ul className="divide-y divide-[var(--border-subtle)]">
                      {rows.slice(0, rowsShown).map((r) => (
                        <li key={r.code}>
                          <button
                            onClick={() => {
                              pickStock({ code: r.code, name: r.name, market: r.market });
                              setYears(1);
                              setViewN(run.n === latest ? null : run.n);
                            }}
                            className="flex w-full items-center gap-2 py-2.5 text-left"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[14px] font-semibold">
                                {r.name}
                                {r.signal && <span className="ml-1.5 rounded bg-up-bg px-1 text-[10.5px] font-semibold text-up">살 신호</span>}
                                {r.holding && <span className="ml-1.5 rounded bg-accent-bg px-1 text-[10.5px] font-semibold text-accent">들고 있음</span>}
                              </span>
                              <span className="block text-[11.5px] text-tertiary">
                                {r.trades}번 거래 · 이긴 비율 {r.winRate}%
                              </span>
                            </span>
                            <span className="tabular shrink-0 text-right text-[12.5px]">
                              <span className={`block font-bold ${tone(r.totalRet)}`}>{sign(r.totalRet)}</span>
                              <span className="block text-tertiary">보유 {sign(r.holdRet)}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {rows.length > rowsShown && (
                      <button onClick={() => setRowsShown((v) => v + 50)} className="mt-1 w-full py-2 text-[13px] font-semibold text-secondary">
                        더 보기 ({rows.length - rowsShown}종목 남음)
                      </button>
                    )}
                    {rows.length === 0 && <p className="py-4 text-center text-[13px] text-tertiary">거래가 있었던 종목이 없어요</p>}
                  </Card>
                </>
              )}

              {s.runs.length > 0 && (
                <Card title="지난 실행">
                  <ul className="divide-y divide-[var(--border-subtle)]">
                    {s.runs.map((m) => (
                      <li key={m.id}>
                        <button onClick={() => openRun(m.id)} className={`flex w-full items-center gap-2 py-2.5 text-left ${run?.id === m.id ? "opacity-60" : ""}`}>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[14px] font-semibold">
                              {m.label} · v{m.n}
                            </span>
                            <span className="block text-[11.5px] text-tertiary">
                              {ago(m.at)} · {m.s.trades.toLocaleString("ko-KR")}번 거래 · 이긴 비율 {m.s.winRate}%
                            </span>
                          </span>
                          <span className={`tabular shrink-0 text-[13px] font-bold ${tone(m.s.avgTrade)}`}>한 번 {sign(m.s.avgTrade)}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
              <Disclaimer />
            </>
          )}
          <div ref={bottomRef} />
        </div>
      </div>

      {/* 아래 입력창 + 마지막 AI 답 */}
      <div className="border-t border-subtle bg-elevated pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto max-w-2xl px-4 pt-2.5">
          {(sending || lastAi || turnErr) && (
            <div className="mb-2">
              {sending ? (
                <p className="text-[13px] text-secondary">
                  <span className="text-tertiary">“{sending.length > 40 ? `${sending.slice(0, 40)}…` : sending}”</span> 생각하는 중…
                </p>
              ) : turnErr ? (
                <p className="text-[13px] text-down">{turnErr}</p>
              ) : (
                lastAi && (
                  <>
                    <button onClick={() => setChatOpen(true)} className="line-clamp-2 text-left text-[13.5px] leading-snug">
                      {lastAi.text}
                      {lastAi.n && <span className="ml-1 text-[12px] font-semibold text-accent">v{lastAi.n}</span>}
                    </button>
                    {lastAi.options && lastAi.options.length > 0 && s.chat[s.chat.length - 1] === lastAi && (
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {lastAi.options.map((o) => (
                          <button key={o} onClick={() => send(o)} className="h-8 rounded-full bg-accent-bg px-3 text-[12.5px] font-semibold text-accent">
                            {o}
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )
              )}
            </div>
          )}
          <div className="flex items-end gap-2 pb-2.5">
            <textarea
              ref={inputRef}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                e.target.style.height = "auto";
                e.target.style.height = `${Math.min(e.target.scrollHeight, 112)}px`;
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && window.matchMedia("(pointer: fine)").matches) {
                  e.preventDefault();
                  void send();
                }
              }}
              rows={1}
              placeholder={rule ? "예: 손절 -5%도 넣어줘 / 10일 들고 있으면?" : "언제 사고 언제 팔지 적어 주세요"}
              className="max-h-28 min-h-[44px] flex-1 resize-none rounded-xl bg-base px-3.5 py-2.5 text-[15px] outline-none placeholder:text-tertiary"
            />
            <button onClick={() => send()} disabled={!text.trim() || !!sending} aria-label="보내기" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent text-white disabled:opacity-40">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M12 19V5M5 12l7-7 7 7" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* 대화 전체 */}
      {chatOpen && (
        <>
          <div className="fixed inset-0 z-[80] bg-black/45" onClick={() => setChatOpen(false)} />
          <div className="fixed inset-x-0 bottom-0 z-[81] mx-auto flex max-h-[80dvh] max-w-2xl flex-col rounded-t-2xl bg-elevated pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-2xl">
            <div className="flex items-center justify-between px-5 pb-2 pt-4">
              <h2 className="text-[17px] font-bold">대화</h2>
              <button onClick={() => setChatOpen(false)} className="h-9 rounded-xl bg-surface px-3 text-[13px] font-semibold">
                닫기
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 pb-2">
              {s.chat.length === 0 && <p className="py-6 text-center text-[13px] text-tertiary">아직 대화가 없어요</p>}
              {s.chat.map((m, i) => (
                <div key={i} className={`flex ${m.role === "user" ? "justify-end" : ""}`}>
                  <div className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-[14px] leading-snug ${m.role === "user" ? "bg-accent text-white" : "bg-surface"}`}>
                    {m.text}
                    {m.n && (
                      <button
                        onClick={() => {
                          setViewN(m.n === latest ? null : m.n!);
                          setTab("chart");
                          setChatOpen(false);
                        }}
                        className="ml-1.5 text-[12px] font-semibold text-accent"
                      >
                        v{m.n} 보기
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      <StockPicker
        open={picker === "chart"}
        onClose={() => setPicker(null)}
        onPick={pickStock}
        tried={triedStocks}
        title="이 전략을 입혀 볼 종목"
      />
      <StockPicker
        open={picker === "bulk"}
        multi
        selected={picked.map((p) => p.code)}
        onClose={() => setPicker(null)}
        onPick={(p) => setPicked((xs) => (xs.some((x) => x.code === p.code) ? xs.filter((x) => x.code !== p.code) : [...xs, p].slice(0, 100)))}
        tried={triedStocks}
        title="돌릴 종목 고르기"
      />

      {notice && (
        <div className="pointer-events-none fixed inset-x-0 bottom-28 z-[90] flex justify-center px-5">
          <div className="rounded-xl bg-elevated px-4 py-2.5 text-[13px] shadow-lg">{notice}</div>
        </div>
      )}
    </div>
  );
}

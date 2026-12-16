"use client";
// 관리자 화면 (2026-12-12) - 설정 '기록' 칸을 대신함. 사람·기간을 골라 무엇을 했는지 읽기 쉬운 목록으로.
// 데이터 비서 / 리포트 / 실험실 / 모의 계좌 / 가격 알림 / 요청(인플루언서) / 저장소. 원본은 각 기록 API (관리자만)
import { Suspense, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { QLogEntry } from "@/lib/assistant/qlog";
import type { RLogEntry } from "@/lib/report/rlog";
import { LLOG_KIND, llogLines, type LLogEntry } from "@/lib/lab/llogText";
import { PLOG_KIND, plogLine, type PLogEntry } from "@/lib/paper/plogText";
import type { PriceAlert } from "@/lib/alerts/price";
import FeedAdmin, { type FeedAdminData } from "./FeedAdmin";
import MiniCandles from "@/components/assistant/MiniCandles";
import { parsePattern } from "@/lib/assistant/candleMatch";
import { AgentStats, MODE_FILTERS, modeMatch, RoutingBadge, TraceDetails, type ModeFilter } from "./AssistantTrace";
import AssistantSettings from "./AssistantSettings";
import MlDevelopment from "./MlDevelopment";
import MlScorecard from "./MlScorecard";

type Q = QLogEntry & { flagged?: boolean; flagNote?: string };
type Tab = "assistant" | "aiSettings" | "mlScores" | "ml" | "report" | "lab" | "paper" | "alerts" | "requests" | "storage";
// 탭 10개를 세 묶음으로 (2026-12-16): 사용 기록(사람·기간을 고르는 것) · ML · 관리. 사용 기록은 요약 카드가 곧 탭
type Group = "activity" | "ml" | "manage";
const GROUPS: { key: Group; label: string; tabs: Tab[] }[] = [
  { key: "activity", label: "사용 기록", tabs: ["assistant", "report", "lab", "paper", "alerts"] },
  { key: "ml", label: "ML", tabs: ["mlScores", "ml"] },
  { key: "manage", label: "관리", tabs: ["aiSettings", "requests", "storage"] },
];
const SUB_LABEL: Partial<Record<Tab, string>> = { mlScores: "성적표", ml: "개발", aiSettings: "AI 분석 설정", requests: "인플루언서 요청", storage: "저장소" };
const groupOf = (t: Tab) => GROUPS.find((g) => g.tabs.includes(t))!.key;
const ALL_TABS = GROUPS.flatMap((g) => g.tabs);
/** 주소의 ?tab= → 탭 (없거나 모르는 값이면 데이터 비서) */
const asTab = (t: string | null): Tab => (ALL_TABS.includes(t as Tab) ? (t as Tab) : "assistant");
const PERIODS: [number, string][] = [
  [1, "오늘"],
  [7, "7일"],
  [30, "30일"],
];

const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const dayOf = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
const isPhoto = (e: QLogEntry) => !!e.photo || /^\[사진/.test(e.q);
const CONF = { high: "확실", review: "확인 받음", low: "못 읽음" } as const;

/** 차트 사진 질문: 누가 읽었나·몇 봉·확실한지 + 읽은 모양(미니 봉). 펼치면 '사진 보기'로 기록해 둔 미리보기(차트 부분만, 30일) */
function PhotoInfo({ e, open }: { e: QLogEntry; open: boolean }) {
  const [src, setSrc] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const p = e.photo;
  const pattern = parsePattern(p?.pattern ?? (e.calls.find((c) => c.name === "match_candles")?.args as { pattern?: string } | undefined)?.pattern);
  const label = !p
    ? "사진 (예전 기록 - 판독 정보 없음)"
    : [p.via === "phone" ? (p.edited ? "폰이 읽고 직접 고침" : "폰이 읽음") : "AI가 읽음", p.count ? `${p.count}봉` : "", p.total ? `사진 속 ${p.total}봉` : "", p.confidence ? CONF[p.confidence] : ""].filter(Boolean).join(" · ");
  async function load() {
    setErr(null);
    const r = await fetch(`/api/assistant/logs/photo?id=${e.id}&day=${dayOf(e.at)}`, { cache: "no-store" }).catch(() => null);
    const b = (await r?.json().catch(() => null)) as { src?: string; error?: { message?: string } } | null;
    if (b?.src) setSrc(b.src);
    else setErr(b?.error?.message ?? "사진을 불러오지 못했어요");
  }
  return (
    <div className="mt-1">
      <div className="flex items-center gap-2 text-[12px] text-tertiary">
        <span className="min-w-0 flex-1 truncate">📷 {label}</span>
        {pattern && <MiniCandles data={pattern.map((b) => [b.o, b.h, b.l, b.c])} count={pattern.length} width={Math.min(110, pattern.length * 10)} height={28} />}
      </div>
      {open && p?.reason && <div className="mt-0.5 text-[12px] text-secondary">폰 판독: {p.reason}</div>}
      {open &&
        (p?.img ? (
          src ? (
            // eslint-disable-next-line @next/next/no-img-element -- 기록에 남긴 작은 data URL
            <img src={src} alt="질문에 붙인 차트 (차트 부분만 줄인 것)" className="mt-1.5 w-full max-w-[360px] rounded-md" />
          ) : (
            <button onClick={load} className="mt-1 text-[12.5px] font-semibold text-accent">
              사진 보기
            </button>
          )
        ) : (
          <div className="mt-0.5 text-[12px] text-tertiary">남긴 사진 없음 (2026-12-15 전 기록이거나 줄이지 못함)</div>
        ))}
      {err && <div className="mt-0.5 text-[12px] text-down">{err}</div>}
    </div>
  );
}

const when = (t: number) => {
  const d = new Date(t + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
const todayStart = (now: number) => {
  const d = new Date(now + 9 * 3600_000);
  return Date.parse(`${d.toISOString().slice(0, 10)}T00:00:00+09:00`);
};
const qWho = (e: Q) => e.who.account ?? (e.who.device ? `기기 ${e.who.device.slice(0, 6)}` : "알 수 없음");
const found = (answer?: string) => answer?.match(/이렇게 찾았어요\s*[:：]\s*([^\n]*)/)?.[1];
const AUTO_FIX = /^화면에서 스크립트 오류가 났어요/;

interface PaperAcct {
  name: string;
  settled: string;
  total: number;
  retPct: number;
  cash: number;
  holdings: { name: string; qty: number; avg: number; lastClose: number; pct: number }[];
  pending: { side: string; name: string; qty?: number; amount?: number; all?: boolean; dd: string }[];
  sold: { name: string; dd: string; price: number; pnlPct: number }[];
}
interface Storage {
  mb: number;
  limitMb: number;
  keys: number;
  byPrefix: { prefix: string; keys: number; mb: number }[];
}

async function getJson<T>(url: string): Promise<T | null> {
  const r = await fetch(url, { cache: "no-store" }).catch(() => null);
  return r?.ok ? ((await r.json()) as T) : null;
}

// 탭은 주소(?tab=)가 기준 - 앱 안 이동·새로고침·뒤로 가기 어느 쪽이든 주소와 화면이 같게 (2026-12-16: 처음엔 첫 화면 때만 주소를 읽어,
// 앱 안에서 /admin?tab=ml로 오면 주소는 ml인데 화면은 데이터 비서였음). useSearchParams는 Suspense 안에서 (미리 그릴 땐 '확인하는 중')
export default function AdminDashboard() {
  return (
    <Suspense fallback={<p className="px-5 pt-10 text-center text-[14px] text-tertiary">확인하는 중…</p>}>
      <Dashboard />
    </Suspense>
  );
}

function Dashboard() {
  const [ok, setOk] = useState<boolean | null>(null);
  const tab = asTab(useSearchParams().get("tab"));
  // 묶음마다 마지막에 본 탭 (묶음을 오가도 보던 곳으로). 지금 묶음은 늘 지금 탭
  const [lastTab, setLastTab] = useState<Record<Group, Tab>>({ activity: "assistant", ml: "mlScores", manage: "aiSettings" });
  const setTab = (t: Tab) => {
    setLastTab((m) => ({ ...m, [groupOf(tab)]: tab, [groupOf(t)]: t }));
    window.history.replaceState(null, "", `?tab=${t}`); // Next 라우터와 이어져 useSearchParams가 따라 바뀜
  };
  const [days, setDays] = useState(1);
  const [who, setWho] = useState<string>("아버지");
  const [q, setQ] = useState<Q[] | null>(null);
  const [r, setR] = useState<RLogEntry[] | null>(null);
  const [l, setL] = useState<LLogEntry[] | null>(null);
  const [p, setP] = useState<PLogEntry[] | null>(null);
  const [accts, setAccts] = useState<PaperAcct[] | null>(null);
  const [alerts, setAlerts] = useState<{ name: string; items: (PriceAlert & { lastClose: number | null })[] }[] | null>(null);
  const [storage, setStorage] = useState<Storage | null>(null);
  const [feed, setFeed] = useState<FeedAdminData | null>(null);
  const [feedTick, setFeedTick] = useState(0);
  const [months, setMonths] = useState<string[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [photoOnly, setPhotoOnly] = useState(false);
  const [modeFilter, setModeFilter] = useState<ModeFilter>("all");
  const [now] = useState(() => Date.now()); // 화면을 연 때 기준

  useEffect(() => {
    let alive = true;
    getJson<{ account: { role?: string } | null }>("/api/auth/me").then((b) => alive && setOk(b?.account?.role === "admin"));
    return () => {
      alive = false;
    };
  }, []);

  // 기록은 30일치를 한 번에 받아 두고 화면에서 기간·사람으로 거름
  useEffect(() => {
    if (!ok) return;
    let alive = true;
    getJson<{ logs: Q[] }>("/api/assistant/logs?days=30").then((b) => alive && setQ(b?.logs ?? []));
    getJson<{ logs: RLogEntry[] }>("/api/report/logs?days=30").then((b) => alive && setR(b?.logs ?? []));
    getJson<{ logs: LLogEntry[] }>("/api/lab/logs?days=30").then((b) => alive && setL(b?.logs ?? []));
    getJson<{ logs: PLogEntry[] }>("/api/paper/logs?days=30").then((b) => alive && setP(b?.logs ?? []));
    getJson<{ accounts: PaperAcct[] }>("/api/paper/accounts").then((b) => alive && setAccts(b?.accounts ?? []));
    getJson<{ accounts: { name: string; items: (PriceAlert & { lastClose: number | null })[] }[] }>("/api/admin/alerts").then((b) => alive && setAlerts(b?.accounts ?? []));
    getJson<{ months?: string[] }>("/api/admin/digest").then((b) => alive && setMonths(b?.months ?? []));
    return () => {
      alive = false;
    };
  }, [ok]);
  useEffect(() => {
    if (!ok) return;
    let alive = true;
    getJson<FeedAdminData>("/api/admin/feed").then((b) => alive && b && setFeed(b));
    return () => {
      alive = false;
    };
  }, [ok, feedTick]);
  useEffect(() => {
    if (!ok || tab !== "storage" || storage) return;
    let alive = true;
    getJson<Storage>("/api/admin/storage").then((b) => alive && b && setStorage(b));
    return () => {
      alive = false;
    };
  }, [ok, tab, storage]);

  const since = useMemo(() => (days === 1 ? todayStart(now) : now - days * 86400_000), [days, now]);
  const people = useMemo(() => {
    const s = new Set<string>();
    q?.forEach((e) => s.add(qWho(e)));
    r?.forEach((e) => s.add(e.who.name));
    l?.forEach((e) => s.add(e.who.name));
    p?.forEach((e) => s.add(e.who.name));
    return ["전체", ...[...s].sort((a, b) => (a === "아버지" ? -1 : b === "아버지" ? 1 : a.localeCompare(b)))];
  }, [q, r, l, p]);
  const pick = <T,>(xs: T[] | null, at: (x: T) => number, name: (x: T) => string) => (xs ?? []).filter((x) => at(x) >= since && (who === "전체" || name(x) === who));
  const fq = pick(q, (e) => e.at, qWho);
  const fr = pick(r, (e) => e.at, (e) => e.who.name);
  const fl = pick(l, (e) => e.at, (e) => e.who.name);
  const fp = pick(p, (e) => e.at, (e) => e.who.name);
  const qFail = fq.filter((e) => e.error).length;
  const qPhoto = fq.filter(isPhoto).length;
  const shownQ = fq.filter((e) => (!photoOnly || isPhoto(e)) && modeMatch(e, modeFilter));
  const hasRouting = fq.some((e) => e.routing || e.trace);
  const qMid = fq.length ? [...fq].sort((a, b) => a.ms - b.ms)[Math.floor(fq.length / 2)].ms / 1000 : 0;
  const myAlerts = (alerts ?? []).filter((a) => who === "전체" || a.name === who).flatMap((a) => a.items.map((x) => ({ ...x, owner: a.name })));

  if (ok === null) return <p className="px-5 pt-10 text-center text-[14px] text-tertiary">확인하는 중…</p>;
  if (!ok) return <p className="px-5 pt-10 text-center text-[14px] text-secondary">관리자만 볼 수 있어요</p>;

  const group = groupOf(tab);
  const pendingRequests = feed ? feed.requests.filter((x) => x.status === "pending").length : 0;
  const chip = (on: boolean) => `h-8 shrink-0 rounded-full px-3 text-[13px] font-semibold ${on ? "bg-accent text-white" : "bg-surface text-secondary"}`;
  const card = (label: string, value: string, sub?: string, t?: Tab) => (
    <button onClick={() => t && setTab(t)} aria-pressed={tab === t} className={`rounded-xl bg-surface p-3 text-left ${tab === t ? "ring-2 ring-[var(--accent)]" : ""}`}>
      <div className="text-[12px] text-tertiary">{label}</div>
      <div className="tabular mt-0.5 text-[18px] font-bold">{value}</div>
      {sub && <div className="text-[11.5px] text-tertiary">{sub}</div>}
    </button>
  );

  return (
    <div className="px-5 pb-28 pt-4">
      {/* 묶음: 사용 기록 · ML · 관리 */}
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface p-1" role="tablist" aria-label="관리자 메뉴">
        {GROUPS.map((g) => (
          <button
            key={g.key}
            role="tab"
            aria-selected={group === g.key}
            onClick={() => setTab(g.key === group ? tab : lastTab[g.key])}
            className={`h-10 rounded-lg text-[14px] font-semibold ${group === g.key ? "bg-fill text-primary" : "text-tertiary"}`}
          >
            {g.label}
          </button>
        ))}
      </div>

      {group === "activity" ? (
        <>
          {/* 누구 · 언제 - 사용 기록에만 해당 */}
          <div className="mt-3 flex gap-1.5 overflow-x-auto">
            {people.map((n) => (
              <button key={n} onClick={() => setWho(n)} className={chip(who === n)}>
                {n}
              </button>
            ))}
          </div>
          <div className="mt-2 flex gap-1.5">
            {PERIODS.map(([d, label]) => (
              <button key={d} onClick={() => setDays(d)} className={chip(days === d)}>
                {label}
              </button>
            ))}
          </div>
          {/* 요약 카드 = 탭 */}
          <div className="mt-3 grid grid-cols-3 gap-2">
            {card("데이터 비서", `${fq.length}개`, fq.length ? `실패 ${qFail} · 중간 ${Math.round(qMid)}초${qPhoto ? ` · 사진 ${qPhoto}` : ""}` : undefined, "assistant")}
            {card("리포트", `${fr.length}번`, undefined, "report")}
            {card("실험실", `${fl.length}번`, undefined, "lab")}
            {card("모의 계좌", `${fp.length}건`, undefined, "paper")}
            {card("가격 알림", `${myAlerts.filter((a) => !a.hitAt).length}개`, `도착 ${myAlerts.filter((a) => a.hitAt).length}`, "alerts")}
          </div>
        </>
      ) : (
        <div className="mt-3 flex gap-1 rounded-xl bg-surface p-1">
          {GROUPS.find((g) => g.key === group)!.tabs.map((k) => (
            <button
              key={k}
              onClick={() => setTab(k)}
              aria-pressed={tab === k}
              className={`h-9 flex-auto whitespace-nowrap rounded-lg px-3 text-[13px] font-semibold ${tab === k ? "bg-fill text-primary" : "text-tertiary"}`}
            >
              {SUB_LABEL[k]}
              {k === "requests" && pendingRequests > 0 && <span className="ml-1 text-accent">{pendingRequests}</span>}
            </button>
          ))}
        </div>
      )}

      <div className="mt-3 text-[13px]">
        {tab === "assistant" &&
          (q === null ? (
            <Loading />
          ) : fq.length === 0 ? (
            <Empty />
          ) : (
            <>
            <div className="mb-1 flex gap-1.5">
              <button onClick={() => setPhotoOnly(false)} className={chip(!photoOnly)}>
                전체 {fq.length}
              </button>
              <button onClick={() => setPhotoOnly(true)} className={chip(photoOnly)}>
                사진 {qPhoto}
              </button>
            </div>
            {hasRouting && (
              <div className="mb-2 flex gap-1.5 overflow-x-auto">
                {MODE_FILTERS.map(([k, label]) => (
                  <button key={k} onClick={() => setModeFilter(k)} className={chip(modeFilter === k)}>
                    {label} {fq.filter((e) => (!photoOnly || isPhoto(e)) && modeMatch(e, k)).length}
                  </button>
                ))}
              </div>
            )}
            <AgentStats logs={shownQ} />
            {shownQ.length === 0 && <Empty />}
            <ul className="divide-y divide-[var(--border-subtle)]">
              {shownQ.map((e) => (
                <li key={e.id} className="py-2.5">
                  <button onClick={() => setOpen(open === e.id ? null : e.id)} className="block w-full text-left">
                    <div className="flex gap-1.5 text-[11.5px] text-tertiary">
                      <span>{when(e.at)}</span>
                      <span>· {qWho(e)}</span>
                      {e.who.page && <span>· {e.who.page}</span>}
                      {e.flagged && <span className="text-down">· 이상해요{e.flagNote ? `: ${e.flagNote}` : ""}</span>}
                      <span className="ml-auto">{Math.round(e.ms / 1000)}초</span>
                    </div>
                    <div className="mt-0.5 text-[14px] font-semibold">{e.q}</div>
                    {(e.routing || e.trace) && (
                      <div className="mt-0.5">
                        <RoutingBadge e={e} />
                      </div>
                    )}
                    {e.error ? (
                      <div className="mt-0.5 text-down">실패 - {e.error.replace(/^[A-Z_]+:\s*/, "").slice(0, 80)}</div>
                    ) : (
                      <div className="mt-0.5 text-secondary">
                        {found(e.answer) ?? (e.answer ?? "").split("\n").find((x) => x.trim() && !/마감 기준/.test(x))?.slice(0, 80)}
                        {e.cards != null && <span className="text-tertiary"> · {e.cards}개</span>}
                      </div>
                    )}
                  </button>
                  {isPhoto(e) && <PhotoInfo e={e} open={open === e.id} />}
                  {open === e.id && (
                    <div className="mt-2 rounded-lg bg-surface p-2.5 text-[12px] text-secondary">
                      <TraceDetails e={e} />
                      {e.calls.map((c, i) => (
                        <div key={i} className="break-all">
                          조회: {c.name} {JSON.stringify(c.args)}
                          {c.cached ? " (재사용)" : ""}
                        </div>
                      ))}
                      {e.notes.length > 0 && <div className="mt-1 text-tertiary">모델: {e.notes.join(" / ")} → {e.model}</div>}
                      {e.answer && <div className="mt-1 max-h-72 overflow-y-auto whitespace-pre-line rounded-md bg-base p-2">{e.answer}</div>}
                      {/* 다 읽고 바로 접게 - 접은 뒤 그 질문 제목이 화면 위로 올라가 있으면 제목으로 돌아감 */}
                      <button
                        onClick={(ev) => {
                          const li = ev.currentTarget.closest("li");
                          setOpen(null);
                          requestAnimationFrame(() => li?.scrollIntoView({ block: "nearest" }));
                        }}
                        className="mt-2 w-full rounded-md bg-base py-2 text-[12.5px] font-medium text-secondary"
                      >
                        ▴ 접기
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
            </>
          ))}

        {tab === "aiSettings" && <AssistantSettings />}
        {tab === "mlScores" && <MlScorecard />}
        {tab === "ml" && <MlDevelopment />}

        {tab === "report" &&
          (r === null ? (
            <Loading />
          ) : fr.length === 0 ? (
            <Empty />
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {fr.map((e) => (
                <li key={e.id} className="py-2.5">
                  <div className="flex gap-1.5 text-[11.5px] text-tertiary">
                    <span>{when(e.at)}</span>
                    <span>· {e.who.name}</span>
                    <span className="min-w-0 truncate">· {e.report.title}</span>
                    <span className="ml-auto shrink-0">{Math.round(e.ms / 1000)}초</span>
                  </div>
                  <div className="mt-0.5 text-[14px] font-semibold">{AUTO_FIX.test(e.q) ? "(화면 오류를 자동으로 고침)" : e.q || "(처음 화면 자동 생성)"}</div>
                  <div className={`mt-0.5 ${e.result === "error" ? "text-down" : "text-secondary"}`}>
                    {e.result === "version" ? `새 버전 V${e.ver?.n}` : e.result === "reply" ? "답만 함" : e.result === "cancelled" ? "멈춤" : `실패 - ${e.error ?? ""}`}
                  </div>
                </li>
              ))}
            </ul>
          ))}

        {tab === "lab" &&
          (l === null ? (
            <Loading />
          ) : fl.length === 0 ? (
            <Empty />
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {fl.map((e) => {
                const x = llogLines(e);
                return (
                  <li key={e.id} className="py-2.5">
                    <div className="flex gap-1.5 text-[11.5px] text-tertiary">
                      <span>{when(e.at)}</span>
                      <span>· {e.who.name}</span>
                      <span>· {LLOG_KIND[e.kind]}</span>
                      <span className="min-w-0 truncate">· {e.strategy.title}</span>
                    </div>
                    <div className="mt-0.5 text-[14px] font-semibold">{x.head}</div>
                    {x.result && <div className={`mt-0.5 ${e.error ? "text-down" : "text-secondary"}`}>{x.result}</div>}
                  </li>
                );
              })}
            </ul>
          ))}

        {tab === "paper" && (
          <>
            {(accts ?? [])
              .filter((a) => who === "전체" || a.name === who)
              .map((a) => (
                <div key={a.name} className="mb-3 rounded-xl bg-surface p-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-[14px] font-bold">{a.name}</span>
                    <span className={`tabular font-semibold ${a.retPct > 0 ? "text-up" : a.retPct < 0 ? "text-down" : "text-secondary"}`}>
                      {won(a.total)}원 ({a.retPct > 0 ? "+" : ""}
                      {a.retPct}%)
                    </span>
                  </div>
                  <div className="mt-1 text-[12px] text-tertiary">현금 {won(a.cash)}원 · {a.settled.slice(4, 6)}/{a.settled.slice(6)} 정산</div>
                  {a.holdings.map((h) => (
                    <div key={h.name} className="tabular mt-1 text-secondary">
                      보유 {h.name} {h.qty}주 · 평균 {won(h.avg)} → {won(h.lastClose)} <span className={h.pct >= 0 ? "text-up" : "text-down"}>({h.pct > 0 ? "+" : ""}{h.pct}%)</span>
                    </div>
                  ))}
                  {a.pending.map((o, i) => (
                    <div key={i} className="mt-1 text-secondary">
                      대기 {o.side === "buy" ? "사기" : "팔기"} {o.name} {o.amount ? `${won(o.amount)}원어치` : o.all ? "전부" : `${o.qty}주`} · {o.dd.slice(4, 6)}/{o.dd.slice(6)} 시가
                    </div>
                  ))}
                </div>
              ))}
            {p === null ? (
              <Loading />
            ) : fp.length === 0 ? (
              <Empty />
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {fp.map((e) => (
                  <li key={e.id} className="py-2.5">
                    <div className="flex gap-1.5 text-[11.5px] text-tertiary">
                      <span>{when(e.at)}</span>
                      <span>· {e.who.name}</span>
                      <span>· {PLOG_KIND[e.kind]}</span>
                    </div>
                    <div className={`mt-0.5 text-[14px] ${e.kind === "reject" ? "text-down" : ""}`}>{plogLine(e)}</div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}

        {tab === "alerts" &&
          (alerts === null ? (
            <Loading />
          ) : myAlerts.length === 0 ? (
            <Empty text="정해 둔 가격 알림이 없어요" />
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {myAlerts.map((a) => (
                <li key={a.id} className="flex items-baseline gap-2 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="text-[11.5px] text-tertiary">{a.owner} · {when(a.createdAt)} 정함</span>
                    <span className="block text-[14px] font-semibold">
                      {a.name} <span className={a.dir === "above" ? "text-up" : "text-down"}>{won(a.price)}원 {a.dir === "above" ? "이상" : "이하"}</span>
                    </span>
                  </span>
                  <span className="tabular shrink-0 text-right text-[12.5px]">
                    {a.hitAt ? (
                      <span className="text-accent">도착 {when(a.hitAt)}</span>
                    ) : a.lastClose ? (
                      <span className="text-secondary">
                        종가 {won(a.lastClose)} · {(((a.price / a.lastClose - 1) * 100) > 0 ? "+" : "") + Math.round((a.price / a.lastClose - 1) * 1000) / 10}% 남음
                      </span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          ))}

        {tab === "requests" && (feed ? <FeedAdmin data={feed} reload={() => setFeedTick((t) => t + 1)} /> : <Loading />)}

        {tab === "storage" && (
          <div>
            {storage ? (
              <>
                <p className="text-[14px]">
                  <b>{storage.mb}MB</b> / 무료 한도 {storage.limitMb}MB · 키 {storage.keys}개
                </p>
                <ul className="mt-2 space-y-1 text-secondary">
                  {storage.byPrefix.slice(0, 12).map((x) => (
                    <li key={x.prefix} className="tabular flex justify-between">
                      <span>{x.prefix}</span>
                      <span>
                        {x.keys}개 · {x.mb}MB
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <Loading />
            )}
            <div className="mt-4 text-secondary">
              월간 보관본(영구):{" "}
              {months.length === 0
                ? "매달 초에 지난달 것이 만들어져요"
                : months.map((m, i) => (
                    <span key={m}>
                      {i > 0 && " · "}
                      <a href={`/api/admin/digest?m=${m}`} target="_blank" rel="noreferrer" className="font-semibold text-accent">
                        {m.slice(0, 4)}.{m.slice(4)}
                      </a>
                    </span>
                  ))}
            </div>
            <p className="mt-2 text-[12px] text-tertiary">기록은 90일 뒤 지워지고, 질문·요청 원문과 통계는 월간 보관본에 계속 남아요.</p>
          </div>
        )}
      </div>
    </div>
  );
}

const Loading = () => <p className="py-6 text-center text-tertiary">불러오는 중…</p>;
const Empty = ({ text = "이 기간에 기록이 없어요" }: { text?: string }) => <p className="py-6 text-center text-tertiary">{text}</p>;

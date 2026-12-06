"use client";

import Link from "next/link";
import { useScrollRestore, useSessionState } from "@/lib/hooks/useSessionState";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import { MAX_STREAK, MIN_STREAK } from "@/lib/krx/movers";
import { SUBJECT_LABEL, SUBJECTS, selectFlowStreaks, type FlowSnapshot, type FlowStreakRow, type FlowSubject } from "@/lib/krx/flows";
import ExportSheet, { scopeLabel } from "./ExportSheet";
import MoversHeader, { fmtBasDd } from "./MoversHeader";
import { MlBadge, MlLegend, useMlGrades, type MlGrade } from "@/components/ml/MlBadge";

// 수급: 개인·외국인·기관·외국인+기관(둘 다 같은 방향)의 N일 연속 순매수·순매도 (금액 기준)

type Direction = "buy" | "sell";
type SortKey = "last" | "sum" | "pct";

const LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };
const SUFFIX: Record<KrxMarket, string> = { KOSPI: ".KS", KOSDAQ: ".KQ" };
const SORT_LABEL: Record<SortKey, string> = { last: "전일 순매수 금액", sum: "누적 순매수 금액", pct: "전일 등락률" };
const PAGE = 50;

/** 원 → "+1,234억" / "-3,450만" / "+1.2조" */
export function formatWon(won: number): string {
  const sign = won > 0 ? "+" : won < 0 ? "-" : "";
  const a = Math.abs(won);
  if (a >= 1e12) return `${sign}${(a / 1e12).toFixed(1)}조`;
  if (a >= 1e8) return `${sign}${Math.round(a / 1e8).toLocaleString("ko-KR")}억`;
  if (a >= 1e4) return `${sign}${Math.round(a / 1e4).toLocaleString("ko-KR")}만`;
  return `${sign}${a.toLocaleString("ko-KR")}원`;
}

function Row({ r, direction, ml }: { r: FlowStreakRow; direction: Direction; ml?: MlGrade }) {
  const dirCls = direction === "buy" ? "text-up" : "text-down";
  const badgeCls = direction === "buy" ? "bg-up-bg text-up" : "bg-down-bg text-down";
  const pctCls = r.changePct == null ? "" : r.changePct > 0 ? "text-up" : r.changePct < 0 ? "text-down" : "text-tertiary";
  return (
    <li>
      <Link href={`/stock/${r.code}${SUFFIX[r.market]}`} className="flex items-center justify-between gap-3 py-3">
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-semibold">{r.name}</span>
            <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold ${badgeCls}`}>
              {r.streakLength}일째 {direction === "buy" ? "순매수" : "순매도"}
            </span>
            <MlBadge g={ml} />
          </span>
          <span className="tabular mt-0.5 block text-[12px] text-tertiary">
            전일 <span className={`font-semibold ${dirCls}`}>{formatWon(r.lastValue)}</span> · 누적{" "}
            <span className={`font-semibold ${dirCls}`}>{formatWon(r.sumValue)}</span>
          </span>
        </span>
        <span className="tabular shrink-0 text-right">
          <span className="block text-[15px] font-bold">{r.close != null ? r.close.toLocaleString("ko-KR") : "-"}</span>
          {r.changePct != null && (
            <span className={`block text-[12px] font-medium ${pctCls}`}>
              {r.changePct > 0 ? "+" : ""}
              {r.changePct.toFixed(2)}%
            </span>
          )}
        </span>
      </Link>
    </li>
  );
}

export default function FlowsView({ basDd, initialDays, toggle }: { basDd?: string; initialDays: number; toggle: ReactNode }) {
  const [data, setData] = useState<{ days: FlowSnapshot[]; prices: KrxDailyRow[] | null } | null>(null);
  const [error, setError] = useState<"none" | "empty" | null>(null);
  // 고른 값은 이 탭에 기억 — 종목을 보고 뒤로 와도 그대로
  const [investor, setInvestor] = useSessionState<FlowSubject>("flow.investor", "foreign");
  const [streakDays, setStreakDays] = useSessionState("flow.streakDays", initialDays);
  const [market, setMarket] = useSessionState<KrxMarket>("flow.market", "KOSPI");
  const [direction, setDirection] = useSessionState<Direction>("flow.direction", "buy");
  const [sort, setSort] = useSessionState<SortKey>("flow.sort", "last");
  const [query, setQuery] = useSessionState("flow.query", "");
  const [limit, setLimit] = useSessionState("flow.limit", PAGE);
  useScrollRestore("flow", !!data);
  const [exportOpen, setExportOpen] = useState(false);
  const [exportInvestor, setExportInvestor] = useState<FlowSubject>("foreign");

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/flows${basDd ? `?d=${basDd}` : ""}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((body: { days: FlowSnapshot[]; prices: KrxDailyRow[] | null }) => !cancelled && setData(body))
      .catch((status) => !cancelled && setError(status === 404 ? "empty" : "none"));
    return () => {
      cancelled = true;
    };
  }, [basDd]);

  const days = data?.days;
  const available = days?.length ?? 0;
  const flows = useMemo(
    () => (days && available >= streakDays ? selectFlowStreaks(days, investor, streakDays, data?.prices ?? undefined) : []),
    [days, available, streakDays, investor, data?.prices]
  );
  const current = flows.find((m) => m.market === market);

  const list = useMemo(() => {
    const base = current ? (direction === "buy" ? current.buy : current.sell) : [];
    const q = query.trim().replace(/\s+/g, "").toUpperCase();
    const filtered = q ? base.filter((r) => r.name.replace(/\s+/g, "").toUpperCase().includes(q)) : base;
    const sorted = [...filtered];
    const s = direction === "buy" ? 1 : -1;
    if (sort === "sum") sorted.sort((a, b) => s * (b.sumValue - a.sumValue));
    else if (sort === "pct") sorted.sort((a, b) => s * ((b.changePct ?? 0) - (a.changePct ?? 0)));
    return sorted; // "last"는 selectFlowStreaks 기본 정렬
  }, [current, direction, query, sort]);

  const dd = days?.[days.length - 1]?.basDd;
  const ml = useMlGrades(dd);
  const resetPaging = () => setLimit(PAGE);
  const maxAvailable = Math.min(MAX_STREAK, available);

  return (
    <main className="px-5 pt-6">
      <MoversHeader
        title="연속 순매수·순매도"
        subtitle={`${dd ? `${fmtBasDd(dd)} 장 마감 기준 · ` : ""}국장 개별주 · 순매수 금액 기준 (KRX)`}
        onExport={() => {
          setExportInvestor(investor);
          setExportOpen(true);
        }}
        exportDisabled={!days || available < MIN_STREAK}
        toggle={toggle}
      />
      {days && (
        <ExportSheet
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          maxAvailable={maxAvailable}
          defaultScope={Math.min(streakDays, available)}
          note="코스피·코스닥 모두 담겨요 (시장 열로 구분)"
          describe={(scope) => {
            const who = SUBJECT_LABEL[exportInvestor];
            return scope === "all"
              ? `${who} · 2~${maxAvailable}일 연속 결과 전부 · 엑셀은 데이터 한 장, PDF는 보고서`
              : `${who} · ${scope}일 연속 순매수·순매도 종목 · 엑셀은 데이터 한 장, PDF는 보고서`;
          }}
          onRun={async (format, scope) => {
            const mod = await import("@/lib/export/flows");
            const results = mod.flowResultsFor(days, data?.prices ?? undefined, [exportInvestor], scope);
            const who = SUBJECT_LABEL[exportInvestor].replace("+", "");
            const base = days[days.length - 1].basDd;
            const filename = `연속순매수순매도_${who}_${scopeLabel(scope, maxAvailable)}_${base}.${format === "excel" ? "xlsx" : "pdf"}`;
            if (format === "excel") await mod.exportFlowsExcel(results, { basDd: base }, filename);
            else await mod.exportFlowsPdf(results, { basDd: base }, filename);
          }}
        >
          <div className="mt-3 text-[13px] font-medium text-secondary">투자자</div>
          <div className="mt-2 grid grid-cols-4 gap-1.5">
            {SUBJECTS.map((v) => (
              <button
                key={v}
                onClick={() => setExportInvestor(v)}
                className={`h-10 rounded-xl text-[13px] font-semibold ${
                  exportInvestor === v ? "bg-accent text-white" : "bg-surface text-secondary"
                }`}
              >
                {SUBJECT_LABEL[v]}
              </button>
            ))}
          </div>
        </ExportSheet>
      )}

      {/* 투자자 */}
      <div className="mt-3 flex gap-1 rounded-xl bg-surface p-1">
        {SUBJECTS.map((v) => (
          <button
            key={v}
            onClick={() => {
              setInvestor(v);
              resetPaging();
            }}
            className={`h-9 flex-1 rounded-lg font-semibold ${v === "foreignInst" ? "text-[13px]" : "text-[14px]"} ${
              investor === v ? "bg-fill text-primary" : "text-tertiary"
            }`}
          >
            {SUBJECT_LABEL[v]}
          </button>
        ))}
      </div>

      {/* 연속 일수 */}
      <div className="mt-3 flex items-center gap-2">
        <span className="shrink-0 text-[13px] text-secondary">연속</span>
        <div className="flex flex-1 gap-1 rounded-xl bg-surface p-1">
          {Array.from({ length: MAX_STREAK - MIN_STREAK + 1 }, (_, i) => MIN_STREAK + i).map((n) => (
            <button
              key={n}
              onClick={() => {
                setStreakDays(n);
                resetPaging();
              }}
              disabled={days != null && available < n}
              className={`h-9 flex-1 rounded-lg text-[14px] font-semibold disabled:opacity-30 ${
                streakDays === n ? "bg-fill text-primary" : "text-tertiary"
              }`}
            >
              {n}일
            </button>
          ))}
        </div>
      </div>

      {/* 시장 요약 카드 (탭 겸용) */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {(["KOSPI", "KOSDAQ"] as const).map((m) => {
          const mv = flows.find((x) => x.market === m);
          return (
            <button
              key={m}
              onClick={() => {
                setMarket(m);
                resetPaging();
              }}
              className={`rounded-2xl p-3.5 text-left ${market === m ? "bg-fill ring-2 ring-accent" : "bg-surface"}`}
            >
              <div className="text-[13px] font-semibold text-secondary">{LABEL[m]}</div>
              <div className="tabular mt-1 flex items-baseline gap-2.5">
                <span className="text-[18px] font-bold text-up">▲{mv ? mv.buy.length : "-"}</span>
                <span className="text-[18px] font-bold text-down">▼{mv ? mv.sell.length : "-"}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* 순매수/순매도 + 정렬 */}
      <div className="mt-4 flex gap-1 rounded-xl bg-surface p-1">
        {(["buy", "sell"] as const).map((d) => (
          <button
            key={d}
            onClick={() => {
              setDirection(d);
              resetPaging();
            }}
            className={`h-10 flex-1 rounded-lg text-[14px] font-bold ${
              direction === d ? (d === "buy" ? "bg-up-bg text-up" : "bg-down-bg text-down") : "text-tertiary"
            }`}
          >
            연속 {d === "buy" ? "순매수" : "순매도"} {current ? (d === "buy" ? current.buy.length : current.sell.length) : ""}
          </button>
        ))}
      </div>

      <div className="mt-3 flex gap-2">
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            resetPaging();
          }}
          placeholder="종목명 검색"
          className="h-10 min-w-0 flex-1 rounded-xl bg-surface px-3.5 text-[14px] outline-none placeholder:text-tertiary"
        />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          aria-label="정렬"
          className="h-10 shrink-0 rounded-xl bg-surface px-2.5 text-[13px] font-semibold text-secondary outline-none"
        >
          {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
            <option key={k} value={k}>
              {SORT_LABEL[k]}
            </option>
          ))}
        </select>
      </div>

      {/* 목록 */}
      {error === "none" && <p className="mt-10 text-center text-[14px] text-secondary">데이터를 불러오지 못했어요</p>}
      {error === "empty" && (
        <p className="mt-10 text-center text-[14px] text-secondary">아직 수급 데이터가 없어요 · 다음 아침 알림 때부터 쌓여요</p>
      )}
      {!days && !error && (
        <div className="mt-4 flex flex-col gap-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-surface" />
          ))}
        </div>
      )}
      {days && available < streakDays && (
        <p className="mt-10 text-center text-[14px] text-secondary">
          아직 {streakDays}일치 데이터가 쌓이지 않았어요 (현재 {available}일)
        </p>
      )}
      <MlLegend show={Object.keys(ml).length > 0} />
      {current && (
        <section className="mt-2 pb-6">
          {list.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-tertiary">{query ? `'${query}' 종목이 없어요` : "해당 종목이 없어요"}</p>
          ) : (
            <>
              <ul className="divide-y divide-subtle">
                {list.slice(0, limit).map((r) => (
                  <Row key={r.code} r={r} direction={direction} ml={ml[r.code]} />
                ))}
              </ul>
              {list.length > limit && (
                <button
                  onClick={() => setLimit((l) => l + PAGE)}
                  className="mt-3 h-11 w-full rounded-xl bg-surface text-[13px] font-semibold text-secondary"
                >
                  더보기 ({list.length - limit}종목)
                </button>
              )}
            </>
          )}
        </section>
      )}
    </main>
  );
}

"use client";

import Link from "next/link";
import { useScrollRestore, useSessionState } from "@/lib/hooks/useSessionState";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { KrxMarket } from "@/lib/krx/openapi";
import type { KrxSnapshot } from "@/lib/krx/snapshot";
import { MAX_STREAK, MIN_STREAK, selectMovers, type StreakRow } from "@/lib/krx/movers";
import ExportSheet, { scopeLabel } from "./ExportSheet";
import MoversHeader, { fmtBasDd } from "./MoversHeader";
import { MlBadge, MlLegend, useMlGrades, type MlGrade } from "@/components/ml/MlBadge";

// 가격: 연속 상승·하락 (카톡 [전체 보기]의 기본 화면)

interface Props {
  basDd?: string;
  streakDays: number;
  markets: { KOSPI: boolean; KOSDAQ: boolean };
  toggle: ReactNode;
}

type Direction = "up" | "down";
type SortKey = "today" | "streak" | "value";

const LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };
const SUFFIX: Record<KrxMarket, string> = { KOSPI: ".KS", KOSDAQ: ".KQ" };
const SORT_LABEL: Record<SortKey, string> = { today: "전일 등락률", streak: "누적 등락률", value: "거래대금" };
const PAGE = 50;

const signed = (v: number, digits = 2) => `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;

function formatValue(won?: number): string {
  if (!won || !Number.isFinite(won)) return "";
  if (won >= 1e12) return `${(won / 1e12).toFixed(1)}조`;
  if (won >= 1e8) return `${Math.round(won / 1e8).toLocaleString("ko-KR")}억`;
  return `${Math.round(won / 1e4).toLocaleString("ko-KR")}만`;
}

function Row({ r, direction, ml }: { r: StreakRow; direction: Direction; ml?: MlGrade }) {
  const dirCls = direction === "up" ? "text-up" : "text-down";
  const badgeCls = direction === "up" ? "bg-up-bg text-up" : "bg-down-bg text-down";
  return (
    <li>
      <Link href={`/stock/${r.code}${SUFFIX[r.market]}`} className="flex items-center justify-between gap-3 py-3">
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-semibold">{r.name}</span>
            <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-bold ${badgeCls}`}>
              {r.streakLength}일째 {direction === "up" ? "상승" : "하락"}
            </span>
            <MlBadge g={ml} />
          </span>
          <span className="tabular mt-0.5 block text-[12px] text-tertiary">
            누적 <span className={`font-semibold ${dirCls}`}>{signed(r.streakPct, 1)}</span>
            {r.tradeValue ? ` · 거래대금 ${formatValue(r.tradeValue)}` : ""}
          </span>
        </span>
        <span className="tabular shrink-0 text-right">
          <span className="block text-[15px] font-bold">{r.close.toLocaleString("ko-KR")}</span>
          <span className={`block text-[12px] font-medium ${dirCls}`}>
            {r.change > 0 ? "+" : r.change < 0 ? "-" : ""}
            {Math.abs(r.change).toLocaleString("ko-KR")} ({signed(r.changePct)})
          </span>
        </span>
      </Link>
    </li>
  );
}

export default function PriceView({ basDd, streakDays: initialDays, markets, toggle }: Props) {
  const [days, setDays] = useState<KrxSnapshot[] | null>(null);
  const [error, setError] = useState(false);
  // 고른 값은 이 탭에 기억 — 종목을 보고 뒤로 와도 그대로
  const [streakDays, setStreakDays] = useSessionState("price.streakDays", initialDays);
  const initialMarket: KrxMarket = markets.KOSPI ? "KOSPI" : "KOSDAQ";
  const [market, setMarket] = useSessionState<KrxMarket>("price.market", initialMarket);
  const [direction, setDirection] = useSessionState<Direction>("price.direction", "up");
  const [sort, setSort] = useSessionState<SortKey>("price.sort", "today");
  const [query, setQuery] = useSessionState("price.query", "");
  const [limit, setLimit] = useSessionState("price.limit", PAGE);
  const [exportOpen, setExportOpen] = useState(false);

  useScrollRestore("price", !!days);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/movers${basDd ? `?d=${basDd}` : ""}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((body: { days: KrxSnapshot[] }) => !cancelled && setDays(body.days))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [basDd]);

  const available = days?.length ?? 0;
  const movers = useMemo(
    () =>
      days && available >= streakDays
        ? selectMovers(days.map((d) => d.rows), { enabled: true, streakDays, markets: { KOSPI: true, KOSDAQ: true } })
        : [],
    [days, available, streakDays]
  );
  const current = movers.find((m) => m.market === market);

  const list = useMemo(() => {
    const base = current ? (direction === "up" ? current.up : current.down) : [];
    const q = query.trim().replace(/\s+/g, "").toUpperCase();
    const filtered = q ? base.filter((r) => r.name.replace(/\s+/g, "").toUpperCase().includes(q)) : base;
    const sorted = [...filtered];
    if (sort === "streak") sorted.sort((a, b) => (direction === "up" ? b.streakPct - a.streakPct : a.streakPct - b.streakPct));
    else if (sort === "value") sorted.sort((a, b) => (b.tradeValue ?? 0) - (a.tradeValue ?? 0));
    return sorted; // "today"는 selectMovers 기본 정렬
  }, [current, direction, query, sort]);

  const dd = days?.[days.length - 1]?.basDd;
  const ml = useMlGrades(dd);
  const hasTradeValue = list.some((r) => r.tradeValue);

  const resetPaging = () => setLimit(PAGE);

  return (
    <main className="px-5 pt-6">
      <MoversHeader
        title="연속 상승·하락"
        subtitle={`${dd ? `${fmtBasDd(dd)} 장 마감 기준 · ` : ""}국장 개별주 · 정규장 종가 (KRX)`}
        onExport={() => setExportOpen(true)}
        exportDisabled={!days || days.length < MIN_STREAK}
        toggle={toggle}
      />
      {days && (
        <ExportSheet
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          maxAvailable={Math.min(MAX_STREAK, days.length)}
          defaultScope={Math.min(streakDays, days.length)}
          note="코스피·코스닥 모두 담겨요 (시장 열로 구분)"
          describe={(scope) =>
            scope === "all"
              ? `2~${Math.min(MAX_STREAK, days.length)}일 연속 결과 전부 · 엑셀은 데이터 한 장(조건 열로 구분), PDF는 일수별 보고서`
              : `${scope}일 연속 상승·하락 종목 · 엑셀은 데이터 한 장, PDF는 보고서`
          }
          onRun={async (format, scope) => {
            const mod = await import("@/lib/export/movers");
            const results = mod.resultsFor(days.map((d) => d.rows), scope);
            const base = days[days.length - 1].basDd;
            const filename = `연속상승하락_${scopeLabel(scope, Math.min(MAX_STREAK, days.length))}_${base}.${format === "excel" ? "xlsx" : "pdf"}`;
            if (format === "excel") await mod.exportExcel(results, { basDd: base }, filename);
            else await mod.exportPdf(results, { basDd: base }, filename);
          }}
        />
      )}

      {/* 연속 일수 */}
      <div className="mt-4 flex items-center gap-2">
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
          const mv = movers.find((x) => x.market === m);
          const active = market === m;
          return (
            <button
              key={m}
              onClick={() => {
                setMarket(m);
                resetPaging();
              }}
              className={`rounded-2xl p-3.5 text-left ${active ? "bg-fill ring-2 ring-accent" : "bg-surface"}`}
            >
              <div className="text-[13px] font-semibold text-secondary">{LABEL[m]}</div>
              <div className="tabular mt-1 flex items-baseline gap-2.5">
                <span className="text-[18px] font-bold text-up">▲{mv ? mv.up.length : "-"}</span>
                <span className="text-[18px] font-bold text-down">▼{mv ? mv.down.length : "-"}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* 상승/하락 + 정렬 */}
      <div className="mt-4 flex gap-1 rounded-xl bg-surface p-1">
        {(["up", "down"] as const).map((d) => (
          <button
            key={d}
            onClick={() => {
              setDirection(d);
              resetPaging();
            }}
            className={`h-10 flex-1 rounded-lg text-[14px] font-bold ${
              direction === d ? (d === "up" ? "bg-up-bg text-up" : "bg-down-bg text-down") : "text-tertiary"
            }`}
          >
            연속 {d === "up" ? "상승" : "하락"} {current ? (d === "up" ? current.up.length : current.down.length) : ""}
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
          {(Object.keys(SORT_LABEL) as SortKey[])
            .filter((k) => k !== "value" || hasTradeValue)
            .map((k) => (
              <option key={k} value={k}>
                {SORT_LABEL[k]}
              </option>
            ))}
        </select>
      </div>

      {/* 목록 */}
      {error && <p className="mt-10 text-center text-[14px] text-secondary">데이터를 불러오지 못했어요</p>}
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
            <p className="py-8 text-center text-[13px] text-tertiary">
              {query ? `'${query}' 종목이 없어요` : "해당 종목이 없어요"}
            </p>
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

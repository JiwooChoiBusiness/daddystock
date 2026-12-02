"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { KrxMarket } from "@/lib/krx/openapi";
import type { KrxSnapshot } from "@/lib/krx/snapshot";
import { BIG_BODY_OPTIONS, DEFAULT_BIG_BODY_PCT, selectReversals, type Candle, type PatternRow } from "@/lib/krx/patterns";
import ExportSheet from "./ExportSheet";
import MoversHeader, { fmtBasDd } from "./MoversHeader";
import { MlBadge, MlLegend, useMlGrades, type MlGrade } from "@/components/ml/MlBadge";

// 반등 패턴: 큰 하락 → 더 작은 하락 → 1일째 시가 위에서 끝난 상승 (최근 3거래일, 전일 대비 등락률 기준)

type SortKey = "today" | "recover" | "drop" | "value";

const LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };
const SUFFIX: Record<KrxMarket, string> = { KOSPI: ".KS", KOSDAQ: ".KQ" };
const SORT_LABEL: Record<SortKey, string> = { today: "전일 등락률", recover: "첫날 시가 대비", drop: "첫날 하락폭", value: "거래대금" };
const PAGE = 50;

const pct = (v: number, digits = 1) => `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;

/** 3봉 미니 차트 (고가·저가 꼬리 포함). 색은 패턴 판정과 같게 전일 대비 상승=빨강 / 하락=파랑 */
function MiniCandles({ candles }: { candles: Candle[] }) {
  const hi = Math.max(...candles.map((c) => c.high));
  const lo = Math.min(...candles.map((c) => c.low));
  const H = 36;
  const y = (v: number) => (hi === lo ? H / 2 : 2 + ((hi - v) / (hi - lo)) * (H - 4));
  return (
    <svg width="38" height={H} viewBox={`0 0 38 ${H}`} aria-hidden className="shrink-0">
      {candles.map((c, i) => {
        const x = 6 + i * 13;
        const up = c.changePct > 0;
        const color = up ? "var(--up)" : "var(--down)";
        const top = y(Math.max(c.open, c.close));
        const bottom = y(Math.min(c.open, c.close));
        return (
          <g key={c.basDd}>
            <line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth="1" />
            <rect x={x - 4} y={top} width="8" height={Math.max(1, bottom - top)} fill={color} rx="1" />
          </g>
        );
      })}
    </svg>
  );
}

function Row({ r, ml }: { r: PatternRow; ml?: MlGrade }) {
  const [c1, c2, c3] = r.candles;
  return (
    <li>
      <Link href={`/stock/${r.code}${SUFFIX[r.market]}`} className="flex items-center justify-between gap-3 py-3">
        <span className="flex min-w-0 items-center gap-3">
          <MiniCandles candles={r.candles} />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[15px] font-semibold">{r.name}</span>
              <MlBadge g={ml} />
            </span>
            <span className="tabular mt-0.5 block text-[12px] text-tertiary">
              <span className="text-down">{pct(c1.changePct)}</span> · <span className="text-down">{pct(c2.changePct)}</span> ·{" "}
              <span className="text-up">{pct(c3.changePct)}</span>
              <span className="ml-1">(첫날 시가 {pct(r.recoverPct)})</span>
            </span>
          </span>
        </span>
        <span className="tabular shrink-0 text-right">
          <span className="block text-[15px] font-bold">{r.close.toLocaleString("ko-KR")}</span>
          <span className={`block text-[12px] font-medium ${r.changePct > 0 ? "text-up" : r.changePct < 0 ? "text-down" : "text-tertiary"}`}>
            {pct(r.changePct, 2)}
          </span>
        </span>
      </Link>
    </li>
  );
}

export default function PatternView({ basDd, toggle }: { basDd?: string; toggle: ReactNode }) {
  const [days, setDays] = useState<KrxSnapshot[] | null>(null);
  const [error, setError] = useState(false);
  const [bigBody, setBigBody] = useState<number>(DEFAULT_BIG_BODY_PCT);
  const [market, setMarket] = useState<KrxMarket>("KOSPI");
  const [sort, setSort] = useState<SortKey>("today");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [exportOpen, setExportOpen] = useState(false);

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

  const patterns = useMemo(() => (days ? selectReversals(days, bigBody) : []), [days, bigBody]);
  const current = patterns.find((m) => m.market === market);
  const hasOhlc = !!days && days.slice(-3).every((d) => d.rows.some((r) => r.open != null));

  const list = useMemo(() => {
    const base = current?.rows ?? [];
    const q = query.trim().replace(/\s+/g, "").toUpperCase();
    const filtered = q ? base.filter((r) => r.name.replace(/\s+/g, "").toUpperCase().includes(q)) : base;
    const sorted = [...filtered];
    if (sort === "recover") sorted.sort((a, b) => b.recoverPct - a.recoverPct);
    else if (sort === "drop") sorted.sort((a, b) => a.candles[0].changePct - b.candles[0].changePct);
    else if (sort === "value") sorted.sort((a, b) => (b.tradeValue ?? 0) - (a.tradeValue ?? 0));
    return sorted; // "today"는 selectReversals 기본 정렬
  }, [current, query, sort]);

  const dd = days?.[days.length - 1]?.basDd;
  const ml = useMlGrades(dd);
  const resetPaging = () => setLimit(PAGE);

  return (
    <main className="px-5 pt-6">
      <MoversHeader
        title="반등 패턴"
        subtitle={`${dd ? `${fmtBasDd(dd)} 장 마감 기준 · ` : ""}국장 개별주 · 최근 3거래일 일봉 (KRX)`}
        onExport={() => setExportOpen(true)}
        exportDisabled={!hasOhlc}
        toggle={toggle}
      />
      {days && hasOhlc && (
        <ExportSheet
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          maxAvailable={0}
          defaultScope={0}
          showScope={false}
          note={`코스피·코스닥 모두 담겨요 · 첫날 -${bigBody}% 이상 하락 기준 (화면 설정과 같음)`}
          describe={() => "엑셀은 3일 봉 데이터가 담긴 데이터 한 장, PDF는 보고서"}
          onRun={async (format) => {
            const mod = await import("@/lib/export/patterns");
            const base = days[days.length - 1].basDd;
            const filename = `반등패턴_첫날하락${bigBody}%_${base}.${format === "excel" ? "xlsx" : "pdf"}`;
            if (format === "excel") await mod.exportPatternsExcel(patterns, { basDd: base, bigBody }, filename);
            else await mod.exportPatternsPdf(patterns, { basDd: base, bigBody }, filename);
          }}
        />
      )}

      {/* 조건 설명 */}
      <div className="mt-3 rounded-2xl bg-surface p-3.5 text-[13px] leading-relaxed text-secondary">
        <span className="font-semibold text-down">① 큰 하락</span> → <span className="font-semibold text-down">② 더 작은 하락</span> →{" "}
        <span className="font-semibold text-up">③ 상승</span>이 ①의 시가보다 위에서 마감
        <span className="mt-1 block text-[12px] text-tertiary">상승·하락은 전일 대비 등락률 기준이에요 (갭 하락 후 장중 반등한 날도 하락일)</span>
      </div>

      {/* 큰 음봉 기준 */}
      <div className="mt-3 flex items-center gap-2">
        <span className="shrink-0 text-[13px] text-secondary">첫날 하락</span>
        <div className="flex flex-1 gap-1 rounded-xl bg-surface p-1">
          {BIG_BODY_OPTIONS.map((n) => (
            <button
              key={n}
              onClick={() => {
                setBigBody(n);
                resetPaging();
              }}
              className={`h-9 flex-1 rounded-lg text-[14px] font-semibold ${bigBody === n ? "bg-fill text-primary" : "text-tertiary"}`}
            >
              -{n}% 이상
            </button>
          ))}
        </div>
      </div>

      {/* 시장 카드 (탭 겸용) */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        {(["KOSPI", "KOSDAQ"] as const).map((m) => {
          const mv = patterns.find((x) => x.market === m);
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
              <div className="tabular mt-1 text-[18px] font-bold">{mv ? `${mv.rows.length}종목` : "-"}</div>
            </button>
          );
        })}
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

      {error && <p className="mt-10 text-center text-[14px] text-secondary">데이터를 불러오지 못했어요</p>}
      {!days && !error && (
        <div className="mt-4 flex flex-col gap-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-surface" />
          ))}
        </div>
      )}
      {days && !hasOhlc && (
        <p className="mt-10 text-center text-[14px] text-secondary">봉 데이터(시가)가 아직 3일치 쌓이지 않았어요</p>
      )}
      <MlLegend show={Object.keys(ml).length > 0} />
      {days && hasOhlc && current && (
        <section className="mt-2 pb-6">
          {list.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-tertiary">{query ? `'${query}' 종목이 없어요` : "오늘은 해당 종목이 없어요"}</p>
          ) : (
            <>
              <ul className="divide-y divide-subtle">
                {list.slice(0, limit).map((r) => (
                  <Row key={r.code} r={r} ml={ml[r.code]} />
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

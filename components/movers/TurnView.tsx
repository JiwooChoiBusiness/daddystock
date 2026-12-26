"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useScrollRestore, useSessionState } from "@/lib/hooks/useSessionState";
import type { KrxMarket } from "@/lib/krx/openapi";
import { alignedLeg, dayRange, TURN_HOT_PCT, turnedWithin, type TurnLeg, type TurnRow } from "@/lib/krx/turns";
import ExportSheet from "./ExportSheet";
import MoversHeader, { fmtBasDd } from "./MoversHeader";

// 지표 전환: OBV와 MACD의 마지막 화살표가 둘 다 ▲인 종목 (두 신호의 날짜는 달라도 됨)

const LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };
const SUFFIX: Record<KrxMarket, string> = { KOSPI: ".KS", KOSDAQ: ".KQ" };
// 맞춰진 지 며칠째 (오늘 = 1일째, 거래일 기준). 앞의 셋은 서로 겹치지 않고, 6일째부터는 전체에서. to 0 = 끝없음
const PERIODS = [
  { from: 1, to: 1, label: "오늘 맞춰짐" },
  { from: 2, to: 3, label: "2~3일째" },
  { from: 4, to: 5, label: "4~5일째" },
  { from: 1, to: 0, label: "전체" },
];
const PAGE = 50;

const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(1)}%`;
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-tertiary");
const md = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6))}`;

function Arrow({ up }: { up: boolean }) {
  return (
    <span style={{ color: up ? "var(--signal-gc)" : "var(--signal-dc)" }} aria-label={up ? "상승 전환" : "하락 전환"}>
      {up ? "▲" : "▼"}
    </span>
  );
}

function Price({ r, children }: { r: TurnRow; children: ReactNode }) {
  return (
    <span className="tabular shrink-0 text-right">
      <span className="block text-[15px] font-bold">
        {r.close.toLocaleString("ko-KR")} <span className={`text-[12px] font-medium ${tone(r.changePct)}`}>{pct(r.changePct)}</span>
      </span>
      <span className="block text-[12px] text-tertiary">{children}</span>
    </span>
  );
}

const Since = ({ v }: { v: number }) => (
  <>
    맞춰진 뒤 <span className={tone(v)}>{pct(v)}</span>
  </>
);

function Row({ r, leg }: { r: TurnRow; leg: TurnLeg }) {
  return (
    <li>
      <Link href={`/stock/${r.code}${SUFFIX[r.market]}`} className="flex items-center justify-between gap-3 py-3">
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-semibold">{r.name}</span>
            {leg.pct >= TURN_HOT_PCT && <span className="tabular shrink-0 rounded-md bg-up-bg px-1.5 py-0.5 text-[11px] text-up">당일 {pct(leg.pct)}</span>}
          </span>
          <span className="tabular mt-0.5 block truncate text-[12px] text-tertiary">
            OBV {md(r.obv!.dd)} <Arrow up /> · MACD {md(r.macd!.dd)} <Arrow up />
          </span>
        </span>
        <Price r={r}>{leg.ago === 0 ? "오늘 맞춰짐" : <Since v={leg.since} />}</Price>
      </Link>
    </li>
  );
}

/** 전체에서 며칠째를 직접 적는 칸. 적는 대로 바로 걸러지고, 칸을 벗어나면 1~max 안으로 정리 */
function DayRange({ lo, hi, max, onChange }: { lo: number | null; hi: number | null; max: number; onChange: (lo: number | null, hi: number | null) => void }) {
  const [draft, setDraft] = useState<{ at: "lo" | "hi"; text: string } | null>(null);
  const box = (at: "lo" | "hi", label: string) => (
    <input
      type="text"
      inputMode="numeric"
      enterKeyHint="done"
      aria-label={label}
      value={draft?.at === at ? draft.text : String((at === "lo" ? lo : hi) ?? (at === "lo" ? 1 : max))}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const text = e.target.value.replace(/\D/g, "").slice(0, 3);
        setDraft({ at, text });
        const v = text ? Number(text) : null;
        onChange(at === "lo" ? v : lo, at === "hi" ? v : hi);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      onBlur={() => {
        setDraft(null);
        const r = dayRange(lo, hi, max);
        onChange(r.lo, r.hi);
      }}
      className="tabular h-11 w-16 rounded-xl bg-surface text-center text-[15px] font-semibold outline-none focus:ring-2 focus:ring-accent"
    />
  );
  return (
    <div className="mt-3 flex items-center gap-2 text-[13px] text-secondary">
      <span className="mr-auto">맞춰진 지</span>
      {box("lo", "며칠째부터")} ~ {box("hi", "며칠째까지")} 일째
    </div>
  );
}

/** 어제까지 목록에 있다가 오늘 꺾인 종목 (접어 둠) */
function LeftToday({ rows }: { rows: TurnRow[] }) {
  const [open, setOpen] = useState(false);
  if (!rows.length) return null;
  return (
    <div className="mt-4 rounded-2xl bg-surface px-3.5">
      <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-12 w-full items-center justify-between text-[14px] font-semibold">
        오늘 빠진 종목 {rows.length}
        <span className="text-[12px] font-normal text-tertiary">{open ? "접기" : "펼치기"}</span>
      </button>
      {open && (
        <ul className="divide-y divide-subtle pb-1.5">
          {rows.map((r) => (
            <li key={r.code}>
              <Link href={`/stock/${r.code}${SUFFIX[r.market]}`} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block truncate text-[14px] font-semibold">{r.name}</span>
                  <span className="mt-0.5 block text-[12px] text-tertiary">
                    {r.left!.by.join("·")} <Arrow up={false} /> 꺾임
                  </span>
                </span>
                <Price r={r}>
                  <Since v={r.left!.since} />
                </Price>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function TurnView({ basDd, toggle }: { basDd?: string; toggle: ReactNode }) {
  const [data, setData] = useState<{ basDd: string; rows: TurnRow[] } | null>(null);
  const [error, setError] = useState(false);
  // 고른 값은 이 탭에 기억 — 종목을 보고 뒤로 와도 그대로
  const [within, setWithin] = useSessionState<number>("turn.within", 1);
  // 전체에서 직접 적은 며칠째 (null = 처음부터 / 끝까지)
  const [lo, setLo] = useSessionState<number | null>("turn.lo", null);
  const [hi, setHi] = useSessionState<number | null>("turn.hi", null);
  const [exportOpen, setExportOpen] = useState(false);
  const [market, setMarket] = useSessionState<KrxMarket>("turn.market", "KOSPI");
  const [limit, setLimit] = useSessionState("turn.limit", PAGE);
  useScrollRestore("turn", !!data);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/movers/turns${basDd ? `?d=${basDd}` : ""}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((body: { basDd: string; rows: TurnRow[] }) => !cancelled && setData(body))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [basDd]);

  const period = PERIODS.find((p) => p.to === within) ?? PERIODS[0];
  const all = period.to === 0;
  const from = all ? (lo ?? 1) : period.from;
  const to = all ? (hi ?? 0) : period.to;
  const maxDay = useMemo(() => Math.max(1, ...(data?.rows ?? []).map((r) => (alignedLeg(r)?.ago ?? 0) + 1)), [data]);
  const periodName = all && (lo || hi) ? `${from}~${to || maxDay}일째` : period.label;
  const { on, left } = useMemo(() => {
    const byValue = [...(data?.rows ?? [])].sort((a, b) => b.tradeValue - a.tradeValue);
    return {
      on: byValue.flatMap((r) => {
        const leg = alignedLeg(r);
        return turnedWithin(leg, to, from) ? [{ r, leg }] : [];
      }),
      left: byValue.filter((r) => r.left),
    };
  }, [data, to, from]);
  const list = on.filter((x) => x.r.market === market);

  return (
    <main className="px-5 pt-6">
      <MoversHeader
        title="지표 전환"
        subtitle={`${data ? `${fmtBasDd(data.basDd)} 장 마감 기준 · ` : ""}국장 개별주 · 거래대금 10억 이상`}
        onExport={() => setExportOpen(true)}
        exportDisabled={!on.length}
        toggle={toggle}
      />
      {data && (
        <ExportSheet
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          maxAvailable={0}
          defaultScope={0}
          showScope={false}
          note={`코스피·코스닥 모두 담겨요 · ${periodName} ${on.length}종목 (화면에서 고른 기간과 같음)`}
          describe={() => "엑셀은 데이터 한 장, PDF는 보고서"}
          onRun={async (format) => {
            const mod = await import("@/lib/export/turns");
            const filename = `지표전환_${periodName.replace(/ /g, "").replace("~", "-")}_${data.basDd}.${format === "excel" ? "xlsx" : "pdf"}`;
            await (format === "excel" ? mod.exportTurnsExcel : mod.exportTurnsPdf)(on, { basDd: data.basDd, period: periodName }, filename);
          }}
        />
      )}

      <div className="mt-3 rounded-2xl bg-surface p-3.5 text-[13px] leading-relaxed text-secondary">
        OBV와 MACD의 마지막 화살표가 <span className="font-semibold text-primary">둘 다 <Arrow up /></span>인 종목
        <span className="mt-1 block text-[12px] text-tertiary">
          사라는 신호는 아니에요. 지난 3년, 맞춰진 날 5% 넘게 오른 종목은 10거래일 뒤 시장 평균보다 1.4% 낮았어요
        </span>
      </div>

      <div className="mt-3 flex gap-1 rounded-xl bg-surface p-1">
        {PERIODS.map(({ to: n, label }) => (
          <button
            key={n}
            onClick={() => {
              setWithin(n);
              // 전체를 누르면 늘 1~최대일부터
              setLo(null);
              setHi(null);
              setLimit(PAGE);
            }}
            aria-pressed={within === n}
            className={`h-9 flex-1 rounded-lg text-[13px] font-semibold ${within === n ? "bg-fill text-primary" : "text-tertiary"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {all && data && (
        <DayRange
          lo={lo}
          hi={hi}
          max={maxDay}
          onChange={(a, b) => {
            setLo(a);
            setHi(b);
            setLimit(PAGE);
          }}
        />
      )}

      <div className="mt-3 grid grid-cols-2 gap-2">
        {(["KOSPI", "KOSDAQ"] as const).map((m) => (
          <button
            key={m}
            onClick={() => {
              setMarket(m);
              setLimit(PAGE);
            }}
            aria-pressed={market === m}
            className={`rounded-2xl p-3.5 text-left ${market === m ? "bg-fill ring-2 ring-accent" : "bg-surface"}`}
          >
            <div className="text-[13px] font-semibold text-secondary">{LABEL[m]}</div>
            <div className="tabular mt-1 text-[18px] font-bold">{data ? `${on.filter((x) => x.r.market === m).length}종목` : "-"}</div>
          </button>
        ))}
      </div>

      {error && <p className="mt-10 text-center text-[14px] text-secondary">데이터를 불러오지 못했어요</p>}
      {!data && !error && (
        <div className="mt-4 flex flex-col gap-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 animate-pulse rounded-xl bg-surface" />
          ))}
        </div>
      )}
      {data && (
        <section className="mt-2 pb-6">
          {list.length === 0 ? (
            <p className="py-8 text-center text-[13px] text-tertiary">{within === 1 ? "오늘 맞춰진 종목이 없어요" : "해당 종목이 없어요"}</p>
          ) : (
            <>
              <ul className="divide-y divide-subtle">
                {list.slice(0, limit).map(({ r, leg }) => (
                  <Row key={r.code} r={r} leg={leg} />
                ))}
              </ul>
              {list.length > limit && (
                <button onClick={() => setLimit((l) => l + PAGE)} className="mt-3 h-11 w-full rounded-xl bg-surface text-[13px] font-semibold text-secondary">
                  더보기 ({list.length - limit}종목)
                </button>
              )}
            </>
          )}
          <LeftToday key={market} rows={left.filter((r) => r.market === market)} />
        </section>
      )}
    </main>
  );
}

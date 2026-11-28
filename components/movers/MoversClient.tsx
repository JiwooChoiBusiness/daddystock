"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import type { KrxMarket } from "@/lib/krx/openapi";
import type { KrxSnapshot } from "@/lib/krx/snapshot";
import { selectMovers, type StreakRow } from "@/lib/krx/movers";

interface Props {
  basDd?: string;
  streakDays: number;
  markets: { KOSPI: boolean; KOSDAQ: boolean };
}

const LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };
const SUFFIX: Record<KrxMarket, string> = { KOSPI: ".KS", KOSDAQ: ".KQ" };

const signed = (v: number, digits = 2) => `${v > 0 ? "+" : ""}${v.toFixed(digits)}%`;

function Row({ r, streakDays }: { r: StreakRow; streakDays: number }) {
  const cls = r.change > 0 ? "text-up" : r.change < 0 ? "text-down" : "text-secondary";
  return (
    <li>
      <Link href={`/stock/${r.code}${SUFFIX[r.market]}`} className="flex items-center justify-between gap-3 py-3">
        <span className="min-w-0">
          <span className="block truncate text-[15px] font-medium">{r.name}</span>
          <span className={`tabular block text-[12px] ${r.streakPct > 0 ? "text-up" : "text-down"}`}>
            {streakDays}일 누적 {signed(r.streakPct, 1)}
          </span>
        </span>
        <span className="tabular shrink-0 text-right">
          <span className="block text-[15px] font-semibold">{r.close.toLocaleString("ko-KR")}</span>
          <span className={`block text-[12px] font-medium ${cls}`}>
            {r.change > 0 ? "+" : r.change < 0 ? "-" : ""}
            {Math.abs(r.change).toLocaleString("ko-KR")} ({signed(r.changePct)})
          </span>
        </span>
      </Link>
    </li>
  );
}

export default function MoversClient({ basDd, streakDays, markets }: Props) {
  const [days, setDays] = useState<KrxSnapshot[] | null>(null);
  const [error, setError] = useState(false);
  const enabledMarkets = (["KOSPI", "KOSDAQ"] as const).filter((m) => markets[m]);
  const [tab, setTab] = useState<KrxMarket>(enabledMarkets[0] ?? "KOSPI");

  useEffect(() => {
    let cancelled = false;
    const qs = new URLSearchParams({ n: String(streakDays), ...(basDd ? { d: basDd } : {}) });
    fetch(`/api/movers?${qs}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((body: { days: KrxSnapshot[] }) => !cancelled && setDays(body.days))
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [basDd, streakDays]);

  const movers = useMemo(
    () => (days ? selectMovers(days.map((d) => d.rows), { enabled: true, streakDays, markets }) : []),
    [days, streakDays, markets]
  );
  const current = movers.find((m) => m.market === tab);
  const dd = days?.[days.length - 1]?.basDd;
  const notEnough = days != null && days.length < streakDays;

  return (
    <main className="px-5 pt-6">
      <h1 className="text-2xl font-bold">{streakDays}일 연속 상승·하락</h1>
      <p className="mt-1 text-[13px] text-secondary">
        {dd ? `${dd.slice(2, 4)}년 ${Number(dd.slice(4, 6))}월 ${Number(dd.slice(6))}일까지 · ` : ""}
        정규장 종가 기준 · 개별주 (KRX)
      </p>

      {enabledMarkets.length > 1 && (
        <div className="mt-4 flex gap-1 rounded-xl bg-surface p-1">
          {enabledMarkets.map((m) => {
            const mv = movers.find((x) => x.market === m);
            return (
              <button
                key={m}
                onClick={() => setTab(m)}
                className={`h-9 flex-1 rounded-lg text-[14px] font-semibold ${tab === m ? "bg-fill text-primary" : "text-tertiary"}`}
              >
                {LABEL[m]} {mv ? mv.up.length + mv.down.length : ""}
              </button>
            );
          })}
        </div>
      )}

      {error && <p className="mt-10 text-center text-[14px] text-secondary">데이터를 불러오지 못했어요</p>}
      {notEnough && (
        <p className="mt-10 text-center text-[14px] text-secondary">
          아직 {streakDays}일치 데이터가 쌓이지 않았어요
        </p>
      )}
      {!days && !error && (
        <div className="mt-4 flex flex-col gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 animate-pulse rounded-xl bg-surface" />
          ))}
        </div>
      )}

      {current && (
        <>
          <section className="mt-5">
            <h2 className="text-[14px] font-bold text-up">연속 상승 {current.up.length}</h2>
            {current.up.length === 0 ? (
              <p className="py-3 text-[13px] text-tertiary">없어요</p>
            ) : (
              <ul className="divide-y divide-subtle">
                {current.up.map((r) => <Row key={r.code} r={r} streakDays={streakDays} />)}
              </ul>
            )}
          </section>
          <section className="mt-6 pb-6">
            <h2 className="text-[14px] font-bold text-down">연속 하락 {current.down.length}</h2>
            {current.down.length === 0 ? (
              <p className="py-3 text-[13px] text-tertiary">없어요</p>
            ) : (
              <ul className="divide-y divide-subtle">
                {current.down.map((r) => <Row key={r.code} r={r} streakDays={streakDays} />)}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}

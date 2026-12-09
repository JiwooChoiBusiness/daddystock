"use client";
// 홈 '오늘 장' 카드: 코스피·코스닥 지수, 오른·내린 종목 수, 외국인·기관 순매수 상위 3 (마지막 거래일 마감 기준)
import Link from "next/link";
import { useEffect, useState } from "react";
import type { TodayMarket } from "@/lib/market/today";

const md = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6))}`;
const pct = (v: number) => `${v > 0 ? "▲" : v < 0 ? "▼" : ""}${Math.abs(v).toFixed(2)}%`;
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");
const sym = (x: { code: string; market: "KOSPI" | "KOSDAQ" }) => `/stock/${x.code}.${x.market === "KOSPI" ? "KS" : "KQ"}`;

export default function TodayMarketCard() {
  const [t, setT] = useState<TodayMarket | null | "none">(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/market/today")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((b: TodayMarket) => !cancelled && setT(b))
      .catch(() => !cancelled && setT("none"));
    return () => {
      cancelled = true;
    };
  }, []);
  if (t === "none") return null;
  if (!t) return <div className="mt-3 h-[132px] animate-pulse rounded-2xl bg-surface" />;
  const total = t.counts.up + t.counts.down + t.counts.flat;
  const investors: [string, TodayMarket["foreignTop"]][] = [
    ["외국인 매수", t.foreignTop],
    ["기관 매수", t.instTop],
  ];
  return (
    <section className="mt-3 rounded-2xl bg-surface p-4">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[15px] font-semibold">오늘 장</h2>
        <span className="text-[12px] text-tertiary">{md(t.basDd)} 마감 기준</span>
      </div>
      {t.indices.length > 0 && (
        <div className="tabular mt-2 grid grid-cols-2 gap-2">
          {t.indices.map((i) => (
            <div key={i.name} className="rounded-xl bg-base px-3 py-2">
              <div className="text-[12px] text-secondary">{i.name}</div>
              <div className="text-[16px] font-semibold">{i.close.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}</div>
              <div className={`text-[12.5px] font-medium ${tone(i.changePct)}`}>{pct(i.changePct)}</div>
            </div>
          ))}
        </div>
      )}
      {total > 0 && (
        <div className="tabular mt-2.5 text-[13px] text-secondary">
          오른 종목 <span className="font-semibold text-up">{t.counts.up.toLocaleString("ko-KR")}</span> · 내린 종목{" "}
          <span className="font-semibold text-down">{t.counts.down.toLocaleString("ko-KR")}</span>
          <span className="text-tertiary"> (코스피·코스닥 개별주 {total.toLocaleString("ko-KR")}개)</span>
        </div>
      )}
      {investors.map(([who, list]) =>
        list.length ? (
          <div key={who} className="mt-1.5 flex gap-2 text-[13px] leading-relaxed">
            <span className="w-[4.5rem] shrink-0 text-secondary">{who}</span>
            <span className="min-w-0 flex-1">
              {list.map((x, k) => (
                <span key={x.code} className="inline-block whitespace-nowrap">
                  {k > 0 && <span className="text-tertiary">·&nbsp;</span>}
                  <Link href={sym(x)} className="font-medium">
                    {x.name}
                  </Link>
                  <span className="tabular text-up"> +{x.eok.toLocaleString("ko-KR")}억</span>&nbsp;
                </span>
              ))}
            </span>
          </div>
        ) : null
      )}
      {!t.flowsFinal && (t.foreignTop.length > 0 || t.instTop.length > 0) && (
        <p className="mt-1.5 text-[11px] text-tertiary">수급은 저녁 8시 넥스트레이드 마감 뒤 확정돼요 (밤 10시쯤 다시 받아요)</p>
      )}
    </section>
  );
}

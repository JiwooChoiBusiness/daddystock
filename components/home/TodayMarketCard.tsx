"use client";
// 홈 '마감 시황' 카드 (마지막 거래일 마감 기준): 지수 · 오른/내린 종목 수와 상한가·신고가 · 투자자별 순매수 · 업종 · 많이 산 종목
import Link from "next/link";
import { useEffect, useState } from "react";
import type { TodayMarket } from "@/lib/market/today";

const md = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6))}`;
const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}%`;
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");
const sym = (x: { code: string; market: "KOSPI" | "KOSDAQ" }) => `/stock/${x.code}.${x.market === "KOSPI" ? "KS" : "KQ"}`;
const n = (v: number) => v.toLocaleString("ko-KR");
/** 억원 → "+2.9조" / "−860억" */
function money(eok: number): string {
  const sign = eok > 0 ? "+" : eok < 0 ? "−" : "";
  const a = Math.abs(eok);
  return a >= 10000 ? `${sign}${(a / 10000).toFixed(1)}조` : `${sign}${n(a)}억`;
}

/** 업종 타일 색: 등락 크기 구간별로 빨강(상승)·파랑(하락) 진하기. 진한 칸은 흰 글씨 */
function tileStyle(chg: number): { bg: string; fg: string } {
  const a = Math.abs(chg);
  if (a < 0.3) return { bg: "var(--bg-fill)", fg: "inherit" };
  const color = chg > 0 ? "var(--up)" : "var(--down)";
  const mix = a < 1 ? 22 : a < 2 ? 42 : a < 3 ? 70 : 92;
  return { bg: `color-mix(in srgb, ${color} ${mix}%, transparent)`, fg: mix >= 70 ? "#fff" : "inherit" };
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-3 border-t border-subtle pt-3">
      <h3 className="text-[12px] font-medium text-tertiary">{title}</h3>
      {children}
    </div>
  );
}

/** hideTitle: 화면 제목(마감 시황)이 카드 밖에 따로 있을 때 — 카드에선 날짜만 */
export default function TodayMarketCard({ hideTitle = false }: { hideTitle?: boolean }) {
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
  if (!t) return <div className="h-[300px] animate-pulse rounded-2xl bg-surface" />;

  const total = t.counts.up + t.counts.down + t.counts.flat;
  const ex = t.extremes;
  const exAll: [string, number | undefined, string][] = ex
    ? [
        ["상한가", ex.upper, "text-up"],
        ["하한가", ex.lower, "text-down"],
        ["52주 신고가", ex.high52, "text-up"],
        ["신저가", ex.low52, "text-down"],
      ]
    : [];
  const exItems = exAll.filter((x): x is [string, number, string] => typeof x[1] === "number");
  const buyers: [string, TodayMarket["foreignTop"]][] = [
    ["외국인", t.foreignTop],
    ["기관", t.instTop],
  ];
  const hasBuyers = buyers.some(([, l]) => l.length > 0);

  return (
    <section className="rounded-2xl bg-surface p-4">
      {hideTitle ? (
        <div className="text-right text-[12px] text-tertiary">{md(t.basDd)} 마감</div>
      ) : (
        <div className="flex items-baseline justify-between">
          <h2 className="text-[17px] font-bold">마감 시황</h2>
          <span className="text-[12px] text-tertiary">{md(t.basDd)}</span>
        </div>
      )}

      {/* 지수 */}
      {t.indices.length > 0 && (
        <div className={`tabular grid grid-cols-2 gap-2 ${hideTitle ? "mt-1.5" : "mt-3"}`}>
          {t.indices.map((i) => (
            <div key={i.name} className="rounded-xl bg-base px-3 py-2.5">
              <div className="text-[12px] text-secondary">{i.name}</div>
              <div className="mt-0.5 flex items-baseline justify-between gap-1">
                <span className="text-[17px] font-bold">{i.close.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}</span>
                <span className={`text-[13px] font-semibold ${tone(i.changePct)}`}>{pct(i.changePct)}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* 오른·내린 종목 */}
      {total > 0 && (
        <div className="mt-3">
          <div className="tabular flex justify-between text-[13px]">
            <span>
              <span className="text-secondary">오른 종목 </span>
              <span className="font-semibold text-up">{n(t.counts.up)}</span>
            </span>
            <span>
              <span className="font-semibold text-down">{n(t.counts.down)}</span>
              <span className="text-secondary"> 내린 종목</span>
            </span>
          </div>
          <div className="mt-1.5 flex h-1.5 overflow-hidden rounded-full bg-fill">
            <div className="bg-up" style={{ width: `${(t.counts.up / total) * 100}%` }} />
            <div className="flex-1" />
            <div className="bg-down" style={{ width: `${(t.counts.down / total) * 100}%` }} />
          </div>
          {exItems.length > 0 && (
            <div className="tabular mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[12px] text-secondary">
              {exItems.map(([label, v, cls]) => (
                <span key={label}>
                  {label} <span className={`font-semibold ${v > 0 ? cls : "text-tertiary"}`}>{n(v)}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 투자자별 순매수 */}
      {t.marketFlows.length > 0 && (
        <Section title="누가 샀나 (순매수)">
          <table className="tabular mt-1.5 w-full text-[13px]">
            <thead>
              <tr className="text-[11px] text-tertiary">
                <th className="w-14 text-left font-normal" />
                <th className="text-right font-normal">외국인</th>
                <th className="text-right font-normal">기관</th>
                <th className="text-right font-normal">개인</th>
              </tr>
            </thead>
            <tbody>
              {t.marketFlows.map((f) => (
                <tr key={f.market}>
                  <td className="py-1 text-secondary">{f.market === "KOSPI" ? "코스피" : "코스닥"}</td>
                  {[f.foreign, f.institution, f.individual].map((v, k) => (
                    <td key={k} className={`py-1 text-right font-semibold ${tone(v)}`}>
                      {money(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {/* 업종 */}
      {t.sectors && (
        <Section title="업종 · 시가총액 큰 순">
          {/* 업종 지도: 오를수록 진한 빨강, 내릴수록 진한 파랑. 가장 큰 업종은 두 칸 */}
          <div className="mt-2 grid grid-cols-3 gap-1">
            {t.sectors.map.map((s, i) => {
              const st = tileStyle(s.changePct);
              return (
                <div
                  key={s.name}
                  className={`min-w-0 rounded-lg px-2 py-1.5 ${i === 0 ? "col-span-2" : ""}`}
                  style={{ background: st.bg, color: st.fg }}
                >
                  <div className="truncate text-[12px] font-medium">{s.name}</div>
                  <div className="tabular text-[14px] font-bold">{pct(s.changePct)}</div>
                </div>
              );
            })}
          </div>
          {(t.sectors.foreignTop || t.sectors.instTop || t.sectors.tvTop) && (
            <div className="mt-2.5 space-y-1 text-[13px]">
              {(t.sectors.foreignTop || t.sectors.instTop) && (
                <div className="flex gap-2">
                  <span className="w-[4.5rem] shrink-0 text-secondary">돈이 몰린 곳</span>
                  <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-0.5">
                    {(
                      [
                        ["외국인", t.sectors.foreignTop],
                        ["기관", t.sectors.instTop],
                      ] as const
                    ).map(([who, x]) =>
                      x ? (
                        <span key={who} className="whitespace-nowrap">
                          <span className="text-tertiary">{who}</span> {x.name}{" "}
                          <span className="tabular font-semibold text-up">{money(x.eok)}</span>
                        </span>
                      ) : null
                    )}
                  </span>
                </div>
              )}
              {t.sectors.tvTop && (
                <div className="flex gap-2">
                  <span className="w-[4.5rem] shrink-0 text-secondary">거래 쏠림</span>
                  <span className="min-w-0 flex-1">
                    거래대금의 <span className="tabular font-semibold">{t.sectors.tvTop.share}%</span>가 {t.sectors.tvTop.name}
                  </span>
                </div>
              )}
            </div>
          )}
        </Section>
      )}

      {/* 많이 산 종목 */}
      {hasBuyers && (
        <Section title="많이 산 종목">
          {buyers.map(([who, list]) =>
            list.length ? (
              <div key={who} className="mt-1.5 flex gap-2 text-[13px]">
                <span className="w-14 shrink-0 text-secondary">{who}</span>
                <span className="flex min-w-0 flex-1 flex-wrap gap-x-3 gap-y-0.5">
                  {list.map((x) => (
                    <span key={x.code} className="whitespace-nowrap">
                      <Link href={sym(x)} className="font-medium">
                        {x.name}
                      </Link>
                      <span className="tabular text-up"> {money(x.eok)}</span>
                    </span>
                  ))}
                </span>
              </div>
            ) : null
          )}
        </Section>
      )}
    </section>
  );
}

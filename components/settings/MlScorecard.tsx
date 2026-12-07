"use client";
// 설정 > ML 성적표 (관리자만): 11/21부터 예측한 날마다 상위·하위 10%의 실제 5일 성과 — ML1(운영)·ML2(그림자)·둘 평균
import { useEffect, useState } from "react";

type M = { days: number; top: number; bottom: number; spread: number; topHit: number; topWinDays: number };
type Card = { from: string; pending: string[]; summary: Partial<Record<"ml1" | "ml2" | "ens", M>>; days: { basDd: string }[] };

const NAMES = { ml1: "ML1 (지금 화면)", ml2: "ML2 (어텐션)", ens: "둘 평균" } as const;
const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v * 100).toFixed(2)}%`;
const md = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6))}`;

export default function MlScorecard() {
  const [card, setCard] = useState<Card | null | "hidden">(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ml/scorecard", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((b: Card) => !cancelled && setCard(b))
      .catch(() => !cancelled && setCard("hidden"));
    return () => {
      cancelled = true;
    };
  }, []);
  if (card === "hidden") return null;
  return (
    <section className="mt-6">
      <h2 className="text-[13px] font-medium text-secondary">ML 성적표 (관리자만 보여요)</h2>
      <div className="mt-2 rounded-2xl bg-surface p-4 text-[12.5px] text-secondary">
        {!card ? (
          <span className="text-tertiary">불러오는 중…</span>
        ) : !card.days.length ? (
          <span className="text-tertiary">아직 5일이 지난 예측이 없어요 (대기 {card.pending.length}일)</span>
        ) : (
          <>
            <p className="text-tertiary">
              {md(card.days[0].basDd)}~{md(card.days[card.days.length - 1].basDd)}에 예측한 {card.days.length}일 · 다음 날 시가에 사서 5일째 종가에 판 실제 결과 (그날 대상 평균 대비)
            </p>
            <table className="tabular mt-2 w-full text-right">
              <thead className="text-[11px] text-tertiary">
                <tr>
                  <th className="text-left font-normal">모델</th>
                  <th className="font-normal">상위 10%</th>
                  <th className="font-normal">하위 10%</th>
                  <th className="font-normal">차이</th>
                  <th className="font-normal">상위 승률</th>
                </tr>
              </thead>
              <tbody>
                {(["ml1", "ml2", "ens"] as const).map((k) => {
                  const m = card.summary[k];
                  if (!m) return null;
                  return (
                    <tr key={k} className="border-t border-base">
                      <td className="py-1.5 text-left">{NAMES[k]}</td>
                      <td className={m.top >= 0 ? "text-up" : "text-down"}>{pct(m.top)}</td>
                      <td className={m.bottom >= 0 ? "text-up" : "text-down"}>{pct(m.bottom)}</td>
                      <td>{pct(m.spread)}</td>
                      <td>{Math.round(m.topHit * 100)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-tertiary">
              상위 승률: 상위 10% 종목 중 그날 중간 종목보다 나은 비율 · 40거래일쯤 쌓이면 이긴 쪽을 화면에 써요 · 대기 {card.pending.length}일
            </p>
          </>
        )}
      </div>
    </section>
  );
}

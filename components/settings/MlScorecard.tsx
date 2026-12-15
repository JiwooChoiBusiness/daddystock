"use client";
// 설정 > ML 성적표 (관리자만): 세 모델의 공통 실전 예측일만 비교
import { useEffect, useState } from "react";

type M = { days: number; top: number; topNet: number; bottom: number; spread: number; topHit: number; topWinDays: number };
type Card = { cost: number; excluded: { unverified: number; missingPrices: number; insufficient: number; incompleteModels: number };
  pending: string[]; summary: Partial<Record<"ml1" | "ml2" | "ens", M>>;
  days: { basDd: string; excluded: { noEntry: number; noExit: number; missing: number } }[] };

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
          <span className="text-tertiary">세 모델의 공통 예측 중 5거래일 결과가 확인된 날이 아직 없어요.</span>
        ) : (
          <>
            <p className="text-tertiary">
              {md(card.days[0].basDd)}~{md(card.days[card.days.length - 1].basDd)} 공통 예측 {card.days.length}일 · 다음 거래일 시가부터 5일째 종가까지 대상 평균 대비 초과수익
            </p>
            <table className="tabular mt-2 w-full text-right">
              <thead className="text-[11px] text-tertiary">
                <tr>
                  <th className="text-left font-normal">모델</th>
                  <th className="font-normal">상위 10%<br />비용 후</th>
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
                      <td>{pct(m.top)}<br />{pct(m.topNet)}</td>
                      <td className={m.bottom >= 0 ? "text-up" : "text-down"}>{pct(m.bottom)}</td>
                      <td>{pct(m.spread)}</td>
                      <td>{Math.round(m.topHit * 100)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className="mt-2 text-[11px] text-tertiary">
              상위 승률은 상위 종목 중 수익률이 대상 중앙값을 넘은 비율이에요. 상위 둘째 줄만 왕복 비용 {(card.cost * 100).toFixed(2)}% 차감. 차이는 비용 전 기준이에요.
              <br />채점 제외 · 진입 불가 {card.days.reduce((s,d) => s + d.excluded.noEntry, 0)}건 · 청산 불가 {card.days.reduce((s,d) => s + d.excluded.noExit, 0)}건 · 시세 누락 {card.days.reduce((s,d) => s + d.excluded.missing, 0)}건
            </p>
          </>
        )}
        {card && <p className="mt-2 text-[11px] text-tertiary">
          대기 {card.pending.length}일 · 공개 시점 미확인 {card.excluded.unverified}일 · 자료 누락 {card.excluded.missingPrices}일 · 표본 부족 {card.excluded.insufficient}일 · 모델 비교 불가 {card.excluded.incompleteModels}일
        </p>}
      </div>
    </section>
  );
}

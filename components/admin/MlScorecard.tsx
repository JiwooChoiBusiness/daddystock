"use client";

import { useState } from "react";
import type { DayScore, ModelKey, summarize } from "@/lib/ml/scorecard";
import { mlDate as date, useMlReport } from "./useMlReport";
import MlCrossValidation, { type Validation } from "./MlCrossValidation";

type Performance = {
  validation?: Validation;
  days: DayScore[]; summary: ReturnType<typeof summarize>; cost: number; pending: string[];
  excluded: { incompleteModels: number; unverified: number; insufficient: number; missingPrices: number };
};
const names: Record<ModelKey, string> = { ml1: "ML1", ml2: "ML2", ens: "1·2 평균", ml3: "ML3", ml4: "ML4" };
const pct = (v?: number) => v == null ? "-" : (v * 100).toFixed(2) + "%";
const label = "break-keep text-[12px] leading-relaxed text-secondary";
const base = ["ml1", "ml2", "ens"] as const;
const all = [...base, "ml3", "ml4"] as const;

function BaseResults({ summary }: { summary: Performance["summary"] }) {
  const metrics = [
    ["상위 비용 후", "topNet"], ["상위 비용 전", "top"], ["하위 비용 전", "bottom"],
    ["상하위 차이", "spread"], ["중앙값 초과율", "topHit"],
  ] as const;
  return <>
    <table aria-label="ML1과 ML2 공통 성적" className="tabular mt-3 w-full text-right text-[12px]">
      <thead className="text-secondary">
        <tr><th className="pb-2 text-left">지표</th>{base.map(k => <th scope="col" key={k}>{names[k]}</th>)}</tr>
      </thead>
      <tbody>{metrics.map(([title, field]) => (
        <tr key={field} className={"border-t border-subtle " + (field === "topNet" ? "font-bold" : "")}>
          <th scope="row" className="py-2 text-left font-medium">{title}</th>
          {base.map(k => <td key={k}>{pct(summary[k]?.[field])}</td>)}
        </tr>
      ))}</tbody>
    </table>
    <p className={"mt-2 " + label}>상하위 차이는 비용 전 기준이에요. 중앙값 초과율은 상위 10%로 고른 종목 중 실제 수익률이 대상 종목의 중앙값을 넘은 비율이에요.</p>
  </>;
}

function DevelopmentResults({ days, summary }: Performance) {
  return <>
    <table aria-label="ML3와 ML4 포함 공통 성적" className="tabular mt-3 w-full text-right text-[11.5px]">
      <thead className="text-secondary">
        <tr><th className="text-left">모델</th><th>비용 후<br />초과</th><th>상위 중<br />실제 상위</th><th>상위 중<br />실제 하위</th><th>주의 중<br />실제 하위</th></tr>
      </thead>
      <tbody>{all.map(k => {
        const m = summary[k];
        return m && <tr className="border-t border-subtle" key={k}>
          <th scope="row" className="py-2 text-left">{names[k]}</th><td>{pct(m.topNet)}</td><td>{pct(m.upperHit)}</td><td>{pct(m.lowerInTop)}</td><td>{pct(m.lowerHit)}</td>
        </tr>;
      })}</tbody>
    </table>
    <p className={"mt-2 " + label}>실제 상·하위는 채점 가능한 종목의 양 끝 10%예요. ML4는 하위 점수가 높은 순서로 주의 종목을 따로 골라요.</p>
    <details className="mt-2"><summary className="cursor-pointer">채점 버전과 상위 표본 수</summary>
      {all.map(k => <p className={label} key={k}>{names[k]} · {k === "ens" ? "ML1·2 순위 평균" : days[0].versions[k]} · {summary[k]?.topCount}건</p>)}
    </details>
  </>;
}

function Results({ development }: { development: boolean }) {
  const data = useMlReport<Performance>(development ? "/api/ml/scorecard?view=development" : "/api/ml/scorecard");
  if (!data || data === "failed") return <p className={label} role="status">{data ? "성적을 불러오지 못했어요. 새로고침으로 다시 시도해 주세요." : "실제 5거래일 성적을 대조하고 있어요…"}</p>;
  const { days, summary, cost, excluded, pending } = data;
  return <div className="rounded-2xl bg-surface p-4">
    {!days.length ? <p className="font-semibold">아직 5거래일 결과가 확인된 공통 예측일이 없어요.</p> : <>
      <h3 className="text-[15px] font-bold">공통 예측 {days.length}일</h3>
      <p className={label}>{date(days[0].basDd)}{days.length > 1 && " ~ " + date(days.at(-1)?.basDd)}</p>
      {development ? <DevelopmentResults {...data} /> : <BaseResults summary={summary} />}
      <p className={"mt-2 " + label}>다음 거래일 시가부터 5거래일째 종가까지 대상 평균 대비 초과수익을 일별로 평균했어요. 상위 10%의 비용 후 수치는 왕복 비용 {pct(cost)}p를 뺀 값이에요.</p>
      {development && data.validation && <MlCrossValidation validation={data.validation} cost={cost} />}
    </>}
    <div className={"mt-3 space-y-1 border-t border-subtle pt-3 " + label}>
      <p>채점 대기 {pending.length}일 · 공개 미확인 {excluded.unverified}일 · 자료 누락 {excluded.missingPrices}일 · 표본 부족 {excluded.insufficient}일 · {development ? "모델 누락 또는 버전 차이" : "모델 비교 불가"} {excluded.incompleteModels}일</p>
      {!!days.length && <p>채점 제외 · 진입 불가 {days.reduce((s, d) => s + d.excluded.noEntry, 0)}건 · 청산 불가 {days.reduce((s, d) => s + d.excluded.noExit, 0)}건 · 시세 누락 {days.reduce((s, d) => s + d.excluded.missing, 0)}건</p>}
    </div>
  </div>;
}

export default function MlScorecard() {
  const [development, setDevelopment] = useState(false);
  const [tick, setTick] = useState(0);
  return <section className="space-y-3">
    <div className="flex items-center justify-between">
      <h2 className="text-[17px] font-bold">ML 성적표</h2>
      <button className="rounded-full bg-surface px-3 py-2 font-semibold" onClick={() => setTick(t => t + 1)}>새로고침</button>
    </div>
    <div className="flex gap-1 rounded-xl bg-surface p-1" role="group" aria-label="비교 모델">
      {([false, true] as const).map(value => (
        <button key={String(value)} aria-pressed={development === value} onClick={() => setDevelopment(value)}
          className={"h-10 flex-1 rounded-lg font-semibold " + (development === value ? "bg-fill text-primary" : "text-secondary")}>
          {value ? "ML3·4 포함" : "ML1·2 기본"}
        </button>
      ))}
    </div>
    <p className={label}>
      {development ? "최근 발표 30일 중 ML1~4와 순위 평균을 모두 채점한 날을 비교해요. 가장 최근 채점된 버전 조합만 포함해요."
        : "화면에 쓰는 ML1, 비교용 ML2, 두 모델의 순위 평균을 모두 채점한 날을 비교해요."}
      {" "}사람별 활동 필터와 별도로 집계해요.
    </p>
    <Results key={tick} development={development} />
  </section>;
}

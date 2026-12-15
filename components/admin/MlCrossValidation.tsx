"use client";

import { useState } from "react";
import { GROUPS } from "@/lib/ml/consensus";
import { CHECK_GROUPS, DIRECTIONS, PAIRS, RANK_GROUPS, type CrossSummary } from "@/lib/ml/crossCheck";

export type Validation = { rule: number; groups: CrossSummary; vsMl2?: number | null };
const views = ["판단별", "ML3 상위", "두 모델씩"] as const;
const hint = "break-keep text-[12px] leading-relaxed text-secondary";
const pct = (x?: number | null) => x == null ? "-" : (x * 100).toFixed(2) + "%";

function GroupRow({ name, data, cost }: { name: string; data: CrossSummary[keyof CrossSummary]; cost: number }) {
  return <tr className="border-t border-subtle">
    <th scope="row" className="py-2 text-left font-medium">
      <span className="block break-keep">{name}</span>
      <span className="block text-[11px] font-normal text-secondary">{data?.days ?? 0}일 · {data?.n ?? 0}/{data?.selected ?? 0}건</span>
    </th>
    <td>{pct(data?.excess == null ? null : data.excess - cost)}</td>
    <td>{pct(data?.upper)}</td><td>{pct(data?.lower)}</td>
  </tr>;
}

export default function MlCrossValidation({ validation, cost }: { validation: Validation; cost: number }) {
  const [view, setView] = useState<typeof views[number]>("판단별");
  const [pair, setPair] = useState(0);
  const { groups, rule } = validation;
  return <section className="mt-4 space-y-2 border-t border-subtle pt-4">
    <h3 className="text-[15px] font-bold">모델 상호 검증 <span className="text-[12px] font-normal text-secondary">규칙 {rule}</span></h3>
    <div className="flex rounded-xl bg-base p-1" role="group" aria-label="상호 검증 기준">
      {views.map(v => <button key={v} aria-pressed={v === view} onClick={() => setView(v)}
        className={"h-9 flex-1 rounded-lg text-[12px] font-semibold " + (view === v ? "bg-fill text-primary" : "text-secondary")}>{v}</button>)}
    </div>
    {view === "판단별" ? <p className={hint}>두 곳 이상이 같은 방향이고 반대 판단이 없으면 일치예요. ML4가 상위와 주의 양쪽에 들면 먼저 분리해요. 순위 평균은 투표에서 뺐어요.</p> :
      view === "ML3 상위" ? <p className={hint}>ML3 상위 종목 중 ML4가 주의로 본 종목을 먼저 분리해요. 남은 종목 중 ML1이나 ML2도 상위로 보고 주의 신호가 없는 경우를 따로 비교해요.</p> :
        <>
          <select aria-label="비교할 모델 조합" value={pair} onChange={e => setPair(Number(e.target.value))}
            className="w-full rounded-lg bg-base px-3 py-2 text-primary">
            {PAIRS.map(([a, b], i) => <option key={i} value={i}>{a} + {b}</option>)}
          </select>
          <p className={hint}>선택한 두 모델만 비교해요. 한쪽은 상위, 다른 쪽은 주의면 충돌이에요. ML4가 포함된 비교에서는 ML4 양쪽 종목을 제외해요.</p>
        </>}
    <table className="tabular w-full table-fixed text-right text-[11.5px]" aria-label={"상호 검증 " + view}>
      <thead className="text-secondary"><tr><th className="w-[39%] pb-1 text-left">채점 / 선정</th><th>비용 후<br />초과</th><th>실제<br />상위</th><th>실제<br />하위</th></tr></thead>
      <tbody>
        {view === "판단별" && CHECK_GROUPS.map(k => <GroupRow key={k} name={GROUPS[k]} data={groups[k]} cost={cost} />)}
        {view === "ML3 상위" && (Object.keys(RANK_GROUPS) as (keyof typeof RANK_GROUPS)[]).map(k =>
          <GroupRow key={k} name={RANK_GROUPS[k]} data={groups[k]} cost={cost} />)}
        {view === "두 모델씩" && DIRECTIONS.map(k =>
          <GroupRow key={k} name={GROUPS[k]} data={groups[`${pair}-${k}`]} cost={cost} />)}
      </tbody>
    </table>
    {view === "ML3 상위" && <div className="space-y-1 rounded-xl bg-base p-3 text-[12px]">
      <p className="font-semibold">같은 날 ML3 상위 전체와의 차이</p>
      {(["supported", "flagged", "rest"] as const).map(key => {
        const delta = groups[key]?.vsMl3;
        return <p key={key} className="flex justify-between gap-2"><span>{RANK_GROUPS[key]}</span>
          <span className="tabular">{delta == null ? "-" : (delta > 0 ? "+" : "") + pct(delta) + "p"}</span></p>;
      })}
      {validation.vsMl2 != null && <p className="border-t border-subtle pt-2">
        ML1 또는 ML2도 상위인 명단과 같은 날 ML2 상위 전체의 차이{" "}
        <b className="tabular">{validation.vsMl2 > 0 ? "+" : ""}{pct(validation.vsMl2)}p</b>
      </p>}
    </div>}
    <p className={hint}>해당 그룹을 매수했다고 가정한 5거래일 초과수익에서 왕복 비용 {pct(cost)}p를 뺐어요. 실제 상·하위는 결과가 확인된 종목 중 양 끝 10%에 든 비율이에요.</p>
    <p className={hint}>그룹마다 채점한 날이 달라요. 날짜별 평균을 사용하며 표본이 적으면 한 종목의 영향이 커요. 결과가 없으면 -로 표시해요.</p>
  </section>;
}

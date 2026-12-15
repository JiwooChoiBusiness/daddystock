"use client";

import { useState } from "react";
import type { DevelopmentDay } from "@/lib/ml/development";
import { mlDate as date, useMlReport } from "./useMlReport";
import { THEMES, type Theme } from "@/lib/ml/explain";
import { GROUPS, describeDecision } from "@/lib/ml/consensus";
import { rankGroup } from "@/lib/ml/crossCheck";
import { validRegime } from "@/lib/ml/regime";

type Snapshot = { dates: string[]; lastPrice: string | null; day: DevelopmentDay | null };
const topics: Record<Theme, string> = {
  short: "단기 흐름", trend: "중기 추세", heat: "과열", volume: "거래대금", volatility: "변동성",
  foreign: "외국인", inst: "기관", indiv: "개인", size: "시가총액", unusual: "이상치",
};
const card = "rounded-2xl bg-surface p-4";
const label = "text-[12px] leading-relaxed text-secondary";

function Runs({ day }: { day: DevelopmentDay }) {
  const { inputs: x, states } = day;
  const rows = [
    ["ML1", "평균 초과", states.ml1, day.version],
    ["ML2", "60일 흐름", states.ml2, x?.ml2Version],
    ["ML3", "종목 순위", states.ml3, x?.ml3?.version, x?.ml3?.ms],
    ["ML4", "상·중·하 분류", states.ml4, x?.ml4?.version, x?.ml4?.ms],
  ] as const;
  return <section className={card}>
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <h3 className="text-[15px] font-bold">모델 실행 기록</h3>
      <span className={label}>{day.items.length.toLocaleString("ko-KR")}종목 · {new Date(day.savedAt).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul" })} 저장</span>
    </div>
    <div className="mt-3 grid gap-2 sm:grid-cols-2">
      {rows.map(([id, method, state, version, ms]) => <div className="rounded-xl bg-base px-3 py-2.5" key={id}>
        <div className="flex flex-wrap items-center gap-1.5">
          <b>{id}</b><span>{method}</span>
          <span className={"ml-auto text-[12px] font-semibold " + (state === "완료" ? "text-secondary" : "text-up")}>{state}</span>
        </div>
        <div className={label}>{id === "ML1" ? "공개" : "비교용"} · {version ?? "버전 없음"}{ms != null && " · " + ms + "ms"}</div>
      </div>)}
    </div>
    {!day.eligible && <p className="mt-2 text-secondary">공개 시각이나 입력 기록을 검증할 수 없어 실전 성적에서 제외했어요.</p>}
    {validRegime(x?.regime) && <p className={"mt-3 " + label}>
      예측일 시장 · {{ up: "상승", flat: "횡보", down: "하락" }[x.regime.trend]} · {x.regime.highVol ? "고변동" : "일반 변동"}
      <br />20일 누적 {(x.regime.return20 * 100).toFixed(2)}% · 일간 변동성 {(x.regime.vol20 * 100).toFixed(2)}% (기준 {(x.regime.cutoff * 100).toFixed(2)}%)
    </p>}
    {x && <details className="mt-3">
      <summary className="cursor-pointer font-semibold">입력 자료와 학습 기준일</summary>
      <div className={"mt-2 space-y-1 " + label}>
        <p>시세 · {x.source === "portal" ? "KRX 정보데이터시스템" : x.source === "openapi" ? "KRX Open API" : "출처 미기록"} · {date(x.priceFrom)} ~ {date(x.end)}</p>
        <p>개인·외국인·기관 순매수 · {date(x.flowFrom)} ~ {date(x.end)}</p>
        {x.treeFlowFrom && <p>ML1·3·4는 {date(x.treeFlowFrom)}부터 40일 수급과 130일 시세로 43개 지표를 계산해요.</p>}
        {x.ml2Version && <p>ML2는 60일 시세와 수급, 거래대금 비교를 위한 앞선 20거래일을 사용해요.</p>}
        <p>학습에 쓴 결과가 마지막으로 확정된 날</p>
        <p>ML1{ x.ml2Version && "·2 중 가장 늦은 날" } {date(x.labelsThrough)} · ML3 {date(x.ml3?.labelsThrough)} · ML4 {date(x.ml4?.labelsThrough)}</p>
      </div>
    </details>}
  </section>;
}

function reason(value?: number) {
  if (!value || !THEMES[Math.abs(value) - 1]) return "근거 미기록";
  return topics[THEMES[Math.abs(value) - 1]] + (value > 0 ? " ↑" : " ↓");
}

function Evidence({ day }: { day: DevelopmentDay }) {
  const [filter, setFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(6);
  const { items } = day;
  const text = query.trim().toLowerCase();
  const filtered = items.filter(r => (filter === "all" || filter === r.group || filter === rankGroup(r)) &&
    (!text || r.code.toLowerCase().includes(text) || r.name?.toLowerCase().includes(text)));
  const filters = [["all", "전체", items.length], ...(["upper", "lower", "conflict", "both"] as const)
    .map(key => [key, GROUPS[key], items.filter(r => r.group === key).length] as const),
    ["supported", "ML3 + ML1 또는 ML2 상위", items.filter(r => rankGroup(r) === "supported").length],
    ["flagged", "ML3 상위 + ML4 주의", items.filter(r => rankGroup(r) === "flagged").length]] as const;
  return <section className={card}>
    <h3 className="text-[15px] font-bold">종목별 판단 근거</h3>
    <p className={"mt-1 " + label}>규칙 {day.rule} · 두 모델 이상이 같은 방향이고 반대 신호가 없으면 일치로 봐요. ML4가 상위와 주의에 모두 들면 ‘ML4 양쪽’으로 먼저 분리해요.</p>
    {day.reason && <p className="mt-2 font-semibold">판단 보류 · {day.reason}</p>}
    <input aria-label="종목명 또는 코드" value={query} onChange={e => { setQuery(e.target.value); setLimit(6); }}
      placeholder="종목명 또는 코드 검색" className="mt-3 w-full rounded-xl bg-base px-3 py-2.5 text-base text-primary" type="search" />
    <div className="my-2 flex flex-wrap gap-1.5">
      {filters.map(([id, title, count]) => <button key={id} aria-pressed={filter === id} onClick={() => { setFilter(id); setLimit(6); }}
        className={"rounded-full px-2.5 py-2 text-[12px] font-semibold " + (id === filter ? "bg-accent text-white" : "bg-base text-secondary")}>{title} {count}</button>)}
    </div>
    {filter === "supported" && <p className={label}>ML3와 함께 ML1 또는 ML2가 상위로 보고, 주의 신호는 없는 종목이에요.</p>}
    {filter === "flagged" && <p className={label}>ML3가 상위로 봤지만 ML4 주의 명단에도 있어요. ML4 양쪽에 든 종목도 포함해요.</p>}
    {!filtered.length && <p className={label}>조건에 해당하는 종목이 없어요.</p>}
    {filtered.slice(0, limit).map(r => <details key={r.code} className="border-t border-subtle py-2.5">
      <summary className="cursor-pointer">
        <b>{r.name ?? r.code}</b> <span className={label}>{r.name && r.code} · {r.market}</span>
        <span className="ml-1 font-semibold text-accent">{GROUPS[r.group]}</span>
        <span className={"block pl-4 " + label}>상위 {r.upper.join("·") || "-"}　주의 {r.lower.join("·") || "-"}</span>
      </summary>
      <div className="mt-2 rounded-xl bg-base p-3">
        <p className="mb-2 break-keep">{describeDecision(r)}</p>
        {([["ML1", r.rank, reason(r.c1)], ["ML2", r.rank2, "기여도 미산출"], ["ML3", r.rank3, reason(r.c3)],
          ["ML4 상위", r.rank4, reason(r.c4)], ["ML4 하위", r.risk4, reason(r.c4Risk)]] as const).map(([id, rank, why]) =>
          <div key={id} className="grid grid-cols-3 py-1 text-[12px]">
            <span>{id}</span><span className="tabular text-center">{rank ? rank + "위" : "미기록"}</span>
            <span className="text-right text-secondary">{rank ? why : "-"}</span>
          </div>)}
        <p className={"mt-2 " + label}>1위가 해당 점수가 가장 높아요. 화살표는 점수에 가장 크게 기여한 주제의 방향이에요. ML4는 각 분류와 중간 분류의 원점수 차이로 설명해요.</p>
      </div>
    </details>)}
    {filtered.length > limit && <button className="w-full rounded-lg bg-base py-2.5" onClick={() => setLimit(n => n + 20)}>더 보기 · {filtered.length - limit}개 남음</button>}
  </section>;
}

function Monitor() {
  const [dd, setDd] = useState("");
  const snapshot = useMlReport<Snapshot>("/api/admin/ml" + (dd ? "?d=" + dd : ""));
  if (!snapshot || snapshot === "failed") return <p role="status">{snapshot ? "발표 기록을 불러오지 못했어요." : "발표 기록을 불러오는 중…"}</p>;
  const { day, dates, lastPrice } = snapshot;
  if (!day) return <p className={card}>아직 저장된 ML 발표가 없어요. 첫 실행 후 모델별 상태와 입력 자료가 여기에 표시돼요.</p>;
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor="ml-day" className="font-semibold">예측 기준일</label>
      <select id="ml-day" className="rounded-lg bg-surface px-3 py-2" value={day.basDd} onChange={e => setDd(e.target.value)}>
        {dates.map(d => <option key={d} value={d}>{date(d)}</option>)}
      </select>
    </div>
    {lastPrice && lastPrice > dates[0] && <p className={label}>최근 시세는 {date(lastPrice)}까지 있어요. 해당 날짜의 예측은 아직 저장되지 않았어요.</p>}
    <Runs day={day} />
    <Evidence key={day.basDd} day={day} />
  </>;
}

export default function MlDevelopment() {
  const [tick, setTick] = useState(0);
  return <div className="space-y-3">
    <div className="flex items-center justify-between">
      <h2 className="text-[17px] font-bold">ML 개발</h2>
      <button className="rounded-full bg-surface px-3 py-2 font-semibold" onClick={() => setTick(t => t + 1)}>새로고침</button>
    </div>
    <p className={label}>화면과 데이터 비서에는 ML1만 반영해요. ML2·3·4는 같은 장 마감 자료로 비교 중이에요. 사람별 활동 필터와 별도로 집계해요.</p>
    <Monitor key={tick} />
  </div>;
}

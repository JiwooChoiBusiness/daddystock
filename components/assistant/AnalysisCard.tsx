"use client";
// 종합 분석 결과 (reply.analysis) — 시장 확산도 + 상세 분석 종목별 추세·수급·위험. 기간은 응답의 windows만 씀
// null은 0이 아니라 '자료 부족'. 점수·확률 같은 새 숫자는 만들지 않음
import { useState } from "react";
import type { Analysis } from "@/lib/assistant/analysis";

type Item = Analysis["items"][number];

const ddLabel = (dd?: string) => (dd && /^\d{8}$/.test(dd) ? `${Number(dd.slice(4, 6))}월 ${Number(dd.slice(6, 8))}일` : "");
const MARKET = { KOSPI: "코스피", KOSDAQ: "코스닥" } as const;
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");
const signed = (v: number, unit: string, digits = 2) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("ko-KR", { maximumFractionDigits: digits })}${unit}`;

function Num({ v, unit, plain }: { v: number | null | undefined; unit: string; plain?: boolean }) {
  if (v == null || !Number.isFinite(v)) return <span className="text-tertiary">자료 부족</span>;
  if (plain) return <span className="tabular font-semibold text-primary">{v.toLocaleString("ko-KR", { maximumFractionDigits: 2 })}{unit}</span>;
  return <span className={`tabular font-semibold ${tone(v)}`}>{signed(v, unit)}</span>;
}

function Metric({ label, sub, children }: { label: string; sub: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-base px-2.5 py-2">
      <div className="text-[11.5px] leading-tight text-tertiary">
        {label} <span className="whitespace-nowrap">· {sub}</span>
      </div>
      <div className="mt-0.5 text-[14px]">{children}</div>
    </div>
  );
}

function StockRow({ it, w, agents, onOpen }: { it: Item; w: Analysis["windows"]; agents?: Analysis["agents"]; onOpen?: () => void }) {
  const showTrend = !agents || agents.includes("trend");
  const showFlow = !agents || agents.includes("flow");
  const showRisk = !agents || agents.includes("risk");
  const [open, setOpen] = useState(false);
  return (
    <li className="py-2">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 text-left">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] font-semibold text-primary">{it.name}</span>
          <span className="flex flex-wrap gap-x-2 text-[12px] text-tertiary">
            {showTrend && <span>{w.trendDays}거래일 <Num v={it.trend?.returnPct} unit="%" /></span>}
            {showRisk && <span>최대 낙폭 <Num v={it.risk?.maxDrawdownPct} unit="%" /></span>}
            {!showTrend && !showRisk && showFlow && <span>외국인 <Num v={it.flow?.foreignEok} unit="억" /></span>}
            {it.ml && <span>공개 {it.ml.model} · {it.ml.grade}</span>}
          </span>
        </span>
        <span className={`shrink-0 text-[15px] text-tertiary transition-transform ${open ? "rotate-90" : ""}`} aria-hidden>
          ›
        </span>
      </button>
      {open && (
        <div className="mt-2">
          <div className="grid grid-cols-2 gap-1.5">
            {showTrend && <Metric label="기간 수익률" sub={`${w.trendDays}거래일`}>
              <Num v={it.trend?.returnPct} unit="%" />
            </Metric>}
            {showTrend && <Metric label="이동평균 이격률" sub={`${w.trendDays}일 평균 대비`}>
              <Num v={it.trend?.vsMaPct} unit="%" />
            </Metric>}
            {showFlow && <Metric label="외국인 누적 순매수" sub={`${w.flowDays}거래일`}>
              <Num v={it.flow?.foreignEok} unit="억" />
            </Metric>}
            {showFlow && <Metric label="기관 누적 순매수" sub={`${w.flowDays}거래일`}>
              <Num v={it.flow?.institutionEok} unit="억" />
            </Metric>}
            {showRisk && <Metric label="일간 변동성" sub={`${w.riskDays}거래일`}>
              <Num v={it.risk?.dailyVolPct} unit="%" plain />
            </Metric>}
            {showRisk && <Metric label="최대 낙폭" sub={`${w.riskDays}거래일`}>
              <Num v={it.risk?.maxDrawdownPct} unit="%" />
            </Metric>}
          </div>
          {it.ml && (
            <div className="mt-2 space-y-1 text-[12.5px] leading-snug text-secondary">
              {it.ml.reason && <p>{it.ml.reason}</p>}
              {it.ml.review && <p>{it.ml.review}</p>}
            </div>
          )}
          {onOpen && (
            <button type="button" onClick={onOpen} className="mt-1.5 text-[12.5px] font-semibold text-accent">
              {it.name} 차트 보기 ›
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** onOpen: 카드 목록에 같은 종목이 있으면 종목 화면 열기 */
export default function AnalysisCard({ a, onOpen }: { a: Analysis; onOpen?: (code: string) => (() => void) | undefined }) {
  const w = a.windows;
  return (
    <section className="mt-2 max-w-[92%] rounded-2xl bg-surface px-3.5 py-3" aria-label="종합 분석 결과">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[13.5px] font-bold text-primary">종합 분석</h3>
        {a.basDd && <span className="shrink-0 text-[11.5px] text-tertiary">{ddLabel(a.basDd)} 마감 기준</span>}
      </div>

      {a.market.length > 0 && (
        <div className="mt-2">
          <div className="text-[11.5px] font-semibold text-tertiary">시장 · 상승 종목 비율</div>
          <ul className="mt-1 space-y-1.5">
            {a.market.map((m) => (
              <li key={m.market}>
                <div className="flex items-baseline justify-between gap-2 text-[13px]">
                  <span className="text-secondary">{MARKET[m.market]}</span>
                  <span>
                    {m.upPct == null ? (
                      <span className="text-tertiary">자료 부족</span>
                    ) : (
                      <>
                        <span className="tabular font-semibold text-primary">{m.upPct}%</span>
                        <span className="tabular text-[11.5px] text-tertiary">
                          {" "}
                          · {m.up.toLocaleString("ko-KR")}/{m.total.toLocaleString("ko-KR")}종목
                        </span>
                      </>
                    )}
                  </span>
                </div>
                {m.upPct != null && (
                  <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-base" aria-hidden>
                    <div className="h-full rounded-full bg-up" style={{ width: `${Math.min(100, Math.max(0, m.upPct))}%` }} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {a.items.length > 0 && (
        <div className="mt-3">
          <div className="text-[11.5px] font-semibold text-tertiary">
            상세 분석 · 검색 결과 {a.candidates.toLocaleString("ko-KR")}개 중 앞쪽 {a.items.length}개
          </div>
          <ul className="divide-y divide-[var(--border-subtle)]">
            {a.items.map((it) => (
              <StockRow key={it.code} it={it} w={w} agents={a.agents} onOpen={onOpen?.(it.code)} />
            ))}
          </ul>
        </div>
      )}
      {a.items.length === 0 && a.candidates === 0 && a.market.length === 0 && <p className="mt-2 text-[12.5px] text-tertiary">분석할 종목이 없었어요.</p>}

      {!!a.checks?.length && (
        <div className="mt-2 space-y-1 border-t border-subtle pt-2 text-[12.5px] leading-snug text-secondary">
          <h4 className="font-semibold text-primary">근거 교차 검증</h4>
          {a.checks.map((note, i) => <p key={i}>{note}</p>)}
        </div>
      )}
      {a.warnings.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {a.warnings.map((x, i) => (
            <li key={i} className="text-[12px] leading-snug text-secondary">
              ⚠ {x}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] leading-snug text-tertiary">
        {[
          (!a.agents || a.agents.includes("trend")) && `추세 ${w.trendDays}거래일`,
          (!a.agents || a.agents.includes("flow")) && `수급 ${w.flowDays}거래일`,
          (!a.agents || a.agents.includes("risk")) && `위험 ${w.riskDays}거래일`,
        ].filter(Boolean).join(" · ")}
        <span className="block">과거 자료만으로 앞으로의 결과를 알 수는 없어요.</span>
      </p>
    </section>
  );
}

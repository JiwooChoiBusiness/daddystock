"use client";
// 전략 검증 결과 (reply.strategy, lib/assistant/strategy StrategyReport) — 과거 일봉에 매매 규칙을 적용한 결과만.
// 종료 거래가 0건이면 승률·수익률은 0%가 아니라 '계산하지 않음'. 주문·모의투자는 하지 않음
import type { StrategyReport } from "@/lib/assistant/strategy";
import { holdVerdict, openTradeLine } from "@/lib/assistant/holdCompare";

const UNIVERSE: Record<string, string> = { all: "전 종목", KOSPI: "코스피 전체", KOSDAQ: "코스닥 전체", top100: "거래대금 상위 100", top300: "거래대금 상위 300" };
/** "20261215" · "2026-12-15" → "2026.12.15" */
const day = (s: string) => (/^\d{8}$/.test(s) ? `${s.slice(0, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}` : s.replace(/-/g, "."));
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");
const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("ko-KR", { maximumFractionDigits: 2 })}%`;

export function targetLabel(t: StrategyReport["target"], names?: Map<string, string>) {
  if (t.universe !== "codes") return UNIVERSE[t.universe] ?? t.universe;
  if (t.codes.length === 1) return names?.get(t.codes[0]) ?? t.codes[0];
  return `고른 ${t.codes.length}종목`;
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="shrink-0 text-[12.5px] text-tertiary">{k}</span>
      <span className="min-w-0 text-right text-[13.5px] text-primary">{children}</span>
    </div>
  );
}

function Ret({ v }: { v: number | null }) {
  if (v == null) return <span className="text-tertiary">계산 안 함</span>;
  return <span className={`tabular font-semibold ${tone(v)}`}>{pct(v)}</span>;
}

export default function StrategyCard({ s, names }: { s: StrategyReport; names?: Map<string, string> }) {
  const r = s.rule;
  const closed = s.trades > 0;
  const exits = [
    r.sell ? `매도 조건 ${r.exit === "close" ? "그날 종가" : "다음 날 시가"}` : null,
    r.stopLossPct != null ? `손절 −${r.stopLossPct}%` : null,
    r.takeProfitPct != null ? `익절 +${r.takeProfitPct}%` : null,
    r.maxHoldDays != null ? `최대 ${r.maxHoldDays}거래일 보유` : null,
  ].filter(Boolean);
  return (
    <section className="mt-2 max-w-[92%] rounded-2xl bg-surface px-3.5 py-3" aria-label="전략 검증 결과">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[13.5px] font-bold text-primary">전략 검증</h3>
        <span className="shrink-0 text-[11.5px] text-tertiary">과거 일봉 기준 · 주문 없음</span>
      </div>

      <div className="mt-2 rounded-lg bg-base px-2.5 py-2">
        <div className="text-[11.5px] text-tertiary">매매 규칙</div>
        <div className="mt-0.5 whitespace-pre-line text-[13.5px] leading-relaxed text-primary">{s.ruleText}</div>
        <div className="mt-1 text-[11.5px] leading-snug text-tertiary">
          진입: 신호 {r.entry === "close" ? "그날 종가" : "다음 날 시가"}
          {exits.length ? ` · 청산: ${exits.join(", ")}` : ""}
        </div>
      </div>

      <div className="mt-1.5 divide-y divide-[var(--border-subtle)]">
        <Row k="검증 대상">{targetLabel(s.target, names)}</Row>
        <Row k="검증 기간">
          <span className="tabular">
            {day(s.from)} ~ {day(s.to)}
          </span>
        </Row>
        <Row k="검증 종목 수">
          <span className="tabular">{s.stocks.toLocaleString("ko-KR")}종목</span>
          {s.excluded > 0 && <span className="tabular text-[12px] text-tertiary"> · 제외 {s.excluded.toLocaleString("ko-KR")}</span>}
        </Row>
        <Row k="종료 거래">
          <span className="tabular">{s.trades.toLocaleString("ko-KR")}건</span>
          {closed && <span className="tabular text-[12px] text-tertiary"> · 수익 {s.wins.toLocaleString("ko-KR")}건 · 진입일 {s.entryDates.toLocaleString("ko-KR")}개</span>}
        </Row>
        {closed ? (
          <>
            <Row k="승률">{s.winRate == null ? <span className="text-tertiary">계산 안 함</span> : <span className="tabular font-semibold">{s.winRate}%</span>}</Row>
            <Row k="거래당 평균">
              <Ret v={s.avgReturnPct} />
            </Row>
            <Row k="중앙값">
              <Ret v={s.medianReturnPct} />
            </Row>
            <Row k="최저">
              <Ret v={s.worstReturnPct} />
            </Row>
          </>
        ) : (
          <div className="py-2 text-[12.5px] text-secondary">종료된 거래가 없어 승률과 수익률은 계산하지 않았어요.</div>
        )}
        <Row k="거래비용">
          <span className="tabular">왕복 {s.roundTripCostPct}% 반영</span>
        </Row>
      </div>

      {/* 아직 팔지 못한 거래 - 승률엔 빠지고 '전략대로'엔 들어감 (2026-12-16 "9승인데 왜 마이너스?") */}
      {!!s.open?.count && (
        <div className="mt-2 rounded-lg bg-base px-2.5 py-2" aria-label="아직 팔지 못한 거래">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-primary">아직 팔지 못한 거래 {s.open.count.toLocaleString("ko-KR")}건</span>
            {s.open.count > 1 && (
              <span className="tabular shrink-0 text-[12px] text-secondary">
                평균 <Ret v={s.open.avgRetPct} />
              </span>
            )}
          </div>
          <ul className="mt-1 space-y-0.5">
            {s.open.worst.map((o) => (
              <li key={o.code + o.entryDd} className="tabular text-[12.5px] leading-snug text-primary">
                {openTradeLine(o)}
              </li>
            ))}
            {s.open.count > s.open.worst.length && <li className="text-[12px] text-secondary">그 밖에 {(s.open.count - s.open.worst.length).toLocaleString("ko-KR")}건</li>}
          </ul>
          <p className="mt-1 text-[11.5px] leading-snug text-tertiary">위 승률·거래당 평균엔 빠져 있고, 아래 &lsquo;전략대로&rsquo;엔 마지막 종가로 들어가요.</p>
        </div>
      )}

      {/* 그래서 그냥 들고 있는 것보다 나았나 (2026-12-16) */}
      {s.compare && (
        <div className="mt-2 rounded-lg bg-base px-2.5 py-2" aria-label="그냥 들고 있었을 때와 비교">
          <div className="text-[11.5px] text-tertiary">그냥 들고 있었을 때와 비교 · 같은 기간</div>
          <div className="mt-1 grid grid-cols-2 gap-2">
            <div>
              <div className="text-[12px] text-secondary">전략대로</div>
              <Ret v={s.compare.strategyAvgPct} />
              <div className="text-[11px] text-tertiary">비용 반영</div>
            </div>
            <div>
              <div className="text-[12px] text-secondary">그냥 보유</div>
              <Ret v={s.compare.holdAvgPct} />
              <div className="text-[11px] text-tertiary">첫날 사서 끝까지</div>
            </div>
          </div>
          <p className="mt-1.5 text-[13px] font-semibold leading-snug text-primary">{holdVerdict(s.compare)}</p>
          <p className="mt-0.5 text-[11.5px] leading-snug text-tertiary">
            거래가 있었던 {s.compare.stocks.toLocaleString("ko-KR")}종목의 종목당 평균 · 전략이 더 나은 종목 {s.compare.beatHold.toLocaleString("ko-KR")}개 (
            {Math.round((s.compare.beatHold / s.compare.stocks) * 100)}%) · 아직 들고 있는 건 마지막 종가로 계산
          </p>
        </div>
      )}

      {s.warnings.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {s.warnings.map((x, i) => (
            <li key={i} className="text-[12px] leading-snug text-secondary">
              {x}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-[11px] leading-snug text-tertiary">보유 중인 거래는 빼고 계산했어요. 표본 기준({s.minTrades}건)은 경고용이고, 미래 수익이나 확률을 뜻하지 않아요.</p>
    </section>
  );
}

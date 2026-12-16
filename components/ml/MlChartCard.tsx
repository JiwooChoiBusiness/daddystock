"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { typicalMoves, type Calib } from "@/lib/ml/prob";
import type { Explanation } from "@/lib/ml/explain";
import { tradingWindow } from "@/lib/ml/trading";
import calibJson from "@/lib/ml/calib.json";
import { ML_TONE } from "./MlBadge";

// ML1 보정표와 최근 성적은 ML1 공개일에만 사용한다.
// 숫자는 모두 API(/api/ml/scores)와 기존 보정표(calib.json)에서 - 이 화면에서 새로 만드는 확률·수치 없음
const CALIB = calibJson as Calib;

type Grade = 1 | -1 | 0 | null;
export interface MlInfo {
  model?: "통합";
  held?: boolean;
  reason?: string;
  grade: Grade;
  basDd?: string;
  explain?: Explanation;
  /** ok: 응답 받음 (grade null이면 대상 아님) · missing: ML 점수 자료가 아직 없음(404) · error: 불러오지 못함 */
  status?: "ok" | "missing" | "error";
  /** 실패했을 때 다시 불러오기 */
  retry?: () => void;
}

export function useMlGrade(code: string | null): MlInfo | null {
  const [state, setState] = useState<(MlInfo & { code: string }) | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!code) return;
    let cancelled = false;
    // retry는 응답 때 한 번 만들어 넣어 객체가 렌더마다 바뀌지 않게 (차트 표시 계산이 이 객체를 따라감)
    const retry = () => {
      setState(null);
      setAttempt((n) => n + 1);
    };
    fetch(`/api/ml/scores?code=${code}`)
      .then(async (r): Promise<MlInfo & { code: string }> => {
        if (r.status === 404) return { code, grade: null, status: "missing" };
        if (!r.ok) throw new Error(String(r.status));
        const b: MlInfo = await r.json();
        return { code, grade: b.grade ?? null, basDd: b.basDd, explain: b.explain,
          model: b.model, held: b.held, reason: b.reason, status: "ok" };
      })
      .then((s) => !cancelled && setState(s))
      .catch(() => !cancelled && setState({ code, grade: null, status: "error", retry }));
    return () => {
      cancelled = true;
    };
  }, [code, attempt]);
  return state?.code === code ? state : null;
}

/** 차트 가로 띠용: 상위면 '오르면 보통' 가격, 주의면 '내리면 보통' 가격 (보통이면 없음) */
export function mlChartHint(ml: MlInfo | null, base: { sigma: number | null; close: number } | null): { dir: 1 | -1; price: number } | null {
  const g = ml?.grade;
  if (ml?.model === "통합" || (g !== 1 && g !== -1) || !base?.sigma) return null;
  const m = typicalMoves(CALIB, base.sigma);
  return { dir: g, price: base.close * (1 + (g === 1 ? m.up : m.down)) };
}

const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v * 100).toFixed(1)}%`;
const md = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6))}`;
/** 서버 문장의 긴 대시·마이너스 기호를 하이픈으로 */
const plain = (s: string) => s.replace(/[\u2212\u2013\u2014]/g, "-");
/** 근거 문장(서버가 ". "로 이어 붙임) → 한 줄씩. 소수점(2.5%)은 뒤에 빈칸이 없어 안 잘림 */
const sentences = (s: string) =>
  plain(s)
    .split(/\.\s+/)
    .map((x) => x.replace(/\.$/, "").trim())
    .filter(Boolean);

const HEADLINE = { 1: "좋은 편이에요", [-1]: "조심하는 게 좋아요", 0: "뚜렷한 신호는 없어요" } as const;
const MEANING = {
  1: "점수 상위 10%예요. 이 기간 시장 평균보다 나을 것으로 봤어요.",
  [-1]: "점수 하위 10%예요. 이 기간 시장 평균보다 못할 것으로 봤어요.",
  0: "가운데 80%예요. 시장 평균과 비교해 뚜렷한 신호는 없어요.",
} as const;

export default function MlChartCard({ base, ml }: { base: { sigma: number | null; close: number } | null; ml: MlInfo | null }) {
  return (
    <div className="mx-5 mt-2 rounded-xl bg-surface px-3.5 py-3 text-[13px] leading-relaxed text-secondary">
      <CardBody base={base} ml={ml} />
    </div>
  );
}

function Header({ basDd }: { basDd?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <div className="text-[13px] font-semibold text-secondary">ML 5거래일 전망</div>
      {basDd && <div className="tabular shrink-0 text-[12px] text-secondary">{md(basDd)} 장 마감 자료 기준</div>}
    </div>
  );
}

function CardBody({ base, ml }: { base: { sigma: number | null; close: number } | null; ml: MlInfo | null }) {
  if (!ml)
    return (
      <>
        <Header />
        <div className="mt-2.5 space-y-2" aria-label="ML 전망을 불러오는 중이에요">
          <div className="h-6 w-1/2 animate-pulse rounded-md bg-base" />
          <div className="h-11 animate-pulse rounded-xl bg-base" />
          <div className="h-4 w-4/5 animate-pulse rounded-md bg-base" />
        </div>
      </>
    );
  if (ml.status === "error")
    return (
      <>
        <Header />
        <p className="mt-1.5 text-[14px] text-primary">ML 전망을 불러오지 못했어요.</p>
        <p className="mt-0.5">인터넷 연결을 확인하고 다시 시도해 주세요.</p>
        {ml.retry && (
          <button onClick={ml.retry} className="mt-2.5 h-9 w-full rounded-lg bg-base text-[13px] font-semibold text-primary">
            다시 시도
          </button>
        )}
      </>
    );
  if (ml.status === "missing")
    return (
      <>
        <Header />
        <p className="mt-1.5 text-[14px] text-primary">아직 ML 전망 자료가 없어요.</p>
        <p className="mt-0.5">장 마감 뒤 점수가 만들어지면 여기에 보여요.</p>
      </>
    );
  const g = ml.grade;
  if (g == null)
    return (
      <>
        <Header basDd={ml.basDd} />
        <p className="mt-1.5 text-[14px] text-primary">이 종목은 ML 전망 대상이 아니에요.</p>
        <p className="mt-0.5">그날 거래대금이 10억 원 이상인 종목만 점수를 매겨요.</p>
      </>
    );

  if (ml.model === "통합") return <>
    <Header basDd={ml.basDd} />
    <div className="mt-2 flex items-center gap-2 font-semibold text-primary">
      통합 판단 {ml.held ? "보류" : <GradeChip g={g} />}
    </div>
    <p className="mt-1">{ml.reason}</p>
    <p className="mt-2 text-[12px]">다음 거래일 시가부터 5거래일째 종가까지의 상대 성과를 비교한 참고용 전망이에요.</p>
  </>;
  return <Forecast base={base} ml={ml} g={g} />;
}

/** 등급이 있는 종목. 차트 탭에선 차트를 가리지 않게 등급만 먼저, 종목 정보 탭에선 처음부터 다 펼침 */
function Forecast({ base, ml, g }: { base: { sigma: number | null; close: number } | null; ml: MlInfo; g: 1 | -1 | 0 }) {
  const full = useSearchParams().get("tab") === "info";
  const [open, setOpen] = useState(false);
  const e = ml.explain;
  const win = ml.basDd ? tradingWindow(ml.basDd, 5) : [];
  const moves = base?.sigma ? typicalMoves(CALIB, base.sigma) : null;
  const reasons = e?.reason ? sentences(e.reason) : [];
  // 보통(0)에서 '좋게 본 점과 걸리는 점이 섞여 있어요'는 머리말로
  const intro = g === 0 && reasons.length > 1 && reasons[0].includes("섞여") ? reasons.shift() : null;

  return (
    <>
      <Header basDd={ml.basDd} />

      {/* 등급 */}
      <div className="mt-2 flex items-center gap-2">
        <GradeChip g={g} />
        <div className="text-[18px] font-bold leading-snug text-primary">{e?.headline ?? HEADLINE[g]}</div>
      </div>
      <p className="mt-1 text-secondary">
        {win.length === 5 && (
          <span className="tabular text-primary">
            {md(win[0])}~{md(win[4])} 5거래일 ·{" "}
          </span>
        )}
        {MEANING[g]}
      </p>
      <Scale g={g} />

      {!full && (
        <button
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="mt-2.5 flex h-9 w-full items-center justify-center gap-1 rounded-lg bg-base text-[13px] font-semibold text-primary"
        >
          {open ? "접기" : "자세히 보기 · 이유 · 변동폭 · 최근 성적"}
          <span aria-hidden className={`text-[11px] text-secondary transition-transform ${open ? "rotate-180" : ""}`}>
            ▾
          </span>
        </button>
      )}
      {(full || open) && (
        <>
          {e?.odds && <p className="mt-2.5 text-secondary">{plain(e.odds)}</p>}

          {/* 판단 근거 */}
          {reasons.length > 0 && (
            <Section title="왜 이렇게 봤나요">
              {intro && <p className="text-primary">{intro}.</p>}
              <ul className="space-y-1">
                {reasons.map((r) => (
                  <li key={r} className="flex gap-1.5 text-primary">
                    <span aria-hidden className="text-secondary">
                      ·
                    </span>
                    <span>{r}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {/* 예상 변동폭 - 방향과 별개 */}
          <Section title="예상 변동폭" note="5거래일 · 오를지 내릴지와는 별개">
            {moves && base ? (
              <>
                <div className="grid grid-cols-2 gap-2">
                  <MoveTile label="오를 때 보통" v={moves.up} price={base.close * (1 + moves.up)} cls="text-up" />
                  <MoveTile label="내릴 때 보통" v={moves.down} price={base.close * (1 + moves.down)} cls="text-down" />
                </div>
                <p className="mt-1.5 text-[12px]">{won(base.close)}원 기준 · 이 종목의 최근 20일 움직임으로 계산한 보통 폭이에요.</p>
              </>
            ) : (
              <p>변동폭을 계산할 시세가 부족해요.</p>
            )}
          </Section>

          {/* 최근 ML 성적 - 이 종목이 아니라 ML이 최근 같은 등급으로 고른 종목들 ('이 종목 결과 아님'이 무슨 뜻인지 모르겠다, 2026-12-16) */}
          <Section title="최근 ML 성적">
            <p className="mb-1.5 text-[12px]">
              이 종목 얘기가 아니라, 최근 ML이 {g === 1 ? "‘상위’로" : g === -1 ? "‘주의’로" : "상위·주의로"} 고른 종목들이 5거래일 뒤 실제로 어땠는지예요.
            </p>
            <p className={`rounded-lg bg-base px-3 py-2 ${e?.recent ? "text-primary" : ""}`}>
              {e?.recent ? plain(e.recent) : "아직 5거래일이 지나 결과가 확인된 예측이 적어서 보여 드릴 수 없어요."}
            </p>
          </Section>
        </>
      )}

      <p className="mt-3 text-[12px] text-secondary">과거 자료로 계산한 참고용 전망이에요. 장 전체가 크게 움직이면 빗나갈 수 있어요. 투자 판단은 직접 해 주세요.</p>
    </>
  );
}

function GradeChip({ g }: { g: 1 | -1 | 0 }) {
  if (g === 0) return <span className="shrink-0 rounded-lg bg-fill px-2 py-1 text-[13px] font-bold text-primary">보통</span>;
  const t = ML_TONE[g];
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[13px] font-bold ${t.chip}`}>
      <span aria-hidden className="text-[11px]">
        {t.icon}
      </span>
      {t.label}
    </span>
  );
}

/** 주의 · 보통 · 상위 세 칸 중 지금 등급만 칠함 */
function Scale({ g }: { g: 1 | -1 | 0 }) {
  const steps = [
    { v: -1, label: "주의", sub: "하위 10%" },
    { v: 0, label: "보통", sub: "가운데 80%" },
    { v: 1, label: "상위", sub: "상위 10%" },
  ] as const;
  return (
    <div className="mt-2.5">
      <div className="grid grid-cols-3 gap-1 rounded-xl bg-base p-1" role="img" aria-label={`ML 등급 ${steps.find((s) => s.v === g)!.label}`}>
        {steps.map((s) => {
          const on = s.v === g;
          const cls = !on ? "text-secondary" : s.v === 0 ? "bg-fill text-primary" : ML_TONE[s.v].chip;
          return (
            <div key={s.v} className={`rounded-lg py-1.5 text-center ${cls}`}>
              <div className={`text-[13px] ${on ? "font-bold" : "font-medium"}`}>{s.label}</div>
              <div className="text-[10.5px] opacity-80">{s.sub}</div>
            </div>
          );
        })}
      </div>
      <p className="mt-1 text-[11.5px]">그날 거래대금 10억 원 이상 종목끼리 점수를 비교해 나눠요.</p>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <div className="mt-3 border-t border-subtle pt-3">
      <div className="mb-1.5 flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-[13.5px] font-semibold text-primary">{title}</span>
        {note && <span className="text-[11.5px]">{note}</span>}
      </div>
      {children}
    </div>
  );
}

function MoveTile({ label, v, price, cls }: { label: string; v: number; price: number; cls: string }) {
  return (
    <div className="rounded-lg bg-base px-3 py-2">
      <div className="text-[12px]">{label}</div>
      <div className={`tabular text-[17px] font-bold ${cls}`}>{pct(v)}</div>
      <div className="tabular text-[12px] text-primary">{won(price)}원</div>
    </div>
  );
}

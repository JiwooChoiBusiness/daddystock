// 전략 검증: 같은 기간 '그냥 들고 있었을 때'와 비교 문장 (2026-12-16). 서버 답 글과 화면 카드가 같이 씀 - 의존성 없는 순수 함수
type Compare = { stocks: number; strategyAvgPct: number; holdAvgPct: number; beatHold: number } | null;

/** 전략 평균 - 그냥 보유 평균 (%p, 소수 둘째 자리) */
export const holdDiff = (c: NonNullable<Compare>) => Math.round((c.strategyAvgPct - c.holdAvgPct) * 100) / 100;

/** 한 줄 결론: 0.1%p 안쪽이면 비슷 */
export function holdVerdict(c: NonNullable<Compare>): string {
  const d = holdDiff(c);
  if (Math.abs(d) < 0.1) return "이 기간엔 전략대로 한 것과 그냥 들고 있던 것이 비슷했어요.";
  return d > 0 ? "이 기간엔 전략대로 한 쪽이 평균 " + d + "%p 더 나았어요." : "이 기간엔 그냥 들고 있던 쪽이 평균 " + Math.abs(d) + "%p 더 나았어요.";
}

/** 답 글용 두 줄. 비교할 종목이 없으면 [] */
export function holdComparisonLines(r: { compare: Compare }): string[] {
  const c = r.compare;
  if (!c) return [];
  const sign = (v: number) => (v > 0 ? "+" : "") + v + "%";
  return [
    "그냥 들고 있었을 때와 비교 (같은 기간, 거래가 있었던 " + c.stocks + "종목 평균): 전략대로 " + sign(c.strategyAvgPct) + " (비용 반영) · 그냥 보유 " + sign(c.holdAvgPct) +
      " · 전략이 더 나은 종목 " + c.beatHold + "개 (" + Math.round((c.beatHold / c.stocks) * 100) + "%)",
    holdVerdict(c),
  ];
}

type Open = { count: number; avgRetPct: number; longestDays: number; worst: { name: string; entryDd: string; entry: number; lastClose: number; retPct: number; days: number }[] };
const ymd = (dd: string) => (/^\d{8}$/.test(dd) ? `${dd.slice(0, 4)}.${Number(dd.slice(4, 6))}.${Number(dd.slice(6))}` : dd);
const won = (v: number) => Math.round(v).toLocaleString("ko-KR") + "원";
const signed = (v: number) => (v > 0 ? "+" : "") + v + "%";

/** 아직 팔지 못한 거래 한 건 문장 */
export const openTradeLine = (o: Open["worst"][number]) =>
  `${o.name}: ${ymd(o.entryDd)} ${won(o.entry)}에 사서 지금 ${won(o.lastClose)} (${signed(o.retPct)}, ${o.days}거래일째)`;

/**
 * 답 글용: 아직 팔지 못하고 들고 있는 거래 (2026-12-16 "9승인데 왜 -22.86%?" — 승률엔 빠지고 '전략대로'엔 들어가는데 답에 안 보였음).
 * 없으면 []
 */
export function openPositionLines(r: { open?: Open }): string[] {
  const o = r.open;
  if (!o?.count) return [];
  return [
    "아직 팔지 못하고 들고 있는 거래 " + o.count + "건" + (o.count > 1 ? " (마지막 종가 기준 평균 " + signed(o.avgRetPct) + ")" : "") +
      " - 위 승률·거래당 평균엔 빠져 있고, 아래 '전략대로'엔 마지막 종가로 들어가요.",
    ...o.worst.map(w => "· " + openTradeLine(w)),
    ...(o.count > o.worst.length ? ["· 그 밖에 " + (o.count - o.worst.length) + "건"] : []),
  ];
}

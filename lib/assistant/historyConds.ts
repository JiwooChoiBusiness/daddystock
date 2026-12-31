// 만능 검색(screen_stocks)의 '이력 조건' — 종목별 최근 일봉(시가·고가·저가·종가·거래량)과 투자자별 순매수로 계산하는 순수 함수.
// 아버지 질문 기록(2026-12-07~09)에서 나온 것: 이평선 교차·방향 전환, N일 하락 후 반등, N일 최저·최고, 봉 모양,
// 거래량 배수 범위·연속 감소, 투자자 순매수 금액(동시), 앞 N일 연속 하락 후 오늘.
// 가격은 등락률을 이어 곱한 수정주가로 (액면분할에도 안전), 시가·고가·저가는 그날 수정 비율을 곱한다.
import type { KrxDailyRow } from "@/lib/krx/openapi";
import type { FlowSnapshot } from "@/lib/krx/flows";

export interface HistArgs {
  maCross?: "golden" | "dead";
  maFast?: number; // 2~120일 (기본 5) — 2026-12-11 아버지 '5일 10일 골든크로스'가 5·20으로 바뀌어 계산되던 것 고침
  maSlow?: number; // 2~120일, 단기선보다 길게 (기본 20)
  crossWithinDays?: number; // 오늘 포함 최근 며칠 안 (기본 1 = 오늘)
  maTurn?: "up" | "down"; // 이평선이 고개를 듦·꺾임
  maTurnPeriod?: number; // 2~120일 (기본 20)
  priorDays?: number; // 오늘 전 N거래일 (어제까지)
  minPriorReturnPct?: number;
  maxPriorReturnPct?: number;
  priorDownStreak?: number; // 어제까지 N일 이상 연속 하락
  priorUpStreak?: number;
  lowestInDays?: number; // 오늘 장중 저가가 최근 N일 중 최저
  highestInDays?: number;
  candle?: "bullish" | "bearish"; // 오늘 양봉·음봉 (시가 대비 종가)
  prevCandle?: "bullish" | "bearish"; // 어제 양봉·음봉
  minBodyPct?: number; // 몸통 크기(전날 종가 대비 %, 절댓값)
  minUpperWickPct?: number; // 윗꼬리 (고가 − 몸통 위) / 전날 종가 %
  minLowerWickPct?: number;
  // 2026-12-27~29 아버지: "윗꼬리 1% 이내", "고가에서 3% 이내로 하락" — 안쪽으로 거는 조건이 없어 빼거나 '3% 이상 낮음'으로 거꾸로 찾음 (19개)
  maxUpperWickPct?: number;
  maxLowerWickPct?: number;
  // 2026-12-10 아버지 질문에서: "시가대비 5% 하락한 저가", "고가에서 5% 하락", "아랫꼬리가 몸통보다 3배"
  maxLowVsOpenPct?: number; // 장중 저가가 시가보다 N% 이상 낮았음 (음수, 예: -5)
  maxCloseVsHighPct?: number; // 종가가 장중 고가보다 N% 이상 낮음 (음수)
  minCloseVsHighPct?: number; // 종가가 장중 고가에서 N% 이내 (음수, -3 = 3% 안쪽)
  // 2026-12-22·23 아버지: "오늘 저가 보다 5%이상 종가", "오늘 저점에서 10% 오른" — 그날 저가와 비교하는 조건이 없어 2일·20일 최저가로 찾던 것 (44 → 77, 40 → 1,649종목)
  minCloseVsLowPct?: number; // 종가가 그날 장중 저가보다 N% 이상 높음
  maxCloseVsLowPct?: number;
  minLowerWickToBody?: number; // 아랫꼬리 길이 ÷ 몸통 길이 N배 이상 (망치형)
  minUpperWickToBody?: number;
  // 2026-12-26 아버지: '망치형캔들'에 윗꼬리가 긴 봉까지 646종목 — 망치형은 윗꼬리가 짧아야 함(몸통의 절반 이하), 역망치형은 아랫꼬리가
  maxUpperWickToBody?: number;
  maxLowerWickToBody?: number;
  // 2026-12-26 아버지: '전일종가보다 5%하락 하고 5%오른종목' — 장중에 전일 종가보다 5% 넘게 빠졌던 종목을 거르는 조건이 없어 빼고 찾음 (83 → 7)
  maxLowVsPrevPct?: number; // 장중 저가가 전일 종가보다 N% 이상 낮음 (음수)
  minHighVsPrevPct?: number; // 장중 고가가 전일 종가보다 N% 이상 높음
  // 2026-12-28 아버지: "최근 5거래일 중 고가와 저가의 폭이 작은 종목"
  rangeDays?: number; // 오늘 포함 최근 N거래일 (1~60, 기본 5)
  minRangePct?: number; // (그 기간 최고가 ÷ 최저가 − 1) × 100
  maxRangePct?: number;
  minGapPct?: number; // 시가 갭 (전날 종가 대비 %)
  maxGapPct?: number;
  volumeBasis?: "volume" | "value"; // 배수 기준: 거래량 / 거래대금 (기본 거래대금)
  minVolRatio?: number; // 오늘 / 직전 20일 평균
  maxVolRatio?: number;
  volumeDownDays?: number; // 거래량이 N일 연속 줄어듦 (오늘까지)
  volumeUpDays?: number;
  netDays?: number; // 순매수 금액 합 기간 (기본 1 = 오늘)
  minForeignNetEok?: number;
  minInstNetEok?: number;
  minIndividualNetEok?: number;
  minForeignInstNetEok?: number; // 외국인+기관 합
  maxForeignNetEok?: number; // 순매도 (음수로)
  maxInstNetEok?: number;
  maxIndividualNetEok?: number;
  // 2026-12-11 아버지 질문에서: "저점에서 10% 상승", "저점부터 5일", "최저점 이후 양봉", "고점에서 20% 빠진"
  lowDays?: number; // 저점을 찾을 기간: 오늘 포함 최근 N거래일 (기본 20)
  minFromLowPct?: number; // 오늘 종가가 그 기간 최저가(장중 저가)보다 N% 이상 위
  maxFromLowPct?: number;
  minLowDaysAgo?: number; // 그 최저가가 며칠 전이었나 (0 = 오늘, 1 = 어제)
  maxLowDaysAgo?: number;
  highDays?: number; // 고점 기간 (기본 20)
  minFromHighPct?: number; // 오늘 종가가 기간 최고가(장중 고가) 대비 % (0 이하)
  maxFromHighPct?: number; // "고점에서 20% 이상 빠진" → -20
  // 봉 순서: "음봉 음봉 양봉", "음봉 음봉 음봉 양봉도지", "2일 하락 후 2일 연속 5~10% 상승", "장악형"
  candleSeq?: string; // 오래된 → 오늘: 양(종가>시가) 음(종가<시가) 도(도지: 몸통이 그날 고가−저가의 15% 이하) *(아무거나)
  seqPcts?: (number | null)[]; // candleSeq 봉마다 그날 등락 최소 폭 % (양수, 안 말한 봉은 null): "15%양봉 음봉 음봉" → [15, null, null]. 음봉이면 −N% 이하
  seqBreaksFirst?: boolean; // candleSeq 마지막 봉 종가가 첫 봉 몸통 위(시가·종가 중 큰 값)를 넘음
  changeSeq?: string; // 오래된 → 오늘: 상(전날보다 오름) 하(내림) *(아무거나)
  seqUpMinPct?: number; // changeSeq '상' 날마다 등락률 N% 이상
  seqUpMaxPct?: number;
  seqDownMinPct?: number; // '하' 날마다 N% 이상 하락 (양수, 3 → −3% 이하)
  engulfing?: "bullish" | "bearish"; // 장악형: 오늘 몸통이 어제 몸통을 완전히 덮음 (상승 = 어제 음봉 → 오늘 양봉)
  // 2026-12-12 아버지 질문에서: "6개월 동안 우상향", "100일 이전부터 우상향" — 기간 수익률만으론 크게 출렁이다 오른 종목이 섞임
  trend?: "up" | "down"; // 꾸준히 오름(우상향) / 내림(우하향): 로그 종가의 직선 추세가 그 방향이고 추세선에 잘 붙음
  trendDays?: number; // 오늘 포함 최근 N거래일 (10~125, 기본 60) — maxDrawdownPct 도 이 기간
  minTrendFit?: number; // 꾸준함(추세선 적합도 R² × 100) 최소 (기본 70)
  maxDrawdownPct?: number; // 그 기간 고점 대비 가장 크게 빠진 폭 N% 이하 (양수, '큰 하락 없이')
  maAligned?: "bull" | "bear"; // 이평선 정배열(종가 > 5일 > 20일 > 60일 > 120일) / 역배열
  // 2026-12-14 아버지 기록에서: "12일 하락 후 2일 전부터 상승", "5,20,60일선 교차"(3번), "5일선이 9일선보다 20% 아래",
  // "망치양봉 이후 양봉", "FVG"(2번), "5개월 동안 저점이 10~50% 상승"(저점 자체가 올라감)
  priorEndDaysAgo?: number; // 앞 구간(priorDays)이 끝나는 날: 1 = 어제(기본), M = M거래일 전 — 'N일 하락 후 M일 상승'
  maCrossList?: number[]; // 이평선 여러 개 차례로 교차: [5, 20, 60] → 5×20, 20×60 모두 crossWithinDays 안에 같은 방향으로
  maGapFast?: number; // 이평선 간격: 1 = 종가, 2~120 = 그 이평선
  maGapSlow?: number;
  minMaGapPct?: number; // (빠른 선 ÷ 느린 선 − 1) × 100
  maxMaGapPct?: number;
  prevMinLowerWickToBody?: number; // 어제 아랫꼬리 ÷ 몸통 N배 이상 (어제 망치형)
  prevMinUpperWickToBody?: number;
  prevMaxUpperWickToBody?: number;
  prevMaxLowerWickToBody?: number;
  fvg?: "bullish" | "bearish"; // FVG: 봉 3개 중 첫 봉 고가 < 셋째 봉 저가 (상승) / 첫 봉 저가 > 셋째 봉 고가 (하락)
  fvgDays?: number; // 셋째 봉이 오늘 포함 최근 N거래일 안 (기본 3)
  fvgFilledOk?: boolean; // true면 그 뒤에 갭을 메웠어도 됨 (기본: 아직 안 메운 것만)
  minFvgPct?: number; // 갭 크기 최소 %
  lowRiseDays?: number; // 저점 상승: 비교할 전체 기간 (오늘 포함 최근 N거래일, 30~125, 기본 105 ≈ 5개월)
  lowRiseRecent?: number; // 그중 '최근 저점'을 볼 기간 (5~60, 기본 20) — 나머지 앞 기간의 저점과 비교
  minLowRisePct?: number; // (최근 저점 ÷ 앞 기간 저점 − 1) × 100
  maxLowRisePct?: number;
}

export const HIST_KEYS: (keyof HistArgs)[] = [
  "maCross", "maTurn", "priorDays", "minPriorReturnPct", "maxPriorReturnPct", "priorDownStreak", "priorUpStreak", "lowestInDays", "highestInDays",
  "candle", "prevCandle", "minBodyPct", "minUpperWickPct", "minLowerWickPct", "maxUpperWickPct", "maxLowerWickPct", "maxLowVsOpenPct", "maxCloseVsHighPct", "minCloseVsHighPct", "minCloseVsLowPct", "maxCloseVsLowPct", "minLowerWickToBody", "minUpperWickToBody",
  "minRangePct", "maxRangePct", "maxUpperWickToBody", "maxLowerWickToBody", "maxLowVsPrevPct", "minHighVsPrevPct",
  "minGapPct", "maxGapPct", "minVolRatio", "maxVolRatio",
  "volumeDownDays", "volumeUpDays",
  "minFromLowPct", "maxFromLowPct", "minLowDaysAgo", "maxLowDaysAgo", "minFromHighPct", "maxFromHighPct",
  "candleSeq", "changeSeq", "engulfing",
  "trend", "maxDrawdownPct", "maAligned",
  "maCrossList", "minMaGapPct", "maxMaGapPct", "prevMinLowerWickToBody", "prevMinUpperWickToBody", "prevMaxUpperWickToBody", "prevMaxLowerWickToBody", "fvg", "minLowRisePct", "maxLowRisePct",
];
export const FLOW_KEYS: (keyof HistArgs)[] = ["minForeignNetEok", "minInstNetEok", "minIndividualNetEok", "minForeignInstNetEok", "maxForeignNetEok", "maxInstNetEok", "maxIndividualNetEok"];

export const needsHistory = (a: HistArgs) => HIST_KEYS.some((k) => a[k] != null);

/** 하루(와 전날)만 보면 되는 조건 — 이것뿐이면 갓 상장한 종목도 계산되므로 '25거래일 자료가 모자라 빠졌다'고 하지 않음 (2026-12-23) */
const ONE_DAY_KEYS = new Set<keyof HistArgs>(["candle", "minBodyPct", "minUpperWickPct", "minLowerWickPct", "maxUpperWickPct", "maxLowerWickPct", "maxLowVsOpenPct", "maxCloseVsHighPct", "minCloseVsHighPct", "minCloseVsLowPct", "maxCloseVsLowPct",
  "minLowerWickToBody", "minUpperWickToBody", "maxUpperWickToBody", "maxLowerWickToBody", "maxLowVsPrevPct", "minHighVsPrevPct", "minGapPct", "maxGapPct"]);
export const oneDayOnly = (a: HistArgs) => HIST_KEYS.every((k) => a[k] == null || ONE_DAY_KEYS.has(k));
export const needsFlows = (a: HistArgs) => FLOW_KEYS.some((k) => a[k] != null);

/** 필요한 일수 (이평선·평균 계산 여유 포함) */
export function historyDaysNeeded(a: HistArgs): number {
  let n = 25;
  if (a.maCross) n = Math.max(n, maPair(a.maFast, a.maSlow)[1] + (a.crossWithinDays ?? 1) + 2);
  const chain = maChain(a.maCrossList);
  if (chain) n = Math.max(n, chain[chain.length - 1] + clampN(a.crossWithinDays, 5, 1, 10) + 2);
  if (hasGapCond(a)) n = Math.max(n, gapPair(a.maGapFast, a.maGapSlow)[1] + 2);
  if (a.fvg) n = Math.max(n, clampN(a.fvgDays, 3, 1, 20) + 4);
  if (hasLowRise(a)) n = Math.max(n, clampN(a.lowRiseDays, 105, 30, 125) + 1);
  if (a.maTurn) n = Math.max(n, (maPeriod(a.maTurnPeriod) ?? 20) + 3);
  if (a.priorDays) n = Math.max(n, a.priorDays + clampN(a.priorEndDaysAgo, 1, 1, 20) + 2);
  const streak = Math.max(Number(a.priorDownStreak) || 0, Number(a.priorUpStreak) || 0);
  if (streak) n = Math.max(n, Math.min(20, streak) + clampN(a.priorEndDaysAgo, 1, 1, 20) + 2);
  if (a.lowestInDays) n = Math.max(n, a.lowestInDays + 1);
  if (a.highestInDays) n = Math.max(n, a.highestInDays + 1);
  if (hasLowCond(a)) n = Math.max(n, clampN(a.lowDays, 20, 2, 120) + 1);
  if (hasHighCond(a)) n = Math.max(n, clampN(a.highDays, 20, 2, 120) + 1);
  if (hasRangeCond(a)) n = Math.max(n, clampN(a.rangeDays, 5, 1, 60) + 1);
  if (a.candleSeq) n = Math.max(n, a.candleSeq.length + 2);
  if (a.changeSeq) n = Math.max(n, a.changeSeq.length + 2);
  if (a.trend || a.maxDrawdownPct != null) n = Math.max(n, clampN(a.trendDays, 60, 10, 125) + 1);
  if (a.maAligned) n = Math.max(n, 122);
  return Math.min(130, n);
}

const clampN = (v: unknown, d: number, lo: number, hi: number) => {
  const x = Math.round(Number(v));
  return Number.isFinite(x) && x > 0 ? Math.min(hi, Math.max(lo, x)) : d;
};
const hasLowCond = (a: HistArgs) => a.minFromLowPct != null || a.maxFromLowPct != null || a.minLowDaysAgo != null || a.maxLowDaysAgo != null;
const hasHighCond = (a: HistArgs) => a.minFromHighPct != null || a.maxFromHighPct != null;
const hasRangeCond = (a: HistArgs) => a.minRangePct != null || a.maxRangePct != null;
const hasGapCond = (a: HistArgs) => a.minMaGapPct != null || a.maxMaGapPct != null;
const hasLowRise = (a: HistArgs) => a.minLowRisePct != null || a.maxLowRisePct != null;

/** 차례로 교차할 이평선들: 2~120일, 짧은 것부터, 중복 없이 2~4개. 아니면 null */
export function maChain(v: unknown): number[] | null {
  if (!Array.isArray(v)) return null;
  const xs = [...new Set(v.map((x) => maPeriod(x)).filter((x): x is number => x != null))].sort((a, b) => a - b).slice(0, 4);
  return xs.length >= 2 ? xs : null;
}
/** 이평선 간격 두 선: 1 = 종가. 빠른 선이 더 짧게 (기본 종가·20일) */
export function gapPair(fast: unknown, slow: unknown): [number, number] {
  const p = (v: unknown, d: number) => (Number(v) === 1 ? 1 : maPeriod(v) ?? d);
  const f = p(fast, 1);
  const s = p(slow, 20);
  return f < s ? [f, s] : f > s ? [s, f] : [1, s === 1 ? 20 : s]; // 같은 선이면 종가와 비교
}

/** 로그 종가에 직선을 맞춘 기울기(하루 %)와 R² (0~1, 1이면 직선에 딱 붙어 움직임) */
export function trendFit(closes: number[]): { slope: number; r2: number } {
  const y = closes.filter((v) => v > 0).map(Math.log);
  const n = y.length;
  if (n < 3) return { slope: 0, r2: 0 };
  const mx = (n - 1) / 2;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (i - mx) * (y[i] - my);
    sxx += (i - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  const slope = sxy / sxx;
  return { slope: (Math.exp(slope) - 1) * 100, r2: syy > 0 ? (sxy * sxy) / (sxx * syy) : 0 };
}

/** 기간 안에서 고점 대비 가장 크게 빠진 폭 % (양수) */
export function maxDrawdown(closes: number[]): number {
  let peak = -Infinity, dd = 0;
  for (const v of closes) {
    if (!(v > 0)) continue;
    peak = Math.max(peak, v);
    dd = Math.max(dd, (1 - v / peak) * 100);
  }
  return dd;
}

/** 봉 순서 글 정리: "음봉 음봉 양봉" → "음음양". 양·음·도·* 말고는 null */
export function normSeq(v: unknown, chars: string): string | null {
  if (typeof v !== "string") return null;
  const t = v.replace(/봉|일|[\s,·→>\-]/g, "").replace(/\?/g, "*");
  return t.length >= 2 && t.length <= 10 && [...t].every((c) => chars.includes(c)) ? t : null;
}

/** 봉마다 %: "15,*,*" 또는 [15, null, null] → [15, null, null]. 봉 수가 다르거나 숫자가 하나도 없으면 null */
export function normSeqPcts(v: unknown, len: number): (number | null)[] | null {
  const parts = Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : null;
  if (!parts || parts.length !== len) return null;
  const out = parts.map((x) => {
    const n = Math.abs(parseFloat(String(x ?? "")));
    return Number.isFinite(n) && n > 0 ? n : null;
  });
  return out.some((x) => x != null) ? out : null;
}

/** 이평선 기간 2~120일 (그 밖이면 null) */
export function maPeriod(v: unknown): number | null {
  const x = Math.round(Number(v));
  return Number.isFinite(x) && x >= 2 && x <= 120 ? x : null;
}

/** 교차 두 선 [단기, 장기] — 거꾸로 주면 바꾸고, 같으면 장기를 다음 표준 기간으로 */
export function maPair(fast: unknown, slow: unknown): [number, number] {
  let f = maPeriod(fast) ?? 5;
  let sl = maPeriod(slow) ?? (f >= 20 ? 60 : 20);
  if (sl < f) [f, sl] = [sl, f];
  if (sl === f) sl = f < 20 ? 20 : f < 60 ? 60 : 120;
  if (sl === f) f = 60;
  return [f, sl];
}

interface Series {
  A: number[]; // 수정 종가
  o: number[];
  h: number[];
  l: number[];
  chg: number[];
  vol: number[];
  tv: number[];
}

/** 종목별 시리즈 (최근부터 거꾸로, 빠진 날에서 멈춤 → 오래된 → 최근) */
export function buildSeries(days: { rows: KrxDailyRow[] }[], codes: Set<string>): Map<string, Series> {
  const maps = days.map((d) => new Map(d.rows.map((r) => [r.code, r])));
  const out = new Map<string, Series>();
  for (const code of codes) {
    const rows: KrxDailyRow[] = [];
    for (let i = maps.length - 1; i >= 0; i--) {
      const r = maps[i].get(code);
      if (!r || !r.close) break;
      rows.push(r);
    }
    rows.reverse();
    const n = rows.length;
    if (!n) continue;
    const A = new Array<number>(n);
    A[n - 1] = rows[n - 1].close;
    for (let i = n - 1; i > 0; i--) A[i - 1] = A[i] / (1 + (rows[i].changePct || 0) / 100);
    // 종가와 같은 값(시가=종가 등)은 보정 종가를 그대로 — 곱셈 오차로 시가=종가 봉이 양봉·음봉이 되던 것 (2026-12-12 검토)
    const adj = (v: number | undefined, i: number) => (!v || v <= 0 || v === rows[i].close ? A[i] : v * (A[i] / rows[i].close));
    out.set(code, {
      A,
      o: rows.map((r, i) => adj(r.open, i)),
      h: rows.map((r, i) => adj(r.high, i)),
      l: rows.map((r, i) => adj(r.low, i)),
      chg: rows.map((r) => r.changePct || 0),
      vol: rows.map((r) => r.volume ?? 0),
      tv: rows.map((r) => r.tradeValue ?? 0),
    });
  }
  return out;
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const ma = (A: number[], k: number, t: number) => (t - k + 1 >= 0 ? mean(A.slice(t - k + 1, t + 1)) : NaN);
const r1 = (v: number) => Math.round(v * 10) / 10;
const range = (lo?: number, hi?: number) => (lo != null && hi != null ? `${lo}%~${hi}%` : lo != null ? `${lo}% 이상` : `${hi}% 이하`);

/** 등락률을 이어 곱한 수정 종가 (액면분할·병합에도 안전) — 마지막 값 = 마지막 종가 */
export function adjustedCloses(closes: number[], changePcts: number[]): number[] {
  const n = closes.length;
  if (!n) return [];
  const A = new Array<number>(n);
  A[n - 1] = closes[n - 1];
  for (let i = n - 1; i > 0; i--) A[i - 1] = A[i] / (1 + (changePcts[i] || 0) / 100);
  return A;
}

export interface HistResult {
  keep: Set<string>;
  conds: string[];
  /** 표에 덧붙일 값 (열 이름 → 종목별 값) */
  extra: Map<string, Map<string, number>>;
}

export function applyHistory(series: Map<string, Series>, a: HistArgs): HistResult {
  const conds: string[] = [];
  const extra = new Map<string, Map<string, number>>();
  const col = (name: string) => {
    if (!extra.has(name)) extra.set(name, new Map());
    return extra.get(name)!;
  };
  const tests: ((s: Series, code: string) => boolean)[] = [];

  /** f일선이 sl일선을 최근 w일 안(오늘 포함)에 그 방향으로 뚫었나 */
  const crossed = (s: Series, f: number, sl: number, w: number, golden: boolean) => {
    const t = s.A.length - 1;
    for (let k = 0; k < w; k++) {
      const x = t - k;
      const d0 = ma(s.A, f, x - 1) - ma(s.A, sl, x - 1);
      const d1 = ma(s.A, f, x) - ma(s.A, sl, x);
      if (!Number.isFinite(d0) || !Number.isFinite(d1)) return false;
      if (golden ? d0 <= 0 && d1 > 0 : d0 >= 0 && d1 < 0) return true;
    }
    return false;
  };
  const chain = maChain(a.maCrossList);
  if (chain) {
    // 이평선 여러 개 차례로 교차 (2026-12-14 '5,20,60일선 교차' 3번): 오늘 5 > 20 > 60 차례로 놓였고(데드는 반대), 그렇게 만든 교차 중 하나가 최근 w일 안.
    // 반등 뒤 5×20과 20×60 교차는 보통 10~15거래일 떨어져 있어 '모두 w일 안'은 거의 없음 — 마지막 교차가 최근이면 '차례로 올라선 때'
    const w = clampN(a.crossWithinDays, 5, 1, 10);
    const golden = a.maCross !== "dead";
    tests.push((s) => {
      const t = s.A.length - 1;
      const m = chain.map((k) => ma(s.A, k, t));
      if (!m.every(Number.isFinite)) return false;
      for (let i = 1; i < m.length; i++) if (golden ? !(m[i - 1] > m[i]) : !(m[i - 1] < m[i])) return false;
      return chain.some((f, i) => i < chain.length - 1 && crossed(s, f, chain[i + 1], w, golden));
    });
    const order = chain.map((k) => `${k}일선`).join(golden ? " > " : " < ");
    conds.push(`${order} 차례로 ${golden ? "올라섬" : "내려섬"} — 그 교차(${golden ? "골든" : "데드"}크로스) 중 마지막이 ${w === 1 ? "오늘" : `최근 ${w}거래일 안`}`);
  } else if (a.maCross) {
    const [f, sl] = maPair(a.maFast, a.maSlow);
    const w = Math.min(10, Math.max(1, Math.round(Number(a.crossWithinDays) || 1)));
    const golden = a.maCross === "golden";
    tests.push((s) => crossed(s, f, sl, w, golden));
    conds.push(`${w === 1 ? "오늘" : `최근 ${w}일 안`} ${f}일선이 ${sl}일선을 ${golden ? "위로 뚫음(골든크로스)" : "아래로 뚫음(데드크로스)"}`);
  }
  if (hasGapCond(a)) {
    // 이평선 간격 (2026-12-14 '9이평선 아래로 5이평선이 -20%') — 빠른 선 1이면 종가 (이격도)
    const [f, sl] = gapPair(a.maGapFast, a.maGapSlow);
    const c = col(`${f === 1 ? "종가" : `${f}일선`}/${sl}일선%`);
    tests.push((s, code) => {
      const t = s.A.length - 1;
      const x = f === 1 ? s.A[t] : ma(s.A, f, t);
      const y = ma(s.A, sl, t);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !(y > 0)) return false;
      const g = (x / y - 1) * 100;
      c.set(code, r1(g));
      return (a.minMaGapPct == null || g >= a.minMaGapPct) && (a.maxMaGapPct == null || g <= a.maxMaGapPct);
    });
    conds.push(`오늘 ${f === 1 ? "종가가" : `${f}일선이`} ${sl}일선보다 ${range(a.minMaGapPct, a.maxMaGapPct)}`);
  }
  if (a.maTurn) {
    const k = maPeriod(a.maTurnPeriod) ?? 20;
    const up = a.maTurn === "up";
    tests.push((s) => {
      const t = s.A.length - 1;
      const m0 = ma(s.A, k, t - 2), m1 = ma(s.A, k, t - 1), m2 = ma(s.A, k, t);
      if (![m0, m1, m2].every(Number.isFinite)) return false;
      return up ? m1 <= m0 && m2 > m1 : m1 >= m0 && m2 < m1;
    });
    conds.push(`${k}일선이 오늘 ${up ? "내리다 고개를 듦(저점에서 반등)" : "오르다 꺾임"}`);
  }
  if (a.priorDays && (a.minPriorReturnPct != null || a.maxPriorReturnPct != null)) {
    const n = Math.min(120, Math.max(1, Math.round(a.priorDays)));
    // 앞 구간 끝: 1 = 어제(기본). 'N일 하락 후 M일 상승'이면 M거래일 전에서 끝나 뒤의 상승 M일과 겹치지 않게 (2026-12-14 기록)
    const e = clampN(a.priorEndDaysAgo, 1, 1, 20);
    const col1 = col(`앞${n}일%`);
    tests.push((s, code) => {
      const t = s.A.length - 1;
      if (t - e - n < 0) return false;
      const r = (s.A[t - e] / s.A[t - e - n] - 1) * 100;
      col1.set(code, r1(r));
      return (a.minPriorReturnPct == null || r >= a.minPriorReturnPct) && (a.maxPriorReturnPct == null || r <= a.maxPriorReturnPct);
    });
    conds.push(`${e === 1 ? "어제까지" : `${e}거래일 전까지`} ${n}거래일 등락 ${range(a.minPriorReturnPct, a.maxPriorReturnPct)}`);
  }
  for (const [key, down] of [["priorDownStreak", true], ["priorUpStreak", false]] as const) {
    const v = a[key];
    if (!v) continue;
    const n = Math.min(20, Math.max(1, Math.round(v)));
    // 연속이 끝나는 날: 1 = 어제(기본). '5일 하락 후 양봉 양봉'이면 이틀 전 (2026-12-26 아버지: 어제까지 하락으로 봐서 1종목 — 실제 10)
    const e = clampN(a.priorEndDaysAgo, 1, 1, 20);
    tests.push((s) => {
      const t = s.A.length - 1;
      let c = 0;
      for (let i = t - e; i >= 1 && (down ? s.chg[i] < 0 : s.chg[i] > 0); i--) c++;
      return c >= n;
    });
    conds.push(`${e === 1 ? "어제까지" : `${e}거래일 전까지`} ${n}일 이상 연속 ${down ? "하락" : "상승"}`);
  }
  if (a.lowestInDays) {
    const n = Math.min(120, Math.max(2, Math.round(a.lowestInDays)));
    tests.push((s) => {
      const t = s.l.length - 1;
      return t - n + 1 >= 0 && s.l[t] <= Math.min(...s.l.slice(t - n + 1, t));
    });
    conds.push(`오늘 장중 저가가 최근 ${n}거래일 중 최저`);
  }
  if (a.highestInDays) {
    const n = Math.min(120, Math.max(2, Math.round(a.highestInDays)));
    tests.push((s) => {
      const t = s.h.length - 1;
      return t - n + 1 >= 0 && s.h[t] >= Math.max(...s.h.slice(t - n + 1, t));
    });
    conds.push(`오늘 장중 고가가 최근 ${n}거래일 중 최고`);
  }
  // 봉 모양 (전날 종가 대비 %)
  const shape = (s: Series, t: number) => {
    const prev = s.A[t - 1];
    const o = s.o[t], c = s.A[t], h = s.h[t], l = s.l[t];
    return { body: ((c - o) / prev) * 100, upper: ((h - Math.max(o, c)) / prev) * 100, lower: ((Math.min(o, c) - l) / prev) * 100, gap: (o / prev - 1) * 100 };
  };
  if (a.candle) {
    tests.push((s) => {
      const t = s.A.length - 1;
      return t >= 1 && (a.candle === "bullish" ? s.A[t] > s.o[t] : s.A[t] < s.o[t]);
    });
    conds.push(`오늘 ${a.candle === "bullish" ? "양봉" : "음봉"}`);
  }
  if (a.prevCandle) {
    tests.push((s) => {
      const t = s.A.length - 1;
      return t >= 2 && (a.prevCandle === "bullish" ? s.A[t - 1] > s.o[t - 1] : s.A[t - 1] < s.o[t - 1]);
    });
    conds.push(`어제 ${a.prevCandle === "bullish" ? "양봉" : "음봉"}`);
  }
  const shapeCond = (v: number | undefined, max: number | undefined, label: string, pick: (x: ReturnType<typeof shape>) => number, colName: string) => {
    if (v == null && max == null) return;
    const c = col(colName);
    tests.push((s, code) => {
      const t = s.A.length - 1;
      if (t < 1) return false;
      const x = pick(shape(s, t));
      c.set(code, r1(x));
      return (v == null || x >= v) && (max == null || x <= max + 1e-9);
    });
    conds.push(`${label} ${range(v, max)}`);
  };
  shapeCond(a.minBodyPct, undefined, "오늘 몸통(시가→종가) 크기", (x) => Math.abs(x.body), "몸통%");
  shapeCond(a.minUpperWickPct, a.maxUpperWickPct, "윗꼬리(장중 올랐다 밀린 폭)", (x) => x.upper, "윗꼬리%");
  shapeCond(a.minLowerWickPct, a.maxLowerWickPct, "아랫꼬리(장중 빠졌다 회복한 폭)", (x) => x.lower, "아랫꼬리%");
  // 시가 대비 저가 · 고가 대비 종가 (부호를 잘못 줘도 '그만큼 낮음'으로)
  const dropCond = (v: number | undefined, label: string, colName: string, pick: (s: Series, t: number) => number) => {
    if (v == null || !Number.isFinite(v) || v === 0) return;
    const lim = -Math.abs(v);
    const c = col(colName);
    tests.push((s, code) => {
      const t = s.A.length - 1;
      if (t < 0 || !(s.o[t] > 0) || !(s.h[t] > 0)) return false;
      const x = pick(s, t);
      c.set(code, r1(x));
      return x <= lim;
    });
    conds.push(`${label} ${Math.abs(lim)}% 이상 낮음`);
  };
  dropCond(a.maxLowVsOpenPct, "장중 저가가 시가보다", "시가대비저가%", (s, t) => (s.l[t] / s.o[t] - 1) * 100);
  if (a.minCloseVsHighPct) {
    // 고가에서 N% 이내 (둘 다 있으면 1~3%처럼 그 사이). 부호·순서를 잘못 줘도 폭으로 봄
    const [near, far] = [Math.abs(a.maxCloseVsHighPct ?? 0), Math.abs(a.minCloseVsHighPct)].sort((x, y) => x - y);
    const c = col("고가대비종가%");
    tests.push((s, code) => {
      const t = s.A.length - 1;
      if (t < 0 || !(s.o[t] > 0) || !(s.h[t] > 0)) return false;
      const x = (1 - s.A[t] / s.h[t]) * 100;
      c.set(code, r1(-x));
      return x >= near - 1e-9 && x <= far + 1e-9;
    });
    conds.push(near ? `종가가 장중 고가보다 ${near}~${far}% 낮음` : `종가가 장중 고가에서 ${far}% 이내`);
  } else dropCond(a.maxCloseVsHighPct, "종가가 장중 고가보다", "고가대비종가%", (s, t) => (s.A[t] / s.h[t] - 1) * 100);
  // 전일 종가 대비 장중 저가·고가 (장중에 얼마나 빠졌거나 올랐었나)
  const vsPrev = (v: number | undefined, sign: 1 | -1, label: string, colName: string, pick: (s: Series, t: number) => number) => {
    if (v == null || !Number.isFinite(v) || v === 0) return;
    const lim = sign * Math.abs(v);
    const c = col(colName);
    tests.push((s, code) => {
      const t = s.A.length - 1;
      if (t < 1 || !(s.o[t] > 0) || !(s.l[t] > 0) || !(s.A[t - 1] > 0)) return false;
      const x = (pick(s, t) / s.A[t - 1] - 1) * 100;
      c.set(code, r1(x));
      return sign < 0 ? x <= lim : x >= lim;
    });
    conds.push(`${label} ${Math.abs(lim)}% 이상 ${sign < 0 ? "낮음" : "높음"}`);
  };
  vsPrev(a.maxLowVsPrevPct, -1, "장중 저가가 전일 종가보다", "전일대비저가%", (s, t) => s.l[t]);
  vsPrev(a.minHighVsPrevPct, 1, "장중 고가가 전일 종가보다", "전일대비고가%", (s, t) => s.h[t]);
  if (a.minCloseVsLowPct != null || a.maxCloseVsLowPct != null) {
    const lo = a.minCloseVsLowPct, hi = a.maxCloseVsLowPct;
    const c = col("저가대비종가%");
    tests.push((s, code) => {
      const t = s.A.length - 1;
      if (t < 0 || !(s.o[t] > 0) || !(s.l[t] > 0)) return false;
      const x = (s.A[t] / s.l[t] - 1) * 100;
      c.set(code, r1(x));
      return (lo == null || x >= lo) && (hi == null || x <= hi);
    });
    conds.push(`종가가 그날 장중 저가보다 ${range(lo, hi)} 높음`);
  }
  // 꼬리 ÷ 몸통 배수 (몸통이 거의 없으면 꼬리가 있는 한 통과)
  const ratioCond = (v: number | undefined, which: "lower" | "upper", label: string, colName: string, back = 0) => {
    if (v == null || !(v > 0)) return;
    const c = col(colName);
    tests.push((s, code) => {
      const t = s.A.length - 1 - back;
      if (t < 1) return false;
      const x = shape(s, t);
      const wick = which === "lower" ? x.lower : x.upper;
      const body = Math.abs(x.body);
      const ratio = body < 0.05 ? (wick > 0.3 ? 99 : 0) : wick / body;
      c.set(code, Math.round(Math.min(99, ratio) * 10) / 10);
      return ratio >= v;
    });
    conds.push(`${label}가 몸통의 ${v}배 이상`);
  };
  ratioCond(a.minLowerWickToBody, "lower", "아랫꼬리", "아랫꼬리/몸통");
  ratioCond(a.minUpperWickToBody, "upper", "윗꼬리", "윗꼬리/몸통");
  // 어제 봉 모양 (2026-12-14 '망치양봉 이후 양봉')
  ratioCond(a.prevMinLowerWickToBody, "lower", "어제 아랫꼬리", "어제아랫꼬리/몸통", 1);
  ratioCond(a.prevMinUpperWickToBody, "upper", "어제 윗꼬리", "어제윗꼬리/몸통", 1);
  // 반대쪽 꼬리는 짧아야 (망치형·역망치형). 몸통이 없는 봉(도지)은 몸통의 몇 배인지 잴 수 없어 뺌
  const shortWick = (v: number | undefined, which: "lower" | "upper", label: string, back = 0) => {
    if (v == null || !(v >= 0)) return;
    tests.push((s) => {
      const t = s.A.length - 1 - back;
      if (t < 1) return false;
      const x = shape(s, t);
      const body = Math.abs(x.body);
      return body > 1e-9 && (which === "lower" ? x.lower : x.upper) <= v * body + 1e-9;
    });
    conds.push(`${label}는 몸통의 ${v}배 이하`);
  };
  shortWick(a.maxUpperWickToBody, "upper", "윗꼬리");
  shortWick(a.maxLowerWickToBody, "lower", "아랫꼬리");
  shortWick(a.prevMaxUpperWickToBody, "upper", "어제 윗꼬리", 1);
  shortWick(a.prevMaxLowerWickToBody, "lower", "어제 아랫꼬리", 1);
  if (a.minGapPct != null || a.maxGapPct != null) {
    const c = col("갭%");
    tests.push((s, code) => {
      const t = s.A.length - 1;
      if (t < 1) return false;
      const g = shape(s, t).gap;
      c.set(code, r1(g));
      return (a.minGapPct == null || g >= a.minGapPct) && (a.maxGapPct == null || g <= a.maxGapPct);
    });
    conds.push(`시가 갭 ${range(a.minGapPct, a.maxGapPct)}`);
  }
  if (a.minVolRatio != null || a.maxVolRatio != null) {
    const byVol = a.volumeBasis === "volume";
    const c = col(byVol ? "거래량배수" : "거래대금배수");
    tests.push((s, code) => {
      const x = byVol ? s.vol : s.tv;
      const t = x.length - 1;
      if (t < 10) return false;
      const base = mean(x.slice(Math.max(0, t - 20), t).filter((v) => v > 0));
      if (!(base > 0)) return false;
      const r = x[t] / base;
      c.set(code, r1(r));
      return (a.minVolRatio == null || r >= a.minVolRatio) && (a.maxVolRatio == null || r <= a.maxVolRatio);
    });
    const lo = a.minVolRatio, hi = a.maxVolRatio;
    conds.push(`오늘 ${byVol ? "거래량" : "거래대금"}이 직전 20일 평균의 ${lo != null && hi != null ? `${lo}~${hi}배` : lo != null ? `${lo}배 이상` : `${hi}배 이하`}`);
  }
  for (const [key, down] of [["volumeDownDays", true], ["volumeUpDays", false]] as const) {
    const v = a[key];
    if (!v) continue;
    const n = Math.min(10, Math.max(1, Math.round(v)));
    tests.push((s) => {
      const t = s.vol.length - 1;
      if (t - n < 0) return false;
      for (let i = t; i > t - n; i--) if (down ? !(s.vol[i] < s.vol[i - 1]) : !(s.vol[i] > s.vol[i - 1])) return false;
      return true;
    });
    conds.push(`거래량이 ${n}일 연속 ${down ? "줄어듦" : "늘어남"}`);
  }

  // 저점·고점 대비 (2026-12-11 기록: '저점에서 X% 상승'을 40분에 8번 물으심)
  if (hasLowCond(a)) {
    const n = clampN(a.lowDays, 20, 2, 120);
    const cp = col(`${n}일저점대비%`);
    const cd = col("저점며칠전");
    tests.push((s, code) => {
      const t = s.l.length - 1;
      if (t - n + 1 < 0) return false;
      let lo = Infinity;
      let at = -1;
      for (let i = t - n + 1; i <= t; i++) if (s.l[i] > 0 && s.l[i] < lo) lo = s.l[i];
      // 같은 값이면 가까운 날. 등락률(소수 둘째 자리)로 되짚은 값이라 같은 가격도 0.0x% 어긋남 (2026-12-26: 2,450원이 두 번인데 앞 날짜로 셈)
      for (let i = t; i > t - n && at < 0; i--) if (s.l[i] > 0 && s.l[i] <= lo * 1.0005) at = i;
      if (!(lo > 0)) return false;
      const p = (s.A[t] / lo - 1) * 100;
      const ago = t - at;
      cp.set(code, r1(p));
      cd.set(code, ago);
      return (a.minFromLowPct == null || p >= a.minFromLowPct) && (a.maxFromLowPct == null || p <= a.maxFromLowPct) && (a.minLowDaysAgo == null || ago >= a.minLowDaysAgo) && (a.maxLowDaysAgo == null || ago <= a.maxLowDaysAgo);
    });
    const bits: string[] = [];
    if (a.minFromLowPct != null || a.maxFromLowPct != null) bits.push(`오늘 종가가 최근 ${n}거래일 최저가보다 ${range(a.minFromLowPct, a.maxFromLowPct)} 위`);
    if (a.minLowDaysAgo != null || a.maxLowDaysAgo != null) {
      const lo = a.minLowDaysAgo, hi = a.maxLowDaysAgo;
      const d = (v: number) => (v === 0 ? "오늘" : v === 1 ? "어제" : `${v}거래일 전`);
      bits.push(`최근 ${n}거래일 최저가가 ${lo != null && hi != null ? (lo === hi ? d(lo) : `${d(lo)}~${d(hi)}`) : lo != null ? `${d(lo)}이나 그 전` : `${d(hi!)} 안`}`);
    }
    conds.push(bits.join(" · "));
  }
  if (hasRangeCond(a)) {
    const n = clampN(a.rangeDays, 5, 1, 60);
    const c = col(`${n}일고저폭%`);
    tests.push((s, code) => {
      const t = s.h.length - 1;
      if (t - n + 1 < 0) return false;
      let hi = 0, lo = Infinity;
      for (let i = t - n + 1; i <= t; i++) {
        if (!(s.vol[i] > 0) || !(s.h[i] > 0) || !(s.l[i] > 0)) return false; // 거래정지·거래 없던 날이 있으면 폭을 잴 수 없음
        hi = Math.max(hi, s.h[i]);
        lo = Math.min(lo, s.l[i]);
      }
      const x = (hi / lo - 1) * 100;
      c.set(code, Math.round(x * 100) / 100);
      return (a.minRangePct == null || x >= a.minRangePct) && (a.maxRangePct == null || x <= a.maxRangePct);
    });
    conds.push(`${n === 1 ? "오늘" : `최근 ${n}거래일`} 최고가와 최저가의 차이 ${range(a.minRangePct, a.maxRangePct)}`);
  }
  if (hasHighCond(a)) {
    const n = clampN(a.highDays, 20, 2, 120);
    const cp = col(`${n}일고점대비%`);
    tests.push((s, code) => {
      const t = s.h.length - 1;
      if (t - n + 1 < 0) return false;
      const hi = Math.max(...s.h.slice(t - n + 1, t + 1));
      if (!(hi > 0)) return false;
      const p = (s.A[t] / hi - 1) * 100;
      cp.set(code, r1(p));
      return (a.minFromHighPct == null || p >= a.minFromHighPct) && (a.maxFromHighPct == null || p <= a.maxFromHighPct);
    });
    conds.push(`오늘 종가가 최근 ${n}거래일 최고가 대비 ${range(a.minFromHighPct, a.maxFromHighPct)}`);
  }

  // 저점 상승 (2026-12-14 '5개월 동안 저점이 10~50% 상승'): 최근 R일 최저가를 그 앞(최대 N일 전까지) 최저가와 비교 — 저점 자체가 올라갔나
  if (hasLowRise(a)) {
    const n = clampN(a.lowRiseDays, 105, 30, 125);
    const rc = Math.min(clampN(a.lowRiseRecent, 20, 5, 60), n - 10);
    const c = col("저점상승%");
    tests.push((s, code) => {
      const t = s.l.length - 1;
      if (t - n + 1 < 0) return false;
      const before = Math.min(...s.l.slice(t - n + 1, t - rc + 1).filter((v) => v > 0));
      const recent = Math.min(...s.l.slice(t - rc + 1, t + 1).filter((v) => v > 0));
      if (!(before > 0) || !Number.isFinite(before) || !(recent > 0) || !Number.isFinite(recent)) return false;
      const p = (recent / before - 1) * 100;
      c.set(code, r1(p));
      return (a.minLowRisePct == null || p >= a.minLowRisePct) && (a.maxLowRisePct == null || p <= a.maxLowRisePct);
    });
    conds.push(`최근 ${rc}거래일 저점이 그 앞(최대 ${n}거래일 전까지) 저점보다 ${range(a.minLowRisePct, a.maxLowRisePct)} 높음`);
  }
  // FVG (2026-12-14 2번): 봉 3개 — 상승은 첫 봉 고가 < 셋째 봉 저가 (사이 빈 구간), 하락은 첫 봉 저가 > 셋째 봉 고가.
  // 셋째 봉이 최근 N일 안, 기본은 그 뒤로 아직 그 구간을 다 메우지 않은 것 (상승: 이후 저가가 첫 봉 고가까지 안 내려옴)
  if (a.fvg) {
    const up = a.fvg === "bullish";
    const w = clampN(a.fvgDays, 3, 1, 20);
    const cs = col("FVG%");
    const cd = col("FVG며칠전");
    tests.push((s, code) => {
      const t = s.A.length - 1;
      for (let k = t; k >= Math.max(2, t - w + 1); k--) {
        const lo = up ? s.h[k - 2] : s.h[k]; // 빈 구간 아래
        const hi = up ? s.l[k] : s.l[k - 2]; // 빈 구간 위
        if (!(lo > 0) || !(hi > lo)) continue;
        const size = (hi / lo - 1) * 100;
        if (a.minFvgPct != null && size < a.minFvgPct) continue;
        if (!a.fvgFilledOk) {
          let filled = false;
          for (let j = k + 1; j <= t; j++) if (up ? s.l[j] <= lo : s.h[j] >= hi) filled = true;
          if (filled) continue;
        }
        cs.set(code, r1(size));
        cd.set(code, t - k);
        return true;
      }
      return false;
    });
    conds.push(
      `${up ? "상승" : "하락"} FVG — 봉 3개 중 첫 봉 ${up ? "고가와 셋째 봉 저가" : "저가와 셋째 봉 고가"} 사이 빈 구간${a.minFvgPct != null ? ` ${a.minFvgPct}% 이상` : ""}, 셋째 봉이 ${w === 1 ? "오늘" : `최근 ${w}거래일 안`}${a.fvgFilledOk ? "" : " · 아직 안 메움"}`,
    );
  }

  // 봉 순서 (오래된 → 오늘)
  const cs = normSeq(a.candleSeq, "양음도*");
  if (cs) {
    const pcts = normSeqPcts(a.seqPcts, cs.length);
    tests.push((s) => {
      const t = s.A.length - 1;
      const k = cs.length;
      if (t - k + 1 < 1) return false;
      for (let j = 0; j < k; j++) {
        const i = t - k + 1 + j;
        const o = s.o[i], c = s.A[i], rng = s.h[i] - s.l[i];
        const ch = cs[j];
        const doji = rng > 0 ? Math.abs(c - o) <= rng * 0.15 : Math.abs(c - o) < 1e-9;
        if (ch === "양" ? !(c > o) : ch === "음" ? !(c < o) : ch === "도" ? !doji : false) return false;
        const p = pcts?.[j];
        if (p != null) {
          const chg = s.chg[i];
          if (ch === "음" ? !(chg <= -p) : ch === "양" ? !(chg >= p) : !(Math.abs(chg) >= p)) return false;
        }
      }
      const f = t - k + 1;
      return !a.seqBreaksFirst || s.A[t] > Math.max(s.o[f], s.A[f]);
    });
    const word: Record<string, string> = { 양: "양봉", 음: "음봉", 도: "도지", "*": "아무 봉" };
    const pctOf = (c: string, j: number) => (pcts?.[j] == null ? "" : c === "음" ? `(${pcts[j]}% 이상 하락)` : c === "양" ? `(${pcts[j]}% 이상 상승)` : `(${pcts[j]}% 이상 움직임)`);
    conds.push(`봉 순서 ${[...cs].map((c, j) => word[c] + pctOf(c, j)).join(" → ")}(오늘)${a.seqBreaksFirst ? " · 마지막 봉 종가가 첫 봉 몸통 위를 넘음" : ""}`);
  }
  const vs = normSeq(a.changeSeq, "상하*");
  if (vs) {
    tests.push((s) => {
      const t = s.chg.length - 1;
      const k = vs.length;
      if (t - k + 1 < 0) return false;
      for (let j = 0; j < k; j++) {
        const c = s.chg[t - k + 1 + j];
        const ch = vs[j];
        if (ch === "상" && !(c > 0 && (a.seqUpMinPct == null || c >= a.seqUpMinPct) && (a.seqUpMaxPct == null || c <= a.seqUpMaxPct))) return false;
        if (ch === "하" && !(c < 0 && (a.seqDownMinPct == null || c <= -Math.abs(a.seqDownMinPct)))) return false;
      }
      return true;
    });
    const word: Record<string, string> = { 상: "상승", 하: "하락", "*": "아무거나" };
    const upR = a.seqUpMinPct != null || a.seqUpMaxPct != null ? ` (상승한 날마다 ${range(a.seqUpMinPct, a.seqUpMaxPct)})` : "";
    const dnR = a.seqDownMinPct != null ? ` (하락한 날마다 −${Math.abs(a.seqDownMinPct)}% 이하)` : "";
    conds.push(`등락 순서 ${[...vs].map((c) => word[c]).join(" → ")}(오늘)${upR}${dnR}`);
  }
  if (a.engulfing) {
    const up = a.engulfing === "bullish";
    tests.push((s) => {
      const t = s.A.length - 1;
      if (t < 2) return false;
      const o1 = s.o[t - 1], c1 = s.A[t - 1], o = s.o[t], c = s.A[t];
      return up ? c1 < o1 && c > o && o <= c1 && c >= o1 : c1 > o1 && c < o && o >= c1 && c <= o1;
    });
    conds.push(up ? "상승 장악형 (어제 음봉 몸통을 오늘 양봉이 완전히 덮음)" : "하락 장악형 (어제 양봉 몸통을 오늘 음봉이 완전히 덮음)");
  }

  // 우상향·우하향 (꾸준함 = 로그 종가 직선 회귀 R²), 기간 최대 낙폭, 이평선 정배열
  if (a.trend || a.maxDrawdownPct != null) {
    const n = clampN(a.trendDays, 60, 10, 125);
    const fitMin = a.trend ? Math.min(100, Math.max(0, a.minTrendFit ?? 70)) : 0;
    const cf = col("꾸준함");
    const cd = col(`${n}일최대낙폭%`);
    tests.push((s, code) => {
      const t = s.A.length - 1;
      if (t - n + 1 < 0) return false;
      const w = s.A.slice(t - n + 1, t + 1);
      const f = trendFit(w);
      const dd = maxDrawdown(w);
      cf.set(code, Math.round(f.r2 * 100));
      cd.set(code, r1(dd));
      if (a.trend && !((a.trend === "up" ? f.slope > 0 : f.slope < 0) && f.r2 * 100 >= fitMin)) return false;
      return a.maxDrawdownPct == null || dd <= Math.abs(a.maxDrawdownPct);
    });
    const bits: string[] = [];
    if (a.trend) bits.push(`최근 ${n}거래일 꾸준히 ${a.trend === "up" ? "상승(우상향)" : "하락(우하향)"} — 추세선에 붙은 정도 ${fitMin}% 이상`);
    if (a.maxDrawdownPct != null) bits.push(`최근 ${n}거래일 고점 대비 최대 하락 ${Math.abs(a.maxDrawdownPct)}% 이하`);
    conds.push(bits.join(" · "));
  }
  if (a.maAligned) {
    const bull = a.maAligned === "bull";
    tests.push((s) => {
      const t = s.A.length - 1;
      const m = [5, 20, 60, 120].map((k) => ma(s.A, k, t));
      if (!m.every(Number.isFinite)) return false;
      const seq = [s.A[t], ...m];
      for (let i = 1; i < seq.length; i++) if (bull ? !(seq[i - 1] > seq[i]) : !(seq[i - 1] < seq[i])) return false;
      return true;
    });
    conds.push(bull ? "이평선 정배열 (종가 > 5일 > 20일 > 60일 > 120일)" : "이평선 역배열 (종가 < 5일 < 20일 < 60일 < 120일)");
  }

  const keep = new Set<string>();
  for (const [code, s] of series) if (tests.every((f) => f(s, code))) keep.add(code);
  return { keep, conds, extra };
}

/** 투자자 순매수 금액 조건 (오늘 또는 최근 netDays일 합, 억 원) */
/** priceDates: 시세가 있는 날(오래된 → 최근). 주면 수급의 기간·날짜가 시세와 맞는지 확인 (2026-12-12 검토: 3일치만 더하고 20일 합이라 하던 것, 어제 수급을 오늘로 쓰던 것) */
export function applyFlows(flows: FlowSnapshot[], a: HistArgs, priceDates?: string[]): HistResult & { sums: Map<string, { f: number; i: number; p: number }>; problem?: string } {
  const n = Math.min(60, Math.max(1, Math.round(Number(a.netDays) || 1)));
  const win = flows.slice(-n);
  const md = (d: string) => `${Number(d.slice(4, 6))}/${Number(d.slice(6, 8))}`;
  if (priceDates?.length) {
    const want = priceDates.slice(-n);
    const got = new Set(win.map((d) => d.basDd));
    const lastP = priceDates[priceDates.length - 1];
    const lastF = win.at(-1)?.basDd;
    let problem: string | undefined;
    if (!lastF || lastF !== lastP) problem = `수급 자료가 ${lastF ? md(lastF) : "없어"}${lastF ? "까지만 있어서" : "서"} ${md(lastP)} 기준으로 계산할 수 없어요 (보통 그날 밤에 들어와요)`;
    else if (want.length < n || want.some((d) => !got.has(d))) {
      const have = want.filter((d) => got.has(d)).length;
      problem = `최근 ${n}거래일 중 ${have}거래일의 수급 자료만 있어서 정확한 합계를 계산할 수 없어요`;
    }
    if (problem) return { keep: new Set(), conds: [], extra: new Map(), sums: new Map(), problem };
  }
  const sum = new Map<string, { f: number; i: number; p: number }>();
  for (const d of win) {
    for (const r of d.rows) {
      const x = sum.get(r.code) ?? { f: 0, i: 0, p: 0 };
      x.f += r.foreign?.[0] ?? 0;
      x.i += r.institution?.[0] ?? 0;
      x.p += r.individual?.[0] ?? 0;
      sum.set(r.code, x);
    }
  }
  const E = 1e8;
  const when = n === 1 ? "오늘" : `최근 ${n}거래일 합`;
  const conds: string[] = [];
  const checks: ((x: { f: number; i: number; p: number }) => boolean)[] = [];
  // 0억 '이상'·'이하'는 금액 없이 '순매수'·'순매도'만 물은 것 — 사고판 게 없는(0원) 종목은 빼고, 글도 그렇게
  // (2026-12-26 아버지: '외국인,기관이 순매수 하고 5%양봉'이 '순매수 0억 이상'이 되어 0원 종목 9개가 섞임 34 → 25)
  const net = (min: number | undefined, max: number | undefined, who: string, pick: (x: { f: number; i: number; p: number }) => number) => {
    if (min != null) {
      checks.push((x) => (min === 0 ? pick(x) > 0 : pick(x) >= min * E));
      conds.push(min === 0 ? `${when} ${who} 순매수` : `${when} ${who} 순매수 ${min}억 이상`);
    }
    if (max != null) {
      checks.push((x) => (max === 0 ? pick(x) < 0 : pick(x) <= max * E));
      conds.push(max === 0 ? `${when} ${who} 순매도` : `${when} ${who} 순매수 ${max}억 이하`);
    }
  };
  net(a.minForeignNetEok, a.maxForeignNetEok, "외국인", (x) => x.f);
  net(a.minInstNetEok, a.maxInstNetEok, "기관", (x) => x.i);
  net(a.minIndividualNetEok, a.maxIndividualNetEok, "개인", (x) => x.p);
  if (a.minForeignInstNetEok != null) {
    checks.push((x) => x.f + x.i >= a.minForeignInstNetEok! * E);
    conds.push(`${when} 외국인+기관 순매수 합 ${a.minForeignInstNetEok}억 이상`);
  }
  const keep = new Set<string>();
  const fCol = new Map<string, number>();
  const iCol = new Map<string, number>();
  const pCol = new Map<string, number>();
  for (const [code, x] of sum) {
    if (checks.every((c) => c(x))) {
      keep.add(code);
      fCol.set(code, Math.round(x.f / E));
      iCol.set(code, Math.round(x.i / E));
      pCol.set(code, Math.round(x.p / E));
    }
  }
  const span = n === 1 ? "" : `${n}일`;
  const own = a.minIndividualNetEok != null || a.maxIndividualNetEok != null ? [[`개인${span}억`, pCol] as const] : [];
  return { keep, conds, extra: new Map([...own, [`외국인${span}억`, fCol] as const, [`기관${span}억`, iCol] as const]), sums: sum };
}

/** 수급 조건으로 찾았을 때 '순매수 금액 큰 순' 정렬값 — 조건에 쓴 투자자 기준 (외국인과 기관을 같이 걸면 합) */
export function flowSortValue(a: HistArgs, x: { f: number; i: number; p: number }): number {
  const fo = a.minForeignNetEok != null || a.maxForeignNetEok != null;
  const ins = a.minInstNetEok != null || a.maxInstNetEok != null;
  if (a.minForeignInstNetEok != null || (fo && ins)) return x.f + x.i;
  if (fo) return x.f;
  if (ins) return x.i;
  if (a.minIndividualNetEok != null || a.maxIndividualNetEok != null) return x.p;
  return x.f + x.i;
}

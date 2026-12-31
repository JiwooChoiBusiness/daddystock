// 이어 묻기: 앞 질문 조건을 더할지·뗄지 (순수 함수). 질문 말과 [직전 조회] 조건만 보고 정함
import { numbersIn, plain } from "./saidConds";

type Args = Record<string, unknown>;

export const TRADE_KEYS = ["minTradeValueEok", "maxTradeValueEok", "minAvgTradeValueEok"] as const;
// '거래대금'을 말한 질문만 — '2거래일', '거래량 3배', '외국인 순매수 10억'은 거래대금 제한이 아님 (질문 해석 원칙)
// '거래대그이·거래대굼'처럼 잘못 친 것도 (2026-12-18: 아버지 '거래대그이 100억'에 AI가 붙인 조건을 서버가 빼서 58종목 + 답 글은 '100억 이상'이라 함)
export const TRADE_WORDS = /거래\s*대\s*[금그굼긍김]|대금|거래액|거래가?\s*(많|적|활발|큰|크)|활발|유동성/;
export const NARROW_WORDS = /그\s?중|이\s?중|여기서|거기서|그 결과|위 결과|이 종목들/;

export const AFFIRM = /^(네|넵|예|응|어|그래|좋아|ㅇㅇ|ㅇㅋ|오케이|ok|부탁|해\s?줘|그렇게|붙여)/i;

// '5%갭 상승 50억'처럼 금액만 말해도 거래대금 (2026-12-18 19:57 아버지: 서버가 조건을 빼 45종목인데 답 글은 '거래대금 50억 이상 45개').
// 시총·순매수 금액이면 아님
export const BARE_EOK = /\d\s*억/;
export const NOT_TRADE_EOK = /시총|시가\s*총액|순매[수도]|매수|매도/;

/** 이어 묻기에서 앞 조회 조건을 이어받은 것 — 같은 묶음(5일선·20일선·교차처럼 함께 써야 뜻이 되는 것)은 같이 다님 */
const CARRY_GROUPS: [string, RegExp][] = [
  ["price", /^price/],
  ["investor", /^investor/],
  ["period", /period/i],
  ["maCross", /^maCross$|^maFast$|^maSlow$|^crossWithinDays$/],
  ["maTurn", /^maTurn/],
  ["turn", /^turn|TurnDayPct$/],
  ["maGap", /maGap|MaGap/],
  ["prior", /prior/i],
  ["low", /^lowDays$|FromLow|LowDaysAgo/],
  ["high", /^highDays$|FromHigh|HighDaysAgo/],
  ["volume", /vol/i],
  ["mktcap", /Mktcap/],
  ["asOf", /^asOfDate$/],
  ["net", /Net|^netDays$/],
  ["seq", /seq|Seq/],
  ["trend", /^trend|TrendFit|Drawdown/],
  ["fvg", /fvg/i],
  ["lowRise", /lowRise|LowRise/],
  ["today", /today/i],
  ["dayRange", /^maxLowVsOpenPct$|CloseVsHighPct$|CloseVsLowPct$|VsPrevPct$/],
  ["wick", /Wick/],
  ["gap", /^(min|max)GapPct$/],
  ["reversal", /^reversal/],
  ["minTradeValueEok", /^(min|max)TradeValueEok$/],
  ["range", /^rangeDays$|RangePct$/],
];
const CARRY_META = new Set(["limit", "sortBy"]);
const MOVE = /상승|하락|오[르른]|올[랐라]|내[린렸려]|떨어|등락|급등|급락|상한가|하한가|뛴|보합|연속|%/;
const CANDLE_WORDS = /[양앙음]\s*봉|음봄|도지|봉/;
const MA_WORDS = /이평|이동\s*평균|일선|크로스|교차|정배열|역배열|이격/;
// '500억이상'처럼 금액만 말해도 거래대금 (시총·순매수 금액은 아님)
const TRADE_SAID = new RegExp(`${TRADE_WORDS.source}|^(?!.*(?:${NOT_TRADE_EOK.source})).*${BARE_EOK.source}`);
/** 조건 묶음 → [질문에 그 조건을 말했나, 안내에 쓸 이름]. 2026-12-23: 등락·고가 대비·봉·갭 등이 빠져 있어 '모르는 조건'이라며 0개인 채로 두던 것 */
const CARRY_WORDS: Record<string, [RegExp, string]> = {
  market: [/코스피|코스닥|KOSPI|KOSDAQ/i, "시장"], price: [MOVE, "연속 상승·하락"],
  investor: [/외국인|기관|개인|매수|매도|수급/, "투자자 수급"], net: [/외국인|기관|개인|매수|매도|수급/, "순매수 금액"],
  period: [/수익률|기간|개월|동안|등락|오르|상승|하락|%/, "기간 수익률"], prior: [/전|후|뒤|동안|하락|상승|%/, "앞 기간 등락"],
  trend: [/추세|우상향|우하향|꾸준|하락/, "추세"], volume: [/거래량|거래대금|\d\s*배/, "거래량"], minTradeValueEok: [TRADE_SAID, "거래대금"],
  today: [MOVE, "그날 등락"], gap: [/갭/, "갭"], dayRange: [/고가|고점|저가|저점|시가|전일|전날/, "고가·저가 대비"],
  candle: [CANDLE_WORDS, "봉 색"], prevCandle: [CANDLE_WORDS, "전날 봉"], minBodyPct: [/몸통|장대/, "몸통 크기"], wick: [/꼬리|망치/, "꼬리"],
  engulfing: [/장악/, "장악형"], seq: [/봉|도지|상승|하락|연속|순서/, "봉 순서"], low: [/저점|저가|바닥|최저/, "저점"], high: [/고점|고가|최고/, "고점"],
  lowestInDays: [/저점|저가|바닥|최저|신저/, "기간 최저"], highestInDays: [/고점|고가|최고|신고/, "기간 최고"], lowRise: [/저점/, "저점 상승"],
  ml: [/ML|엠엘|등급/i, "ML 등급"], mktcap: [/시총|시가\s*총액/, "시가총액"], maCross: [MA_WORDS, "이평선 교차"], maTurn: [MA_WORDS, "이평선 방향"],
  turn: [/MACD|OBV|맥디|맥드|지표|전환|돌아[서선섰]|맞춰/i, "OBV·MACD 전환"],
  maGap: [MA_WORDS, "이평선 간격"], maAligned: [MA_WORDS, "정배열"], fvg: [/fvg|공정\s*가치/i, "FVG"], reversal: [/반등|패턴/, "반등 패턴"],
  range: [/폭|차이|변동|횡보|박스/, "고가·저가 폭"],
};
const KEEP_WORDS = /유지|추가|기존|좁혀|포함/;
// 사용자가 명시한 조건은 0개여도 유지한다. 인지하지 못하는 종류의 조건도 자동으로 빼지 않는다.
export function explicitlyRepeated(keys: string[], text: string) {
  return KEEP_WORDS.test(text) || keys.some(k => CARRY_WORDS[carryGroup(k)]?.[0].test(text) ?? true);
}
const carryGroup = (k: string) => CARRY_GROUPS.find(([, re]) => re.test(k))?.[0] ?? k;
const same = (a: Args, b: Args, k: string) => k in b && JSON.stringify(a[k]) === JSON.stringify(b[k]);
/** 아무것도 거르지 않는 값 ('시장 전체'처럼 AI가 빈칸 대신 채운 것) — 새 조건으로 세지 않음 */
const isNoop = (k: string, v: unknown) => v == null || CARRY_META.has(k) || ((k === "market" || k === "ml") && (v === "ALL" || v === "any")) || (k === "volumeBasis");

/** 앞에도 있던 조건을 질문이 말하지 않았는데 AI가 값만 바꾼 것 ('거래대금 1000억'에 고가 조건 방향을 뒤집음) — 이번 질문의 조건이 아님 */
const distorted = (prev: Args, args: Args, k: string, question: string) => {
  const g = carryGroup(k);
  return !same(args, prev, k) && Object.keys(prev).some((p) => prev[p] != null && carryGroup(p) === g) && !!CARRY_WORDS[g] && !CARRY_WORDS[g][0].test(plain(question)) && !CARRY_WORDS[g][0].test(question);
};

/** 이번 질문이 직접 말한 조건 묶음: 앞과 값이 다른 것 + 값이 같아도 질문에 그 말과 숫자가 다시 나온 것 (날짜는 뺌) */
function spokenGroups(prev: Args, args: Args, question: string): Set<string> {
  const said = numbersIn(question);
  const out = new Set<string>();
  for (const k of Object.keys(args)) {
    const g = carryGroup(k);
    if (g === "asOf" || isNoop(k, args[k]) || distorted(prev, args, k, question)) continue;
    if (!same(args, prev, k)) out.add(g);
    else if (CARRY_WORDS[g]?.[0].test(question) && (typeof args[k] !== "number" || said.has(Math.abs(args[k] as number)))) out.add(g);
  }
  return out;
}

// 앞 결과를 좁힐 때만 쓰는 조건 — 이것만 말하면 앞이 무슨 검색이었든 이어 붙임
const NARROWING = new Set(["minTradeValueEok", "minAvgTradeValueEok", "mktcap", "market"]);
// 하나씩 쌓아 가는 조건 — 혼자서도 새 질문이 되므로('저점 상승' 다음의 '거래량이 10배 이상', 12/13) 앞 검색도 이런 조건들뿐일 때만 이어 붙임.
// 'MACD 교차·망치형·갭상승' 같은 신호는 AI 판단대로
const STACKING = new Set([...NARROWING, "today", "volume", "ml", "dayRange", "wick"]);
// 조건을 빼거나 새로 시작하는 말
const RESET_WORDS = /빼|뺀|제외|없이|없애|말고|대신|바꿔|바꾸|취소|지[우워]|무시|상관\s*없|새로|새\s*질문|처음부터|다시|전체|조건\s*없/;
const DATE_WORDS = /\d{1,2}\s*[월윌]\s*\d{1,2}\s*일|오늘|어제|그제|그저께|당일|금일|\d+\s*(?:거래)?일\s*전|지난\s*(?:주|달)/;

/**
 * 조건 하나만 말한 이어 묻기('20일평균 거래대금 보다 2배 이상', '거래대금 1000억')는 앞 조건을 모두 그대로 두고 그 조건만 더하거나 바꿈
 * (2026-12-28·29 아버지: AI가 앞의 '7~20% 상승'을 버려 254·232종목 — 두 번 다 곧바로 그 조건을 다시 적으심. '7~20%'의 위쪽 20만 빠진 적도 4번).
 * 12월 초·중순 기록(같은 대화에서 새로 물은 124건)에 대 보고, 새 질문에는 붙지 않게 좁힘. 날짜를 말했거나 조건을 빼라는 말이면 그대로. 합쳐서 0개면 ask()가 이번 조건만으로 다시 찾음
 */
export function keepPrev(prev: Args | null, args: Args, question: string): { args: Args; note: string } | null {
  const q = question.trim();
  if (!prev || RESET_WORDS.test(q) || DATE_WORDS.test(q)) return null;
  const spoken = spokenGroups(prev, args, q);
  // '그중·여기서'라고 했으면 무엇을 더하든 앞 결과를 좁히는 말
  if (!NARROW_WORDS.test(q)) {
    const [group] = spoken;
    if (spoken.size !== 1 || !STACKING.has(group)) return null;
    if (!NARROWING.has(group)) {
      const before = Object.keys(prev).filter((k) => !isNoop(k, prev[k])).map(carryGroup).filter((g) => g !== "asOf");
      if (!before.every((g) => STACKING.has(g))) return null;
      // '시가보다 10% 하락한 저가'·'아랫꼬리 5% 이상'은 새 질문, '고가에서 3% 이내'·'윗꼬리 3% 이내'는 더하는 말
      if ((group === "dayRange" || group === "wick") && !/이내|이하|안쪽|안으로/.test(q)) return null;
    }
  }
  const bent = new Set(Object.keys(args).filter((k) => carryGroup(k) !== "asOf" && !isNoop(k, args[k]) && distorted(prev, args, k, q)).map(carryGroup));
  const kept = Object.fromEntries(Object.entries(args).filter(([k]) => !bent.has(carryGroup(k))));
  const back = Object.keys(prev).filter((k) => {
    const g = carryGroup(k);
    return !spoken.has(g) && g !== "asOf" && !CARRY_META.has(k) && prev[k] != null && kept[k] == null;
  });
  // 기준 숫자 없이 기간만 있는 건 거르는 조건이 아님
  const lost = back.filter((k) => carryGroup(k) !== "period" || Object.keys(prev).some((x) => /PeriodReturnPct$/.test(x)));
  if (!lost.length) return null;
  return {
    args: { ...Object.fromEntries(lost.map((k) => [k, prev[k]])), ...kept },
    note: "앞 질문 조건에 이어서 찾았어요. 새로 찾으려면 '새로'를 붙여 주세요.",
  };
}

/**
 * 아버지가 말한 날짜로 찾던 중이면 이어 묻기에서도 그 날짜 (2026-12-27 '거래대금 500억'에 12/23 → 12/24, 2027-01-01 '100억이상'에 12/29 → 12/30으로 말없이 바뀜).
 * 앞 조건을 이어받지 않은 새 질문이면 그대로. 대화가 길면 최근 8마디만 와서 날짜를 말한 첫 질문이 안 보이므로, 그때는(cutLatest = 최신 거래일)
 * 최신 거래일보다 앞날로 찾던 중이면 아버지가 말한 날짜로 봄
 */
export function keepDate(prev: Args | null, args: Args, question: string, earlier: string[], cutLatest?: string): Args {
  if (!prev?.asOfDate || args.asOfDate === prev.asOfDate || DATE_WORDS.test(question) || RESET_WORDS.test(question)) return args;
  const past = !!cutLatest && String(prev.asOfDate).replace(/\D/g, "") < cutLatest;
  if (!past && !earlier.some((t) => DATE_WORDS.test(t))) return args; // AI가 채운 날짜면 최신 자료로
  return Object.keys(args).some((k) => carryGroup(k) !== "asOf" && !isNoop(k, args[k]) && same(args, prev, k)) ? { ...args, asOfDate: prev.asOfDate } : args;
}

/**
 * 새 질문에 따라붙은 앞 조건 떼기: 이번 질문이 새 조건을 둘 이상 말했고('ML상위 이고 거래대금 100억') 앞 조건은 말하지 않았으면 새 질문으로 봄.
 * '거래대금이 200억 이상'처럼 하나만 더하면 앞 결과를 좁히는 말이라 그대로 둠. '그중·여기서·추가·네'도 그대로. 날짜(asOfDate)는 건드리지 않음
 */
export function staleCarry(prev: Args | null, args: Args, question: string): { args: Args; note: string } | null {
  const q = question.trim();
  if (!prev || NARROW_WORDS.test(q) || KEEP_WORDS.test(q) || (q.length <= 12 && AFFIRM.test(q))) return null;
  const split = carryOverSplit(prev, args);
  if (!split) return null;
  // '시장 전체'처럼 거르지 않는 값은 새 조건이 아님 (2026-12-28 아버지: market ALL까지 둘로 세어 '7~20% 상승'을 뗌)
  const spoken = new Set(Object.keys(split.fresh).filter((k) => !isNoop(k, args[k]) && !distorted(prev, args, k, q)).map(carryGroup).filter((g) => g !== "asOf"));
  if (spoken.size < (/새로(?!운)|처음부터|새\s*질문/.test(q) ? 1 : 2)) return null;
  const drop = split.dropped.filter((k) => carryGroup(k) !== "asOf" && CARRY_WORDS[carryGroup(k)] && !CARRY_WORDS[carryGroup(k)][0].test(q));
  if (!drop.length) return null;
  const names = [...new Set(drop.map((k) => CARRY_WORDS[carryGroup(k)][1]))].join(", ");
  return {
    args: Object.fromEntries(Object.entries(args).filter(([k]) => !drop.includes(k))),
    note: `새 질문으로 보고 앞 질문 조건(${names})은 뺐어요. 앞 결과에서 더 좁히려면 '그중'을 붙여 주세요.`,
  };
}

/** 이어 물은 조회가 앞 조회 조건을 이어받았나: 앞과 똑같은 값인 조건(같은 묶음에 새 조건이 없을 때만)을 빼고 이번 조건만 남김.
 *  이어받은 게 없거나 이번 조건이 없으면 null (2026-12-15 아버지 기록: '거래량이 3배 증가'가 앞 질문의 '2일 연속 상승·외국인·기관 매수'와 합쳐져 0개 → 따로 물으니 118개) */
export function carryOverSplit(prev: Args, args: Args): { fresh: Args; dropped: string[] } | null {
  const keys = Object.keys(args).filter((k) => !CARRY_META.has(k) && args[k] != null);
  const freshGroups = new Set(keys.filter((k) => !same(args, prev, k)).map(carryGroup));
  if (!freshGroups.size) return null;
  const dropped = keys.filter((k) => same(args, prev, k) && !freshGroups.has(carryGroup(k)));
  if (!dropped.length) return null;
  const fresh = Object.fromEntries(Object.keys(args).filter((k) => !dropped.includes(k)).map((k) => [k, args[k]]));
  return { fresh, dropped };
}

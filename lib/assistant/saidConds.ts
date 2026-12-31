// 질문에 적힌 조건 ↔ 만능 검색(screen_stocks) 조건 맞추기 (순수 함수).
// 2026-12-27~31 아버지 기록: "고가에서 3% 이내"가 빠지거나 거꾸로('3% 이상 낮음') 들어간 질문 19개, "500억~1000억"의 위쪽, "평균거래량의 2배",
// "고가와 저가의 폭이 작은" — 말한 숫자·방향을 코드가 직접 읽어 넣고, 그래도 못 건 조건은 답에 밝힘
type Args = Record<string, unknown>;

const S = "screen_stocks";
const N = "(\\d+(?:\\.\\d+)?)";
const TV = "거래대[금그굼긍김]|대금|거래액";
const WITHIN = "이내|이하|미만|안쪽|안으로|안에|사이";
const MORE = "이상|초과|넘게|넘는|넘";
const DROP = "하락|빠|밀[린려리]|내[린려렸]|떨어|낮";
const COUNT_KO: Record<string, string> = { 두: "2", 세: "3", 네: "4", 다섯: "5", 여섯: "6", 열: "10" };

/** 띄어쓰기를 없애고 말투를 하나로: '10프로'→'10%', '두배'→'2배', '천억'→'1000억', '1조'→'10000억'. 'M월 D일'은 뺌 */
export function plain(question: string): string {
  return question
    .replace(/\d{1,2}\s*[월윌]\s*\d{1,2}\s*일(?:에|의|날)?/g, " ")
    .replace(/\s+/g, "")
    .replace(/프로|퍼센트|퍼(?!지)/g, "%")
    .replace(/[∼〜～]/g, "~")
    .replace(/(?<=\d),(?=\d{3})/g, "")
    .replace(/(두|세|네|다섯|여섯|열)배/g, (_m, k: string) => `${COUNT_KO[k]}배`)
    .replace(/(\d+(?:\.\d+)?)?(천|백)억/g, (_m, n: string | undefined, u: string) => `${Math.round(Number(n ?? 1) * (u === "천" ? 1000 : 100))}억`)
    .replace(/(\d+(?:\.\d+)?)조/g, (_m, n: string) => `${Math.round(Number(n) * 10000)}억`);
}

/** 질문에 나온 숫자들 (날짜·'20일' 같은 기간은 빼고) */
export function numbersIn(question: string): Set<number> {
  return new Set([...plain(question).replace(/\d+(?:거래일|일|개월|달|주|년|월)/g, " ").matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])));
}

const drop = (a: Args, keys: string[]) => {
  for (const k of keys) delete a[k];
};
const abs = (v: unknown) => (v == null ? NaN : Math.abs(Number(v)));

/**
 * '고가에서 3% 이내로 하락' = 종가가 그날 고가에서 3% 안쪽 (minCloseVsHighPct -3), '1~3% 하락' = 그 사이, '5% (이상) 하락' = 그보다 더 빠짐.
 * '윗꼬리 3% 이내'는 꼬리 길이, '고점에서 5% 이내'는 기간 최고가 대비. 예전엔 '이내'를 거는 조건이 없어 빠지거나 '3% 이상 낮음'으로 거꾸로 들어감
 */
export function fixWithin(name: string, args: Args, question: string): Args {
  if (name !== S) return args;
  const q = plain(question);
  const out = { ...args };
  // 그날 고가 (전일 고가·'20일 고가'·52주·신고가는 아님)
  const day = !/(?:전일|전날|어제|\d+(?:거래)?일(?:중|동안|간)?(?:의)?|52주)(?:의)?고가/.test(q);
  const tail = `(${WITHIN})?(${MORE})?(?:로|으로|의|에서|만|정도)*(${DROP}|꼬리)?`;
  const high = day && (new RegExp(`(?<![최신])고가(?:에서|보다|대비|와|근처|의|종가|차이|가|는|[(),:])*(-)?${N}%?(?:~|에서|부터|-)-?${N}%?${tail}`).exec(q));
  const one = day && !high && new RegExp(`(?<![최신])고가(?:에서|보다|대비|와|근처|의|종가|차이|가|는|[(),:])*(-)?${N}(%)?${tail}`).exec(q);
  if (high) {
    const [a, b] = [Number(high[2]), Number(high[3])].sort((x, y) => x - y);
    drop(out, ["maxFromHighPct", "minFromHighPct", "highDays", "maxCloseVsHighPct"]);
    out.minCloseVsHighPct = -b;
    if (a > 0) out.maxCloseVsHighPct = -a;
  } else if (one) {
    const [, minus, n, pct, within, more, fell] = one;
    const v = Number(n);
    // '-5% 이하'는 5% 넘게 빠진 것, '5% 이하·이내'는 안쪽
    const near = within && !(minus && within === "이하");
    if (v > 0 && (near || (pct && (more || fell || minus)))) {
      drop(out, ["maxFromHighPct", "minFromHighPct", "highDays", near ? "maxCloseVsHighPct" : "minCloseVsHighPct"]);
      if (near) out.minCloseVsHighPct = -v;
      else out.maxCloseVsHighPct = -v;
    }
  }
  if ((high || one) && !/윗꼬리|위꼬리/.test(q)) drop(out, ["minUpperWickPct", "maxUpperWickPct"]);
  // 꼬리 길이
  for (const [words, min, max] of [["윗|위", "minUpperWickPct", "maxUpperWickPct"], ["아랫|아래|밑", "minLowerWickPct", "maxLowerWickPct"]]) {
    const m = new RegExp(`(?:${words})꼬리(?:가|는|이|를|길이|[(),:])*${N}%?(?:(?:~|-|에서)${N}%?)?(${WITHIN})?`).exec(q);
    if (!m || (!m[2] && !m[3])) continue;
    const [a, b] = m[2] ? [Number(m[1]), Number(m[2])].sort((x, y) => x - y) : [0, Number(m[1])];
    drop(out, [min]);
    out[max] = b;
    if (a > 0) out[min] = a;
    // 같은 말을 고가 대비로 거꾸로 넣은 것
    if (!/고가/.test(q) && min === "minUpperWickPct" && abs(out.maxCloseVsHighPct) === b) delete out.maxCloseVsHighPct;
  }
  // 기간 고점·저점, 그날 저가: AI가 방향만 거꾸로 넣은 것을 바로잡음
  const flip = (words: string, from: string, to: string, sign: 1 | -1) => {
    const m = new RegExp(`(?:${words})(?:에서|대비|보다|의)*[+-]?${N}%?(?:이내|안쪽|안으로|안에)`).exec(q);
    if (!m || abs(out[from]) !== Number(m[1])) return;
    delete out[from];
    out[to] ??= sign * Number(m[1]);
  };
  if (!/52주/.test(q)) flip("고점|최고가?", "maxFromHighPct", "minFromHighPct", -1);
  flip("저점|최저가?|바닥|저가", "minFromLowPct", "maxFromLowPct", 1);
  flip("저점|최저가?|바닥|저가", "minCloseVsLowPct", "maxCloseVsLowPct", 1);
  return out;
}

const PERIOD_WORDS = /\d+(?:거래)?일|\d+(?:개월|달|주|년)|동안|기간|수익률|최근|요즘|누적|합쳐|이번[주달]|지난|올해|한달|일주일|이틀|사흘|부터|이후/;
/** '7~20% 오른 종목'은 그날 등락 (2026-12-29 아버지: 20거래일 수익률 7~20%로 찾음). 기간을 말했거나 앞 질문이 기간 검색이면 그대로 */
export function fixTodayRise(name: string, args: Args, question: string, prev: Args | null = null): Args {
  if (name !== S || args.periodFrom != null || (args.minPeriodReturnPct == null && args.maxPeriodReturnPct == null)) return args;
  if (args.minTodayChangePct != null || args.maxTodayChangePct != null) return args;
  if (prev && (prev.minPeriodReturnPct != null || prev.maxPeriodReturnPct != null)) return args;
  const q = plain(question).replace(/\d+(?:거래)?일(?:간)?(?:의)?평균/g, "평균");
  const said = numbersIn(question);
  const nums = [args.minPeriodReturnPct, args.maxPeriodReturnPct].filter((v) => v != null).map(abs);
  if (PERIOD_WORDS.test(q) || !/%/.test(q) || !nums.every((v) => said.has(v))) return args;
  const { periodDays: _d, minPeriodReturnPct: lo, maxPeriodReturnPct: hi, sortBy, ...rest } = args;
  void _d;
  return {
    ...rest,
    ...(lo != null ? { minTodayChangePct: lo } : {}),
    ...(hi != null ? { maxTodayChangePct: hi } : {}),
    ...(sortBy != null && !/^period/.test(String(sortBy)) ? { sortBy } : {}),
  };
}

const NET_WORDS = /순매[수도]|매수|매도/;
const RATIO = `${N}(?:배?(?:~|에서|이상|부터)${N})?배(이상|이하|미만|이내|넘)?`;
/**
 * '20일 평균거래량의 2배', '거래대금이 평소보다 2~3배' → 직전 20일 평균의 몇 배인지 (2026-12-27 아버지: '거래량이 전날보다 늘어남'으로 찾아 77종목 — 실제 4).
 * '순매수 거래량 5배'처럼 순매수를 말하면 못 거는 조건이라 건드리지 않음 (unmetNotes가 밝힘)
 */
export function fixVolRatio(name: string, args: Args, question: string): Args {
  const q = plain(question);
  if (name !== S || NET_WORDS.test(q)) return args;
  const gap = `(?:(?!거래량|${TV}|억|꼬리|몸통)[^,.%]){0,16}?`;
  const after = new RegExp(`(거래량|${TV})${gap}(?<![\\d.])${RATIO}`).exec(q);
  const before = after ? null : new RegExp(`(?<![\\d.])${RATIO}(?:의|인|로|늘어난|증가한|터진|많은|평균|\\s)*(거래량|${TV})`).exec(q);
  if (!after && !before) return args;
  const [word, a, b, dir] = after ? [after[1], after[2], after[3], after[4]] : [before![4], before![1], before![2], before![3]];
  const out: Args = { ...args, volumeBasis: word === "거래량" ? "volume" : "value" };
  drop(out, ["minVolRatio", "maxVolRatio"]);
  if (b) [out.minVolRatio, out.maxVolRatio] = [Number(a), Number(b)].sort((x, y) => x - y);
  else out[/이하|미만|이내/.test(dir ?? "") ? "maxVolRatio" : "minVolRatio"] = Number(a);
  if (!/연속|일째|계속|날마다|매일/.test(q)) drop(out, ["volumeUpDays", "volumeDownDays"]);
  const keys = new Set([...Object.keys(args), ...Object.keys(out)]);
  return [...keys].every((k) => args[k] === out[k]) ? args : out;
}

/** '거래대금이 500억~1000억'·'100억 이하' → 위쪽 제한까지 (2026-12-29 아버지: 500억 이상으로만 찾아 13종목 — 실제 6). 평균 거래대금·시총·순매수 금액은 아님 */
export function fixTradeRange(name: string, args: Args, question: string): Args {
  const q = plain(question);
  if (name !== S || args.minAvgTradeValueEok != null || /시총|시가총액/.test(q) || NET_WORDS.test(q)) return args;
  if (!new RegExp(`${TV}|\\d억`).test(q)) return args;
  const both = new RegExp(`(?<![\\d.])${N}(억)?원?(?:~|-|에서|부터|이상)(?:이고|,)*${N}억원?(이하|미만|사이|까지|이내)?`).exec(q);
  const cap = both ? null : new RegExp(`(?<![\\d.])${N}억원?(?:이하|미만|이내|안쪽|아래|까지)`).exec(q);
  if (both && (!/이상/.test(both[0].replace(/이하.*/, "")) || both[4])) {
    let [lo, hi] = [Number(both[1]), Number(both[3])];
    if (!both[2] && hi >= 1000 && lo < 10) lo *= 1000; // '1~2천억'
    if (lo > hi) [lo, hi] = [hi, lo];
    return { ...args, minTradeValueEok: lo, maxTradeValueEok: hi };
  }
  if (!cap) return args;
  const out: Args = { ...args, maxTradeValueEok: Number(cap[1]) };
  if (abs(out.minTradeValueEok) === Number(cap[1])) delete out.minTradeValueEok;
  return out;
}

const UNIT_DAYS: Record<string, number> = { 거래일: 1, 일: 1, 주: 5, 개월: 21, 달: 21 };
/** '최근 5거래일 중 고가와 저가의 폭이 작은 종목' → 그 기간 최고가와 최저가의 차이 (2026-12-28 아버지: '못 한다'거나 '60일 최대 하락 5% 이하'로 대신 찾음) */
export function fixPriceRange(name: string, args: Args, question: string, prev: Args | null = null): Args {
  if (name !== S) return args;
  const q = plain(question);
  const RANGE_KEYS = ["rangeDays", "minRangePct", "maxRangePct"];
  if (RANGE_KEYS.some((k) => args[k] != null) && !/폭|차이|범위|간격|변동|횡보|박스|고저|좁|저가/.test(q) && prev?.rangeDays == null) {
    const rest = { ...args }; // 말하지 않은 폭 조건을 AI가 채운 것
    drop(rest, RANGE_KEYS);
    return rest;
  }
  const m = /(?:고가[와과랑\-~,]*저가|저가[와과랑\-~,]*고가|고저)(?:의|가|간|사이)*(?:폭|차이?|값|범위|간격|변동)?/.exec(q);
  if (!m) return args;
  const after = q.slice(m.index);
  const small = /작|좁|적은|가장은/.test(after); // '값이 가장 은날이'는 '작은'을 잘못 친 것
  const big = /큰|크|넓/.test(after);
  const pct = new RegExp(`${N}%(${WITHIN})?(${MORE})?`).exec(after);
  if (!small && !big && !pct) return args;
  const d = /(\d+)(거래일|일|주|개월|달)/.exec(q);
  const out: Args = { ...args, rangeDays: d ? Number(d[1]) * UNIT_DAYS[d[2]] : /오늘|당일|금일|그날/.test(q) ? 1 : Number(args.rangeDays) || 5 };
  if (pct && !/오[르른]|상승|올/.test(after)) {
    drop(out, ["minRangePct", "maxRangePct"]);
    out[pct[3] && !small ? "minRangePct" : "maxRangePct"] = Number(pct[1]);
  }
  out.sortBy = big && !small ? "rangeDesc" : "rangeAsc";
  // 비슷한 다른 조건으로 대신 넣은 것
  if (!/추세|낙폭|고점|저점/.test(q)) drop(out, ["maxDrawdownPct", "trendDays", "lowestInDays", "highestInDays"]);
  if (out.minPeriodReturnPct == null && out.maxPeriodReturnPct == null) delete out.periodDays;
  return out;
}

// ───────── 못 건 조건 밝히기 ─────────

const has = (args: Args, re: RegExp) => Object.entries(args).some(([k, v]) => re.test(k) && v != null && v !== "" && v !== false);
/** [질문의 말, 그 말을 받는 조건, 이름] — 조건이 하나도 없으면 못 건 것 */
const TOPICS: [RegExp, RegExp, string][] = [
  [/(?<![신])고가|고점|최고가/, /High|high|Upper|[rR]ange|fvg|^turn/, "고가"],
  [/저가|저점|바닥|(?<!거래량[이은]?|거래대금[이은]?)최저/, /Low|low|[rR]ange|fvg|^turn|^maTurn|VolDays$|priorD/, "저가"],
  [/꼬리/, /Wick|CloseVs/, "꼬리"],
  [/거래량/, /VolRatio|^volume(?:Down|Up)Days|VolumeRatio/, "거래량"],
  [new RegExp(`거래대[금그굼긍김]`), /TradeValue|VolRatio|VolumeRatio|^volume(?:Down|Up)Days/, "거래대금"],
  [/외국인|기관|순매[수도]/, /^investor|Net/, "투자자 순매수"],
  [/시총|시가총액/, /Mktcap/, "시가총액"],
  [/갭/, /Gap/, "갭"],
  [/장악/, /engulfing/, "장악형"],
  [/망치/, /WickToBody/, "망치형"],
  [/양봉|음봉|도지/, /candle|Candle|changeSeq|engulfing|Body/, "봉"],
  [/골든|데드|정배열|역배열|이평|이동평균선|일선/, /^ma[A-Z]|Ma$|MaGap|^turn/, "이평선"],
  [/macd|obv|맥디/i, /^turn/, "MACD·OBV"],
  [/rsi/i, /Rsi/, "RSI"],
  [/볼린[저져]/, /^$/, "볼린저밴드"],
  [/스토캐스틱|일목/, /^$/, "그 지표"],
];
/** 정렬로 답한 것 ('거래대금 많은 순') */
const SORTED: Record<string, RegExp> = { 거래대금: /radeValue$/, "투자자 순매수": /^investorNet$/ };

/**
 * 질문에는 있는데 실제 검색에 못 건 조건 — 말없이 빼지 않고 답에 밝힘 (2026-12-27~31: 뺀 질문 19개 중 답에 밝힌 건 2개).
 * args 는 마지막 조회 조건, known 은 도구가 아는 조건 이름 (AI가 지어낸 이름은 걸린 게 아님)
 */
export function unmetNotes(question: string, args: Args, known?: Set<string>): string[] {
  const used = Object.fromEntries(Object.entries(args).filter(([k, v]) => v != null && (!known || known.has(k))));
  const q = plain(question);
  const notes: string[] = [];
  const net = /순매[수도]/.exec(q);
  const ratio = new RegExp(`${N}배`).exec(q);
  if (net && ratio && /평균|평소|증가|늘|배(?:이상|인|$)/.test(q)) {
    const vol = has(used, /VolRatio/);
    notes.push(`${net[0]}가 평소의 몇 배인지는 아직 찾을 수 없어요.${vol ? ` 여기서는 전체 ${used.volumeBasis === "volume" ? "거래량" : "거래대금"} 기준이에요.` : ""}`);
  }
  if (has(used, /VolRatio/) && !notes.length) {
    const days = /(\d+)(?:거래)?일(?:간)?(?:의)?평균/.exec(q);
    if (days && Number(days[1]) !== 20) notes.push(`평균은 ${days[1]}일이 아니라 직전 20거래일로 계산했어요.`);
    else if (new RegExp(`(?:전일|전날|어제)(?:의|보다|대비|에비해)*(?:(?:거래량|${TV})(?:의|보다|대비)*)?${N}배`).test(q)) notes.push("전날이 아니라 직전 20거래일 평균과 비교했어요.");
  }
  const missing: string[] = [];
  for (const [said, by, label] of TOPICS) {
    if (!said.test(q) || has(used, by) || SORTED[label]?.test(String(used.sortBy ?? ""))) continue;
    if (label === "투자자 순매수" && notes.length) continue;
    if (label === "거래대금" && missing.includes("투자자 순매수")) continue;
    missing.push(label);
  }
  // 숫자: 'N%·N배·N억'이 어느 조건에도 없으면
  const values = new Set<number>();
  for (const [k, v] of Object.entries(used)) {
    if (k === "limit" || /Days|Dates?$/.test(k)) continue;
    for (const x of Array.isArray(v) ? v : String(v).split(",")) if (x !== "" && Number.isFinite(Number(x))) values.add(Math.round(Math.abs(Number(x)) * 100) / 100);
  }
  if (used.reversalMinDrop != null) values.add(Math.abs(Number(used.reversalMinDrop)));
  const ok = (n: number, unit: string) => values.has(n) || (unit === "%" && [...values].some((v) => Math.abs(v - (1 + n / 100)) < 0.005));
  const lost = [...q.matchAll(new RegExp(`${N}(?=(?:%?(?:~|-)\\d+(?:\\.\\d+)?)?(%|배|억))`, "g"))].filter((m) => Number(m[1]) > 0 && !ok(Number(m[1]), m[2]) && !(m[2] === "배" && net));
  if (!missing.length && lost.length) missing.push(...new Set(lost.map((m) => `'${m[1]}${m[2]}'`)));
  if (missing.length) notes.push(`${missing.join("·")} 조건은 걸지 못하고 찾았어요.`);
  return notes;
}

/** 답 글의 합계가 실제의 10배·1/10이면 바로잡음 (2026-12-31: 외국인·기관이 함께 산 113억을 '총 1,130억'). sums 는 조회 결과의 합계(억) */
export function fixTotals(text: string, sums: number[]): string {
  const real = sums.map(Math.abs).filter((v) => v >= 1);
  if (!real.length) return text;
  return text.replace(/((?:총|합계[는은]?|합쳐서?|합은|누적)\s*(?:약\s*)?[+-]?)([\d,]+(?:\.\d+)?)(?=\s*억)/g, (m, head: string, num: string) => {
    const v = Number(num.replace(/,/g, ""));
    const near = (k: number) => Math.abs(v - k) <= Math.max(1, k * 0.02);
    if (!(v > 0) || real.some(near)) return m;
    const k = real.find((x) => near(x * 10) || Math.abs(v * 10 - x) <= Math.max(5, x * 0.05));
    return k == null ? m : head + Math.round(k).toLocaleString("en-US");
  });
}

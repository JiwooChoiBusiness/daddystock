import { DEFAULT_COUNT, MAX_COUNT, requestedCount } from "./candleMatch";

export interface CandleQuery {
  count: number;
  filters: Record<string, string | number>;
  error?: string;
}

/** 사진 첨부 시 대화 모델을 거치지 않으므로 기기와 서버가 같은 규칙으로 읽는다. */
export function parseCandleQuery(text: string): CandleQuery {
  const q = text.replace(/(\d),(?=\d{3})/g, "$1").replace(/\s+/g, "").replace(/검색/g, "");
  const count = requestedCount(text) ?? DEFAULT_COUNT;
  const filters: CandleQuery["filters"] = {};
  const fail = (error: string) => ({ count, filters, error });
  if (count < 2 || count > MAX_COUNT) return fail("차트는 2~20봉까지 비교해요. 마지막 몇 개를 볼지 다시 적어 주세요.");

  const kospi = /코스피|kospi/i.test(q), kosdaq = /코스닥|kosdaq/i.test(q);
  if (kospi !== kosdaq) filters.market = kospi ? "KOSPI" : "KOSDAQ";
  const limit = q.match(/(?:상위|첫|결과|종목|닮은거|비슷한거|가장닮은|가장비슷한)(\d+)(?:개|종목|위)|(\d+)종목만/);
  if (limit) {
    filters.limit = Number(limit[1] ?? limit[2]);
    if (filters.limit < 1 || !Number.isSafeInteger(filters.limit)) return fail("표시할 종목 수를 1개 이상으로 지정해 주세요.");
  }

  const sim = q.match(/(?:유사도|닮음|일치율|비슷한정도)(?:가|는|이|최소)?(\d+(?:\.\d+)?)%?(이하|미만|초과)?/)
    ?? q.match(/(\d+(?:\.\d+)?)%(이하|미만|초과)?(?:이상)?(?:만|으로)?(?:닮|비슷|유사|일치)/)
    ?? (!/상승|하락|등락|저점|고점|거래량|오른|내린/.test(q) && q.match(/(\d+(?:\.\d+)?)%(이하|미만|초과)?(?:이상|만)/));
  if (sim) {
    if (sim[2] || Number(sim[1]) > 100) return fail("닮음은 0~100% 범위에서 ‘90% 이상’처럼 알려 주세요.");
    filters.minSimilarity = Number(sim[1]);
  }
  const tv = q.match(/(?:거래대금|거래액|대금)(?:이|은|최소)?(\d+(?:\.\d+)?)(조|억|만|원)원?(이하|미만|초과)?/)
    ?? q.match(/(\d+(?:\.\d+)?)(조|억|만|원)원?(이하|미만|초과)?(?:이상)?(?:인)?거래대금/);
  if (tv) {
    if (tv[3] || /평균거래대금/.test(q)) return fail("사진 검색의 거래대금은 오늘 기준이에요. ‘거래대금 10억 이상’처럼 적어 주세요.");
    filters.minTradeValueEok = Number(tv[1]) * ({ 조: 1e4, 억: 1, 만: 1e-4, 원: 1e-8 }[tv[2]] ?? 1);
  } else if (/거래대금|거래액/.test(q) && !/제한없|빼고|무관/.test(q)) {
    return fail("거래대금 하한을 ‘거래대금 10억 이상’처럼 알려 주세요.");
  }

  const miss = q.match(/(?:색상?|불일치|틀린봉|다른봉)(?:이|은|는|을|차이|최대|불일치|다른봉)*(\d+|한|두|세)개?/)
    ?? q.match(/(\d+|한|두|세)개(?:까지|는|만)?(?:봉)?색(?:상)?(?:이)?(?:다르|달라|틀려)/);
  if (/색.*(?:한개도|1개도|하나도).*(?:안|없이)|색.*(?:달라지면안|달라도안|다르면안)|정확히일치/.test(q)) {
    filters.allowMiss = 0;
  } else if (miss) {
    const n = ({ 한: 1, 두: 2, 세: 3 } as Record<string, number>)[miss[1]] ?? Number(miss[1]);
    if (n > 3) return fail("다른 색을 허용할 봉은 0~3개까지 지정할 수 있어요.");
    filters.allowMiss = n;
  } else if (/색.*(?:같|일치|동일|정확)/.test(q)) {
    filters.allowMiss = 0;
  }
  if (/ML상위/i.test(q)) filters.ml = "top";
  if (/ML주의/i.test(q)) filters.ml = "caution";

  // 가격·수급 등은 기존 조건 검색으로 먼저 좁힌다. 표현할 수 없는 필터는 묵살하지 않는다.
  const today = q.match(/오늘(?:주가가|종가가)?(?:(\d+(?:\.\d+)?)%(?:이상)?)?(상승|하락|오른|내린|떨어진)/);
  if (today) {
    const up = /상승|오른/.test(today[2]);
    filters.todayChange = up ? "up" : "down";
    if (today[1]) filters[up ? "minTodayChangePct" : "maxTodayChangePct"] = Number(today[1]) * (up ? 1 : -1);
  } else if (/\d+%(?:이상|이하)?(?:상승|하락|오른|내린)|(?:등락률|상승률|하락률)\d+%/.test(q)) {
    return fail("사진 검색의 등락률은 ‘오늘 5% 이상 상승’처럼 알려 주세요.");
  }
  if (/RSI|PER|PBR|신고가|신저가|정배열|역배열|배당률|시가총액|골든크로스/i.test(q)) {
    return fail("해당 지표는 사진 검색에서 지원하지 않아요. 차트 조건만 남기거나 글로 조건 검색을 해 주세요.");
  }
  const ma = q.match(/(\d+)일(?:이동평균선|이평선|선)(?:보다)?(위|아래)/);
  if (ma && [20, 60, 120].includes(Number(ma[1]))) filters[ma[2] === "위" ? "aboveMa" : "belowMa"] = Number(ma[1]);
  else if (/이평|이동평균|\d+일선/.test(q)) return fail("사진과 함께 찾을 수 있는 이평선 조건은 20·60·120일선 위 또는 아래예요.");
  if (/거래량/.test(q)) {
    const vol = q.match(/거래량(?:이|은)?(?:평균(?:보다|대비)?)?(\d+(?:\.\d+)?)배(?!이하|미만)/);
    if (!vol && !/거래량(?:이)?(?:증가|급증)/.test(q)) return fail("거래량은 ‘거래량 2배 이상’처럼 20일 평균 대비 배수로 알려 주세요.");
    filters.volumeBasis = "volume";
    filters.minVolRatio = vol ? Number(vol[1]) : q.includes("급증") ? 2 : 1;
  }
  const investor = q.match(/외국인|기관/g);
  if (investor) {
    const days = q.match(/(\d+)(?:거래)?일연속/);
    const n = days ? Number(days[1]) : 1;
    if (investor.length > 1 || !/매수|매도|산종목|사는종목/.test(q) || n < 1 || n > 5 ||
        /(?:순?매수|순?매도)(?:액|가)?\d+억|(?:외국인|기관)(?:이)?\d+억|\d+(?:거래)?일(?:간|동안|중)/.test(q)) {
      return fail("사진 검색의 수급 조건은 한 주체의 오늘 순매수 또는 2~5일 연속 순매수·순매도를 지원해요.");
    }
    if (n === 1) {
      if (q.includes("매도")) return fail("사진에서 하루 수급은 순매수만 지원해요.");
      filters.buyer = investor[0] === "외국인" ? "foreign" : "institution";
    } else {
      filters.investor = investor[0] === "외국인" ? "foreign" : "institution";
      filters.investorSide = q.includes("매도") ? "sell" : "buy";
      filters.investorDays = n;
    }
  }
  return { count, filters };
}

/** 직전 차트를 다시 검색할 때 모델의 도구 선언에 없는 부가 조건도 유지한다. */
export function refineCandleQuery(text: string, lastQuery: string | undefined, raw: Record<string, unknown>) {
  const args = { ...raw };
  const prefix = "match_candles ";
  if (!lastQuery?.startsWith(prefix)) return { args };
  let prev: Record<string, unknown>;
  try {
    prev = JSON.parse(lastQuery.slice(prefix.length));
  } catch {
    return { args };
  }
  if (typeof prev?.pattern !== "string") return { args };
  const removal = text.match(/^(.+?)(?:빼고?|제거|해제|없이)/);
  const removed = removal?.[1].replace(/\s/g, "") ?? "";
  const changes = removal ? text.slice(removal[0].length) : text;
  const q = changes.replace(/\s/g, "");
  const parsed = parseCandleQuery(changes);
  if (parsed.error) return { args, error: parsed.error };
  const groups: [RegExp, string[]][] = [
    [/거래대금|거래액/, ["minTradeValueEok"]],
    [/외국인|기관|수급/, ["buyer", "investor", "investorDays", "investorSide"]],
    [/거래량/, ["volumeBasis", "minVolRatio"]],
    [/일선|이평|이동평균/, ["aboveMa", "belowMa"]],
    [/상승|하락|등락/, ["todayChange", "minTodayChangePct", "maxTodayChangePct"]],
    [/닮음|유사도|일치율|^['"]?\d+(?:\.\d+)?%/, ["minSimilarity"]],
    [/봉색|색상|색차이/, ["allowMiss"]],
    [/상위|개수/, ["limit"]],
    [/시장|코스피|코스닥/, ["market"]],
    [/ML/i, ["ml"]],
  ];
  for (const [label, keys] of groups) {
    const replace = keys.some(k => parsed.filters[k] != null) || label.test(removed);
    for (const k of keys) {
      if (replace) delete args[k];
      else if (prev[k] != null) args[k] = prev[k];
    }
  }
  if (/코스피.*코스닥|코스닥.*코스피|전체시장/.test(q)) delete args.market;
  if (!parsed.filters.limit && prev.limit == null) delete args.limit;
  args.pattern = prev.pattern;
  if (requestedCount(changes) != null) args.last = parsed.count;
  delete args.rangePct;
  return { args: Object.assign(args, parsed.filters) };
}

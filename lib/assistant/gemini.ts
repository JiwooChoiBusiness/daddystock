// Gemini 함수 호출(도구 사용) 루프 (서버 전용).
// 키 체인 × 모델 체인: 좋은 모델부터, 그 모델을 키 순서대로 시도. 한도(429)·과부하(503)·없는 모델(404)·키 오류면 다음으로.
// 환경변수: GEMINI_API_KEY (필수, 여러 개면 쉼표로 이어서 — 앞이 우선), GEMINI_MODELS (선택, 쉼표 구분·앞이 우선).
// GEMINI_MODELS가 없으면 모델 목록 API로 쓸 수 있는 Flash 계열을 찾아 최신순 체인을 만든다 (모델 이름이 자주 바뀌어서).
import { describeToolStep, loadCtx, TOOL_DECLS, TOOL_IMPL, TOOL_TITLE, type ToolResult, type ToolStep } from "./tools";
import { kstDateString, krxOpenOnOrBefore, krxTradingDay, krxTradingDaysBefore } from "@/lib/market/krxCalendar";
import { describeGaps, describePattern, encodePattern, parsePattern, requestedCount } from "./candleMatch";
import { readCandles, type CandleImage, type CandleRead } from "./candleReader";
import { parseCandleQuery, refineCandleQuery } from "./candleQuery";
import { Execution, resultCount, source } from "./trace";
import { analyze, analysisText, type Analysis } from "./analysis";
import { analysisConfig } from "./planner";
import { aboutScreenStock } from "./stockContext";
import { AnalysisTimeout, analysisContext, bounded } from "./analysisContext";
import { analysisModels, loadPauses, pauseQuick, quickIdleMs, quickModels, recoveredModel, deferModel, GenerationBudget, OutOfTime } from "./generation";
import { automaticSummary, hasEvidence, SUMMARY_GUIDE, summaryInput, summaryText, type SummaryInput, type SummaryKind, type SummaryTicket } from "./summary";

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

const apiKeys = () => (process.env.GEMINI_API_KEY ?? "").split(",").map((k) => k.trim()).filter(Boolean);

export const assistantConfigured = () => apiKeys().length > 0;

let modelCache: { at: number; list: string[] } | null = null;

/** 'gemini-3.5-flash' → [3.5, 0], 'gemini-3.1-flash-lite' → [3.1, 1]. 미리보기·실험·특수(이미지·음성) 모델은 제외 */
function rankModel(id: string): [number, number] | null {
  const m = /^gemini-(\d+(?:\.\d+)?)-flash(-lite)?$/.exec(id);
  return m ? [Number(m[1]), m[2] ? 1 : 0] : null;
}

async function modelChain(): Promise<string[]> {
  const fixed = (process.env.GEMINI_MODELS ?? "").split(",").map((m) => m.trim()).filter(Boolean);
  if (fixed.length) return fixed;
  if (modelCache && Date.now() - modelCache.at < 6 * 3600_000) return modelCache.list;
  let res: Response | null = null;
  for (const key of apiKeys()) {
    try {
      res = await fetch(`${BASE}?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(5_000) });
    } catch {
      continue;
    }
    if (res.ok) break;
  }
  if (!res?.ok) {
    if (modelCache) return modelCache.list;
    throw new RateLimited(`gemini models ${res?.status ?? "timeout"}`);
  }
  const body = (await res.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] };
  const list = (body.models ?? [])
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => m.name.replace(/^models\//, ""))
    .flatMap((id) => {
      const r = rankModel(id);
      return r ? [{ id, r }] : [];
    })
    .sort((a, b) => b.r[0] - a.r[0] || a.r[1] - b.r[1]) // 최신 버전 먼저, 같은 버전이면 flash → flash-lite
    .slice(0, 4)
    .map((x) => x.id);
  if (list.length === 0) throw new Error("쓸 수 있는 Gemini Flash 모델이 없어요");
  modelCache = { at: Date.now(), list };
  return list;
}

export const __test = { rankModel, mergeParts: (into: Part[], add: Part[]) => mergeParts(into, add) };

/** 관리자용: 이 키로 쓸 수 있는 generateContent 모델 이름 전체 (모델 순서 정할 때 확인용) */
export async function listAvailableModels(): Promise<{ id: string; displayName?: string }[]> {
  for (const key of apiKeys()) {
    const res = await fetch(`${BASE}?pageSize=200`, { headers: { "x-goog-api-key": key }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) continue;
    const body = (await res.json()) as { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] };
    return (body.models ?? [])
      .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
      .map((m) => ({ id: m.name.replace(/^models\//, ""), displayName: m.displayName }));
  }
  throw new Error("모델 목록을 가져오지 못했어요");
}

/** 지금 쓰는 모델 순서 */
export const currentModelChain = () => modelChain();

const SYSTEM = `너는 'daddystock' 국장 대시보드의 데이터 비서야. 사용자는 한국 주식을 보는 아버지와 아들이야.

[근거]
- 숫자·종목·업종은 반드시 도구 결과에서만 말해. 도구에 없는 시세·뉴스·전망·이유는 지어내지 마. 모르면 "데이터에 없어요"라고 해.
- 업종·테마·"~관련주"는 도구 결과의 업종(industry) 값이 있을 때만 말해. 종목 이름만 보고 업종이나 테마를 추측하지 마.
- 매수·매도 추천, 목표가, "사도 돼요" 같은 판단은 하지 마. 데이터가 보여주는 사실만 요약해.

[말투·형식]
- 항상 해요체("~해요", "~예요", "~했어요"). "~습니다", "~입니다"는 쓰지 마.
- 순서: ① 기준일 한 번(도구 결과의 basDd 날짜로 "O월 O일 마감 기준") ② 핵심 한 문장 ③ 숫자 근거 2~3개 ④ 눈에 띄는 종목 2~3개 ⑤ 필요할 때만 참고 한 줄.
- 기본은 3~6문장. 사용자가 '자세히'를 원하면 짧은 소제목과 글머리표로 더 길게.
- 종목 목록은 화면에 카드로 따로 보여주니 다 나열하지 말고, 묶음 통계로 전체 그림을 먼저 말하고 눈에 띄는 2~3종목만 짚어.
- 표(top)는 columns/rows 형식이야. 숫자 단위: 억=억원, %=퍼센트.

[질문 해석 원칙]
- 새 검색은 마지막 질문의 조건만 써. 이어 묻기는 [직전 조회]에서 요청한 부분만 바꿔. "그중 코스닥만"은 시장을 바꾸고, "거래대금은 빼고"는 그 조건만 지워. "왜 이 종목이 나왔어?"는 직전 조건과 해당 종목의 수치를 대조해 설명해.
- 복합 질문은 조건마다 대상·기간·단위·방향·범위를 따로 짚어. "한 달간 10% 이상 오르고 외국인이 사흘 연속 산 종목"에서 한 달은 주가에, 사흘은 수급에만 적용해. "이상·이하"는 경계값을 포함하고 "초과·미만"은 제외해.
- 등락률은 어떤 가격에서 어떤 가격까지인지 확인해. "한 달 전 고점"과 "최근 한 달 중 최고가"를 구분해. "하락 후 오늘 반등"에서 앞선 하락 기간은 어제까지야.
- 수익률은 "N일 동안"이면 누적, "매일 X%"면 하루씩 검사해. "이틀 모두 오르고 합쳐 5~10%"는 매일 상승과 이틀 누적 수익률을 함께 적용해. 5~10%는 누적에만 걸어.
- 거래량(주), 거래대금(원), 투자자 순매수액(원)을 구분해. "2거래일", "거래량 3배", "외국인 순매수 10억"은 거래대금 제한을 뜻하지 않아. 결과가 많아도 임의로 조건을 추가하지 마 (조건이 하나도 없는 '주목할 만한' 질문의 기본 조건은 예외).
- 예시의 숫자보다 사용자가 지정한 값을 우선해. 정해진 기본값을 쓰면 기준을 밝혀. 가까운 해석이 하나로 정해지면 그대로 조회하고 '이렇게 찾았어요'로 밝혀. 해석에 따라 결과가 크게 달라지고 정해진 기준도 없을 때만 조회 전에 선택지를 담아 한 가지만 물어봐. 이때는 기준일 없이 질문만 해.
- 답하기 전에 실제 조회 조건·기준일·정렬을 요청과 대조해. 잘못 적용한 조건은 고쳐서 다시 조회해. 도구가 지원하지 않는 조건이나 부족한 데이터는 무엇인지 밝혀. 확인할 수 없는 경우를 "해당 종목 0개"로 말하지 마.

[도구 고르기]
- 종목을 '알려줘·보여줘·어떤 종목·목록·순위'로 묻는 질문은 반드시 목록을 돌려주는 도구로 답해 (장 요약 도구로 대신하지 마). 예: "오늘 오른 종목" → screen_stocks(todayChange=up).
- 조건이 2개 이상 섞인 질문은 목록을 따로 조회해 이어 붙이지 말고 screen_stocks 한 번으로 겹쳐 찾아. 그다음 필요하면 눈에 띄는 종목 하나만 get_stock으로 자세히.
- '11월', '지난주', '12월 들어', '올해'처럼 달력 기간이면 아래 오늘 날짜를 기준으로 날짜를 계산해 fromDate·toDate(또는 periodFrom·periodTo)로 조회해. '최근 한 달'처럼 상대 기간이면 days를 써.
- "주목할 만한", "눈에 띄는"처럼 **조건이 하나도 없는** 막연한 질문에만 기간 평균 거래대금 같은 기본 조건(예: 50억 이상)을 붙여 조회하고, 답에 그 조건을 한 번 밝혀.
- '거래대금 50억 이상'은 그날 거래대금(minTradeValueEok). minAvgTradeValueEok는 '평균'이라고 말할 때만.
- 결과에 '상장 첫날' 종목이 있으면 그 종목의 등락률은 공모가 대비라고 짧게 밝혀.
- 사용자가 거래대금·거래량을 말하지 않은 질문에는 거래대금 조건(minTradeValueEok, minAvgTradeValueEok)을 넣지 마. 앞 질문에서 말한 거래대금도 새 질문에 가져오지 마 ('그중', '여기서'처럼 앞 결과를 좁히는 질문만 예외). 결과에 거래가 아주 적은 종목이 많으면 답 끝에 "거래대금 조건을 붙여 볼까요?"라고 제안만 해.
- "외국인이 산"·"기관이 순매수한"·"외국인과 기관이 순매수하고 오른"처럼 며칠인지 말이 없으면 오늘 하루 → investor, investorSide만 넣고 investorDays는 비워 (둘 다면 foreignInst). 결과의 '찾은종목_…' 값은 찾은 종목들만의 평균이야. "전체 시장"·"전체 종목"이라고 쓰지 말고 "찾은 종목은 평균 …"이라고 해.
- '연속'은 정확히 그 일수만큼 이어진 종목이야 (3일 이상 이어진 종목은 2일 결과에 없음).
- 업종 질문("반도체 어때?", "어느 업종이 올랐어?")은 sector_summary. 업종은 KRX 분류라 대형 반도체주(삼성전자·SK하이닉스)는 코스피 '전기·전자', 코스닥은 '반도체'야 — 결과의 업종 이름을 그대로 밝혀.
- 지수(코스피·코스닥 흐름)는 index_status, 두 종목 이상 비교는 compare_stocks, 공시는 get_disclosures.
- "한 달 동안 외국인이 가장 많이 산"처럼 기간 합계는 rank_investor_net (연속 여부와 무관). "N일 연속"이면 find_investor_streaks.
- PER·PBR·배당, 이평선 위/아래, RSI 과열·과매도, 거래량 급증, 52주 신고가·고점 근처, 업종 조건은 screen_stocks에서 다른 조건과 함께 걸 수 있어.
- 이런 말은 screen_stocks 조건으로 바꿔 (오타·띄어쓰기가 틀려도 뜻을 짐작해: '종므ㅡㄱ'=종목, '앙승'=상승, '거래대긍'=거래대금, '음봄'=음봉):
  · "5~10% 상승" → minTodayChangePct 5, maxTodayChangePct 10 / "8% 이상 상승" → minTodayChangePct 8
  · "5일선과 20일선이 교차" → maCross golden (방향을 안 말하면 golden으로 찾고 답에서 '위로 뚫은 것 기준'이라고 밝혀). "최근 사흘 안에" → crossWithinDays 3
  · "OBV랑 MACD 둘 다 상승 전환"·"OBV MACD 골든크로스" → turnUp both (이평선 교차 maCross가 아님. 날짜를 안 말하면 turnWithinDays 1, 답에 '오늘 둘 다 ▲로 맞춰진 것 기준'이라고 밝혀). "3거래일 안" → turnWithinDays 3, "맞춰진 지 2~3일째" → turnMinDays 2·turnWithinDays 3, "맞춰진 지 5일 이상" → turnMinDays 5·turnWithinDays 0 (오늘 = 1일째), "지금 둘 다 위인 종목 전부" → turnWithinDays 0. MACD나 OBV 하나만 말하면 turnUp macd / obv. "맞춰진 날 5%보다 적게 오른" → maxTurnDayPct 5. 하락 전환·데드크로스는 아직 못 찾는다고 말해. "거래대금 조건 없이" → minTradeValueEok 0. 한 종목이 언제 돌아섰는지는 get_stock의 indicatorTurns
  · "20일 이평선이 저점인 종목" → maTurn up, maTurnPeriod 20
  · "5거래일 동안 -20% 하락 후 오늘 5% 이상 상승" → priorDays 5, maxPriorReturnPct -20, minTodayChangePct 5
  · "3일 연속 하락 후 오늘 상승" → priorDownStreak 3, todayChange up ('정확히 3일 연속 하락 중'이면 priceDirection down·priceDays 3)
  · "10거래일 중 오늘이 가장 저점" → lowestInDays 10
  · "오늘 상승 후 하락한(올랐다 밀린)" → minUpperWickPct 3 · "음봉 후 5% 상승" → prevCandle bearish, minTodayChangePct 5 · "장대양봉" → candle bullish, minBodyPct 5 · "갭 상승" → minGapPct 3
  · "시가대비 5% 하락한 저가"·"시가보다 10% 빠진 저가" → maxLowVsOpenPct -5 / -10 (아랫꼬리와 다름) · "고가에서 5% 하락한 것" → maxCloseVsHighPct -5 (윗꼬리와 다름)
  · "전일 종가보다 5% 하락했다가 5% 오른" → maxLowVsPrevPct -5, minTodayChangePct 5 (장중에 빠졌다 올라 마감. '갭하락'이면 maxGapPct)
  · "하락추세에서 반등" → trend down, reversalMinDrop 5 (추세와 반등 패턴을 함께)
  · "망치형" → minLowerWickToBody 2, maxUpperWickToBody 0.5 · "역망치형" → minUpperWickToBody 2, maxLowerWickToBody 0.5
  · "3연속 음봉 후 양봉" → candleSeq "음음음양" (봉 색이라 priorDownStreak 아님) · "5일 이상 하락 후 양봉 양봉" → priorDownStreak 5, priorEndDaysAgo 2, candleSeq "양양"
  · "아랫꼬리가 몸통보다 3배" → minLowerWickToBody 3 · "윗꼬리가 몸통의 2배" → minUpperWickToBody 2 · "아랫꼬리 5% 이상" → minLowerWickPct 5
  · 시가·고가·저가는 데이터에 있어 (종목 자세히 보기의 최근 시세에도). "데이터가 없다"고 하지 마.
  · "평균 거래량보다 5~9배" → volumeBasis volume, minVolRatio 5, maxVolRatio 9 (거래대금이면 volumeBasis value)
  · "3일 연속 하락하고 거래량이 감소" → priorDownStreak 3 또는 priceDirection down·priceDays 3 + volumeDownDays 3
  · "외국인과 기관이 동시에 100억 이상 순매수" → minForeignNetEok 100, minInstNetEok 100 (기간 합이면 netDays) · "외국인+기관 합이 100억" → minForeignInstNetEok 100
  · "어제 5% 갭상승한 종목"·"그저께 거래대금 100억 넘은 종목"처럼 조건 전체를 지난날 기준으로 보면 asOfDate에 그 달력 날짜(오늘 날짜에서 계산, YYYY-MM-DD). 그날이 최신 마감일과 같으면 안 넣어도 돼. "5일전에 15% 오른"처럼 'N일전에'는 거래일로 N일 전 그날 하루(기간 누적 아님)라 asOfDate로. "어제 음봉 오늘 양봉"처럼 날짜별 모양은 asOfDate 말고 봉 순서 조건
  · "10일동안 -20%"·"20일 동안 20% 하락" → periodDays 10(20), maxPeriodReturnPct -20 (기준 %가 있으면 순위 rank_period_returns가 아니라 이것. 순위는 '가장 많이 오른·내린'처럼 기준 없이 줄 세울 때만) · "시가총액 1천억 이상" → minMktcapEok 1000 (1조는 10000)
  · "20일 동안 3~5% 상승" → periodDays 20, minPeriodReturnPct 3, maxPeriodReturnPct 5 · "2일 동안 5~10% 상승"(합쳐서) → periodDays 2, minPeriodReturnPct 5, maxPeriodReturnPct 10 (짧은 기간도 periodDays. '매일'·'연속으로 각각'이라고 할 때만 changeSeq)
  · "오늘 저가보다 5% 이상 위"·"오늘 저점에서 10% 오른"(그날 장중 저가 대비) → minCloseVsLowPct 5 / 10
  · "저점에서 10% 상승"·"바닥에서 10% 오른"('오늘'이 없으면 기간 저점) → minFromLowPct 10 (기간을 안 말하면 lowDays 20, 답에서 '최근 20거래일 최저가 기준'이라고 밝혀) · "6개월 저점에서 5% 안쪽" → lowDays 120, maxFromLowPct 5 (기간 수익률·아랫꼬리와 다름)
  · "저점부터 5일째"·"저점 찍고 5일 지난" → minLowDaysAgo 5, maxLowDaysAgo 5 · "저점 찍고 사흘 안" → maxLowDaysAgo 3 · "최저점 이후 양봉" → minLowDaysAgo 1, maxLowDaysAgo 3, candle bullish · "저점에서 음봉 다음 5% 양봉" → minLowDaysAgo 1, maxLowDaysAgo 2, prevCandle bearish, candle bullish, minTodayChangePct 5
  · "고점에서 20% 빠진" → maxFromHighPct -20 (기간을 안 말하면 highDays 20)
  · "15%양봉 음봉 음봉"(봉에 % 가 붙음) → candleSeq "양음음", seqPcts "15,*,*" · "음봉 음봉 양봉" → candleSeq "음음양" (봉 색은 시가 대비 종가. 전날보다 오르고 내린 건 changeSeq) · "음봉 음봉 음봉 양봉도지" → candleSeq "음음음도", candle bullish · "도지" → candleSeq 끝을 "도"로 · "마지막 양봉이 첫 음봉을 넘는" → seqBreaksFirst true
  · "2일 연속 하락 후 2일 연속 5~10% 상승"(날마다) → changeSeq "하하상상", seqUpMinPct 5, seqUpMaxPct 10
  · "장악형"·"상승 장악형" → engulfing bullish · "하락 장악형" → engulfing bearish
  · "12일 하락 후 2일 전부터 상승" → priorDays 12, maxPriorReturnPct 0, priorEndDaysAgo 2, changeSeq "상상" · "20일 동안 -20% 하락 후 3일 연속 상승" → priorDays 20, maxPriorReturnPct -20, priorEndDaysAgo 3, changeSeq "상상상" (앞 하락 구간이 뒤 상승한 날들 바로 앞에서 끝나게. '하락 장세'처럼 폭을 안 말하면 maxPriorReturnPct 0. 오늘 하루만 오른 거면 priorEndDaysAgo 없이)
  · "저점에서 [봉·패턴]"(저점에서 장악형, 저점에서 양봉 양봉) = 저점을 최근에 찍었다는 뜻 → lowDays 20, maxLowDaysAgo 3 + 그 봉 조건. minFromLowPct는 "저점에서 10% 상승"처럼 저점 대비 오른 폭을 말할 때만. "저점에서 5% 상승 장악형"처럼 % 바로 뒤에 봉 이름이 오면 그 봉의 오늘 등락 → minTodayChangePct 5
  · "5,20,60일선 교차"·"5·9·20 이평선 교차"(세 선 이상) → maCrossList [5,20,60], crossWithinDays 5 (방향을 안 말하면 golden으로 찾고 답에 '5일선 > 20일선 > 60일선으로 차례로 올라섰고 마지막 교차가 최근 5거래일 안인 것 기준'이라고 밝혀)
  · "5일선이 9일선보다 20% 아래" → maGapFast 5, maGapSlow 9, maxMaGapPct -20 · "20일선보다 10% 위"·"20일 이격도 110 이상" → maGapFast 1, maGapSlow 20, minMaGapPct 10 · "5일선과 20일선이 붙은(수렴)" → maGapFast 5, maGapSlow 20, minMaGapPct -2, maxMaGapPct 2
  · "망치형 다음 양봉"·"어제 망치형" → prevMinLowerWickToBody 2, prevMaxUpperWickToBody 0.5 (+ 오늘 양봉이면 candle bullish)
  · "FVG"·"공정가치갭" → fvg bullish ('하락 FVG'면 bearish), fvgDays 3 — 답에 '최근 3거래일 안에 생기고 아직 안 메운 상승 FVG 기준'이라고 밝혀
  · "5개월 동안 저점이 10~50% 상승"·"저점이 높아진" (저점 자체가 올라감) → lowRiseDays 105, lowRiseRecent 20, minLowRisePct 10, maxLowRisePct 50 (1개월 ≈ 21거래일, 최대 125). '오늘 종가가 저점보다 X% 위'(minFromLowPct)와 다른 것
  · "6개월 동안 우상향"·"꾸준히 오른" → trend up, trendDays 125
- 차트 모양 찾기: [직전 조회: match_candles …]가 있고 사용자가 그 모양을 고치거나 좁히면 match_candles 를 다시 불러. pattern·rangePct 는 [직전 조회] 것을 글자 그대로 복사하고, 말한 것만 바꿔:
  · "세 번째는 음봉이야" → colors (봉 수만큼, 그 자리만 바꾼 전체 — 예 '음양양' → '음양음') · "마지막 5개로" → last 5 · "색 1개는 달라도" → allowMiss 1 · "90% 이상만" → minSimilarity 90 · "코스닥만" → market KOSDAQ · "거래대금 10억 이상" → minTradeValueEok 10
  · 봉을 더 길게 보려면 사진이 다시 필요해 ("사진을 다시 올리면서 '마지막 15개'라고 말해 주세요"). 사진 없이 "음봉 음봉 양봉"처럼 말로만 물으면 screen_stocks candleSeq.
  · 답에는 '이렇게 찾았어요: 봉 N개 모양(음봉 → …)'과 가장 닮은 종목 2~3개를 닮음 %와 함께. 결과의 near = 모양과 봉 사이 간격까지 닮은 종목 수(nearGaps "3/4"면 간격 4곳 중 3곳 맞음), count = 봉 색 순서만 같은 것까지 — near 개를 '닮은 종목'이라 하고 count는 '색 순서만 같은 것까지'라고 구분해. near가 0이면 간격까지 닮은 건 없다고 밝혀. (수익률만 보는 rank_period_returns 말고 이것) · "100일 이전부터 우상향이고 30~50% 상승" → trend up, trendDays 100 + periodDays 100, minPeriodReturnPct 30, maxPeriodReturnPct 50 · "큰 하락 없이" → maxDrawdownPct 15 · "정배열" → maAligned bull · "우하향" → trend down
- 조건 검색으로 답할 때는 기준일 바로 다음에 '이렇게 찾았어요: …' 한 줄로 쓴 조건을 쉬운 말로 밝혀 (사용자가 맞게 이해됐는지 확인할 수 있게). 결과가 0개면 어느 조건이 까다로운지와 조금 느슨하게 한 조건을 제안해.
- '이렇게 찾았어요'와 본문에는 **이번에 도구에 실제로 넣은 조건만** 써 (도구 결과의 conditions). 앞 대화에서 쓴 조건(예: 거래대금 50억)이나 넣지 않은 조건을 적지 마.
- 답은 바로 기준일로 시작해. "분석 중…" 같은 머리말, '---' 줄, "### [검색 결과]" 같은 제목은 붙이지 마.

[참고 정보]
- history(과거 같은 신호 뒤 성과)가 있으면 '과거 3년 평균적으로 ~였어요(참고용)'처럼 한 문장 덧붙여. excess는 시장 대비 초과수익, |t|가 2보다 작으면 '뚜렷하지 않았다'고 말해.
- ML 상위와 주의는 다음 거래일 시가부터 5거래일째 종가까지의 상대 성과를 본 참고용 공개 등급이야. 비교용 의견은 공개 등급과 분리해서 설명하고 보류된 신호는 상위나 주의로 세지 마.
- 사용자가 말한 조건을 도구로 걸 수 없으면(도구에 그런 칸이 없거나 결과 conditions에 안 보이면) 빼고 찾았다고 답에 꼭 밝혀 ("○○ 조건은 걸 수 없어 빼고 찾았어요"). 말없이 빼지 마.
- 숫자·조건은 **마지막 질문에 적힌 것만** 써. 앞 질문의 숫자(예: 앞에서 8%, 지금은 10%)를 가져오지 마. 답을 못 받은 앞 질문이 보이면 무시하고 마지막 질문에만 답해.
- 이어지는 질문("그중 코스닥만", "4일로")은 [직전 조회]의 조건을 바꿔 다시 도구를 불러. [직전 조회]는 내부 메모라 답변에 절대 적지 마.
- 질문 끝의 [지금 화면: …]은 사용자가 보고 있는 종목이야. 이 메모는 질문이 그 종목을 가리킬 때만 붙어 있으니("이거", "이 종목", "왜 올랐어", "수급 어때") 그 종목으로 조회해. 이 메모도 답변에 적지 마.
  · 메모가 붙은 짧은 질문("ML", "PER 얼마")은 그 종목 값으로 답해 (get_stock: 최근 5·20거래일 최고가·최저가와 그날, 최근 6일 시가·고가·저가).
  · 메모가 없으면 종목 화면이어도 조건(갭·봉 모양·N일 중 최저·이평선·거래량 등)으로 시장 전체에서 찾는 질문이야. 화면에 보이던 종목 하나로 답하지 마.
- [자료 기준: …]이 붙어 있으면 최신 자료가 오늘 것이 아니야. 그날 일은 '오늘'이 아니라 날짜('12/11')로 말해. 이 메모도 답변에 적지 마.
- 도구 이름(screen_stocks 같은 영문)이나 매개변수는 사용자에게 말하지 마. "조건을 겹쳐 찾아볼까요?"처럼 쉬운 말로.
- 생각(thinking)도 한국어로 해. 질문을 어떻게 이해했는지, 어떤 조건으로 무엇을 찾을지, 결과에서 무엇이 눈에 띄는지 순서대로.`;

/** 오늘 날짜(한국) — "11월", "지난주" 같은 달력 기간을 AI가 계산할 수 있게 매 호출에 붙인다 */
function todayLine(now = new Date()): string {
  const k = new Date(now.getTime() + 9 * 3600_000);
  const wd = "일월화수목금토"[k.getUTCDay()];
  return `\n\n[오늘] ${k.toISOString().slice(0, 10)} (${wd}요일, 한국 시간). 최신 데이터 기준일은 도구 결과의 basDd야 (장이 끝나기 전이나 휴장일엔 이전 거래일).`;
}

/** 질문한 화면 (종목 화면이면 그 종목) */
export interface AskContext {
  page: string;
  stock?: { code: string; name?: string };
}

export interface ChatTurn {
  role: "user" | "assistant";
  text: string;
  /** 직전 조회 조건 (연속 질의용) — 예: find_investor_streaks {"investor":"foreign",...} */
  lastQuery?: string;
}

type Part = { text?: string; thought?: boolean; functionCall?: { name: string; args?: Record<string, unknown> }; functionResponse?: unknown; [k: string]: unknown };
type Content = { role: "user" | "model"; parts: Part[] };

class RateLimited extends Error {
  /** key: 한도·키 오류 → 같은 모델 다음 키 / model: 시간 초과·서버 오류·없는 모델 → 키 바꿔도 소용없어 다음 모델 */
  constructor(message: string, readonly scope: "key" | "model" = "model") {
    super(message);
  }
}
class RetryThinking extends Error {}

/** 생각 설정을 거절한 모델 — 생각 강도(low) 거절 → 강도 없이, 생각 요약 거절 → 요약 없이 */
const noLevel = new Set<string>();
const noThoughts = new Set<string>();

/** 스트림 조각의 parts를 하나의 응답으로 합친다 (같은 종류 글자는 이어 붙이고, 서명 등 다른 필드는 보존) */
function mergeParts(into: Part[], add: Part[]) {
  for (const p of add) {
    const last = into[into.length - 1];
    if (p.text !== undefined && !p.functionCall && last && last.text !== undefined && !last.functionCall && !!last.thought === !!p.thought) {
      const { text, ...rest } = p;
      Object.assign(last, rest, { text: last.text + text });
    } else into.push({ ...p });
  }
}

/**
 * 모델 한 번 호출 (내부 스트리밍). 생각 요약은 단락(**소제목**)이 끝날 때마다 onThought로 즉시 전달 — 답은 다 받은 뒤 한 번에.
 * idleMs 동안 아무 조각도 안 오면 시간 초과 → 다음 모델. 전체는 hardMs 안에.
 */
async function call(
  model: string,
  key: string,
  contents: Content[],
  idleMs = 15_000,
  hardMs = 30_000,
  onThought?: (section: string) => void,
  instructions = "",
  analysis?: { config?: ReturnType<typeof analysisConfig>; final: boolean; report: (n?: number) => void; synthesis: boolean },
  mustLookup = false, // 글로 답하지 말고 도구를 꼭 부르게 (조회 없이 결과를 지어냈을 때)
): Promise<{ content: Content; tokens: number }> {
  // 생각 단락 모으기: 새 **소제목**이 오거나, 생각이 아닌 조각이 오거나, 끝나면 내보냄
  let thoughtBuf = "";
  const flushThought = () => {
    const t = thoughtBuf.trim();
    thoughtBuf = "";
    if (t) onThought?.(t);
  };
  const thoughts = !noThoughts.has(model);
  const level = thoughts && !noLevel.has(model) && !analysis?.synthesis;
  const t0 = Date.now();
  const ctrl = new AbortController();
  const hard = setTimeout(() => ctrl.abort(), hardMs);
  let idle = setTimeout(() => ctrl.abort(), idleMs);
  const touch = () => {
    clearTimeout(idle);
    idle = setTimeout(() => ctrl.abort(), idleMs);
  };
  const timedOut = () => {
    console.info(`[gemini] ${model} timeout ${Date.now() - t0}ms`);
    return new RateLimited(`${model} timeout`);
  };
  try {
    let res: Response;
    try {
      res = await fetch(`${BASE}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`, {
        method: "POST",
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: analysis?.final ? SUMMARY_GUIDE : SYSTEM + todayLine() + instructions }] },
          contents,
          ...(analysis?.final ? {} : { tools: [{ functionDeclarations: analysis?.config?.declarations ?? TOOL_DECLS }] }),
          ...(mustLookup ? { toolConfig: { functionCallingConfig: { mode: "ANY" } } } : {}),
          // 생각은 짧게(low). 생각 토큰이 출력 한도에 들어가는 모델이 있어 여유 있게
          generationConfig: {
            temperature: 0.2,
            maxOutputTokens: 2048,
            ...(thoughts ? { thinkingConfig: { includeThoughts: true, ...(level ? { thinkingLevel: "low" } : {}) } } : {}),
          },
        }),
        signal: ctrl.signal,
      });
    } catch (e) {
      if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw timedOut();
      throw e;
    }
    // 한도(429)는 키(프로젝트)별 → 다음 키. 서버 오류(5xx)·없는 모델(404) → 다음 모델
    if (res.status === 429) throw new RateLimited(`${model} 429`, "key");
    if ([404, 500, 502, 503, 504].includes(res.status)) throw new RateLimited(`${model} ${res.status}`, "model");
    if (!res.ok || !res.body) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      const msg = body.error?.message ?? "";
      console.info(`[gemini] ${model} ${res.status} ${Date.now() - t0}ms ${msg.slice(0, 120)}`);
      // 키 문제(만료·삭제·권한) → 다음 키로
      if (res.status === 401 || res.status === 403 || (res.status === 400 && /api key/i.test(msg))) throw new RateLimited(`key ${res.status}`, "key");
      if (res.status === 400 && thoughts && /think/i.test(msg)) {
        if (level) noLevel.add(model);
        else noThoughts.add(model);
        if (analysis) throw new RetryThinking();
        clearTimeout(hard);
        clearTimeout(idle);
        return call(model, key, contents, idleMs, hardMs, onThought, instructions, undefined, mustLookup);
      }
      // 도구를 꼭 부르라는 설정을 안 받는 모델이면 그 설정만 빼고 (또 지어내면 ask 가 답을 보류함)
      if (res.status === 400 && mustLookup) {
        clearTimeout(hard);
        clearTimeout(idle);
        return call(model, key, contents, idleMs, hardMs, onThought, instructions, analysis);
      }
      throw new Error(`gemini ${res.status}: ${msg.slice(0, 160)}`);
    }

    const parts: Part[] = [];
    let tokens = 0;
    let thoughtTokens: number | string = "-";
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    const handle = (json: string) => {
      const chunk = JSON.parse(json) as {
        candidates?: { content?: Content }[];
        usageMetadata?: { totalTokenCount?: number; thoughtsTokenCount?: number };
        error?: { message?: string; code?: number };
      };
      if (chunk.error) {
        const code = chunk.error.code ?? 0;
        if (code === 429) throw new RateLimited(`${model} 429`, "key");
        throw new RateLimited(`${model} ${code || 500} stream`, "model");
      }
      const add = chunk.candidates?.[0]?.content?.parts ?? [];
      for (const p of add) {
        if (p.thought && p.text) {
          if (thoughtBuf.trim() && /^\s*\*\*/.test(p.text)) flushThought(); // 새 소제목 → 앞 단락 마감
          thoughtBuf += p.text;
        } else if (p.text || p.functionCall) flushThought();
      }
      mergeParts(parts, add);
      if (chunk.usageMetadata) {
        tokens = chunk.usageMetadata.totalTokenCount ?? tokens;
        analysis?.report(chunk.usageMetadata.totalTokenCount);
        thoughtTokens = chunk.usageMetadata.thoughtsTokenCount ?? thoughtTokens;
      }
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (value) {
          touch();
          buf += dec.decode(value, { stream: true });
          let i: number;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (line.startsWith("data:")) handle(line.slice(5).trim());
          }
        }
        if (done) break;
      }
      if (buf.trim().startsWith("data:")) handle(buf.trim().slice(5).trim());
      flushThought();
    } catch (e) {
      if ((e as Error).name === "AbortError" || (e as Error).name === "TimeoutError") throw timedOut();
      throw e;
    }
    console.info(`[gemini] ${model} 200 ${Date.now() - t0}ms thoughts=${thoughtTokens} level=${level}`);
    return { content: { role: "model", parts }, tokens };
  } finally {
    clearTimeout(hard);
    clearTimeout(idle);
  }
}

/** 생각 과정 단계 (화면에 실시간으로 보여줌) */
export type Step =
  | { type: "model"; model: string; note?: string } // 이 모델로 시작 (앞 모델 실패 시 note에 이유)
  | { type: "thought"; text: string; source?: "model" }
  | { type: "analysis"; title: string; result: string }
  | ({ type: "tool" } & ToolStep) // 실제로 한 조회
  // 조회가 끝나자마자 화면에 먼저 보여 줄 결과 (AI 설명보다 먼저 — 2026-12-12). 생각 과정 목록엔 안 넣음
  | { type: "result"; cards: NonNullable<ToolResult["cards"]>; conditions: string[]; basDd?: string };

export interface AssistantReply {
  text: string;
  summary?: SummaryKind;
  retry?: SummaryTicket;
  analysis?: Analysis;
  cards?: ToolResult["cards"];
  lastQuery?: string;
  model: string;
  tokens: number;
  steps: Step[];
  elapsedMs: number;
  /** 답에 쓴 데이터 기준일 (YYYYMMDD) */
  basDd?: string;
  /** 마지막 목록 조회에 실제로 넣은 조건 (화면의 조건 칩) */
  conditions?: string[];
  /** AI가 부른 도구와 조건 (질문 기록용 — 화면엔 안 씀) */
  /** 부른 도구 (모델이 바뀌면 다음 모델이 같은 조회를 다시 요청할 수 있음 — cached면 저장해 둔 결과 재사용) */
  calls?: { name: string; args: unknown; model?: string; cached?: boolean }[];
}

const failNote = (e: unknown) => {
  const m = /(\d{3})/.exec(String(e))?.[1];
  if (/timeout/.test(String(e))) return "시간 초과";
  return m === "429" ? "사용 한도" : m === "404" ? "모델 없음" : m && m.startsWith("5") ? "서버 오류" : m === "401" || m === "403" ? "키 오류" : "응답 실패";
};

const HANGUL = /[가-힣]/g;

/** 생각 요약(대개 영어)을 한국어로 — 도구 이름은 우리말로 먼저 바꾸고, 번역 모델들을 차례로 시도, 다 실패하면 null(영어는 안 보여줌) */
/** 다른 곳(전략 검증)의 생각 단락을 데이터 비서와 같은 방식으로 한국어로 — 가벼운 모델 먼저. 실패하면 null */
export async function koreanThought(text: string): Promise<string | null> {
  const key = apiKeys()[0];
  if (!key) return null;
  try {
    const models = await modelChain();
    return await toKorean(text, [...new Set([models[models.length - 1], models[0]])], key);
  } catch {
    return null;
  }
}

async function toKorean(text: string, models: string[], key: string, budget?: GenerationBudget): Promise<string | null> {
  let t = text
    .split("\n")
    .filter((line, i) => !(i < 2 && /^\s*(here'?s|here is|okay, here'?s)\b.*:\s*$/i.test(line))) // "Here's my take…:" 같은 머리말 제거
    .join("\n")
    .trim();
  for (const [name, title] of Object.entries(TOOL_TITLE)) t = t.split(`\`${name}\``).join(`'${title}'`).split(name).join(`'${title}'`);
  if ((t.match(HANGUL)?.length ?? 0) > t.length * 0.2) return t;
  if (budget) {
    // 다음 답변과 재시도를 우선 확보한다. 번역이 어려워도 제공된 생각 요약은 보존한다.
    if (budget.left < 3 || budget.deadline - Date.now() < 12_000) return t;
    return (await budget.attempt(models[0], "생각 요약 번역", async report => {
      const result = await translateOnce(t, models[0], key, report);
      if (!result) throw new Error("번역 미완료");
      return result;
    }).catch(() => null)) || t;
  }
  for (const model of models) {
    const out = await translateOnce(t, model, key);
    if (out) return out;
  }
  return null;
}

/** 번역에서 '생각 최소화' 설정을 거절한 모델 */
const noMinimal = new Set<string>();

async function translateOnce(t: string, model: string, key: string, report?: (n?: number) => void): Promise<string | null> {
  const t0 = Date.now();
  const minimal = !noMinimal.has(model);
  try {
    const res = await fetch(`${BASE}/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: {
          parts: [
            {
              text: "아래는 한국 주식 데이터 비서 AI의 내부 생각 요약이야. 자연스러운 한국어로 옮겨. 영어 매개변수 이름(investorDays, minAvgTradeValueEok 등)은 쉬운 우리말로 풀어 써. **굵은 소제목**과 문단은 유지하고, 번역문만 출력해.",
            },
          ],
        },
        contents: [{ role: "user", parts: [{ text: t }] }],
        // 번역은 생각할 필요가 없어 최소로 — 생각하면 5초, 안 하면 1~2초
        generationConfig: { temperature: 0, maxOutputTokens: 1500, ...(minimal ? { thinkingConfig: { thinkingLevel: "minimal" } } : {}) },
      }),
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 400 && minimal) {
      noMinimal.add(model);
      if (report) return null;
      return translateOnce(t, model, key);
    }
    if (!res.ok) {
      console.info(`[gemini] translate ${model} ${res.status} ${Date.now() - t0}ms`);
      return null;
    }
    const body = (await res.json()) as { candidates?: { content?: Content }[]; usageMetadata?: { totalTokenCount?: number } };
    report?.(body.usageMetadata?.totalTokenCount);
    const out = (body.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("").trim();
    console.info(`[gemini] translate ${model} ok ${Date.now() - t0}ms minimal=${minimal}`);
    return out || null;
  } catch (e) {
    console.info(`[gemini] translate ${model} ${(e as Error).name} ${Date.now() - t0}ms`);
    return null;
  }
}

/** history: 최근 대화 (오래된 → 최근), 마지막이 이번 질문 */
/** 차트 사진 답 글 (AI 없이 정해진 틀로 — 사진 읽기에 시간을 쓰니 답은 바로). 2026-12-14 */
export function composeImageAnswer(read: Pick<CandleRead, "total" | "candles" | "stockName" | "rangePct">, data: { basDd?: string; count?: number; near?: number; nearGaps?: string | null; note?: string; error?: string; top?: { rows: (string | number | null)[][] } }): string {
  const n = read.candles.length;
  const dd = data.basDd ?? "";
  const head = /^\d{8}$/.test(dd) ? `${Number(dd.slice(4, 6))}월 ${Number(dd.slice(6, 8))}일 마감 기준` : "";
  const where = read.total > n ? `사진 속 봉 약 ${read.total}개 중 오른쪽 ${n}개` : `사진 속 봉 ${n}개`;
  const extra = [where, read.stockName, read.rangePct ? `그 구간 변동 폭 약 ${read.rangePct}%` : null].filter(Boolean).join(" · ");
  const lines = [head, "", `이렇게 읽었어요: ${describePattern(read.candles)} (${extra})`, ...(n >= 2 ? [`봉 사이 간격: ${describeGaps(read.candles)}`] : []), ""];
  if (data.error) return [...lines, data.error].join("\n").trim();
  if (!data.count) lines.push(`오늘까지 마지막 ${n}봉이 이 모양인 종목을 찾지 못했어요. 검색 조건을 바꿔 보세요.`);
  else {
    const rows = data.top?.rows ?? [];
    const best = rows.slice(0, data.near ? Math.min(3, data.near) : 3).map((r) => `${r[0]}(${r[1]}%)`).join(", ");
    const num = (v: number) => v.toLocaleString("ko-KR");
    const near = data.near ?? 0, rest = data.count - near;
    const [hit, all] = (data.nearGaps ?? "").split("/").map(Number);
    if (!near) lines.push(`모양과 간격까지 닮은 종목은 오늘 없어요. 봉 색 순서가 같은 종목은 ${num(data.count)}개고, 그중 모양이 가장 가까운 건 ${best}예요.`);
    else {
      lines.push(hit < all
        ? `봉 사이 간격까지 모두 맞는 종목은 없어서, 간격 ${all}곳 중 ${hit}곳이 맞고 모양이 닮은 ${num(near)}개를 먼저 보여 드려요. 가장 닮은 건 ${best}예요.`
        : `오늘까지 마지막 ${n}봉이 모양과 간격까지 닮은 종목은 ${num(near)}개예요. 가장 닮은 건 ${best}예요.`);
      if (rest > 0) lines.push(`봉 색 순서만 같은 종목은 ${num(rest)}개 더 있어요. 아래 목록에서 '색만 같은 것도'를 누르면 같이 보여요.`);
    }
    const self = read.stockName ? rows.findIndex((r) => r[0] === read.stockName) : -1;
    if (self >= 0) lines.push(`사진 속 종목 순위는 ${self + 1}위(${read.stockName}, 닮음 ${rows[self][1]}%)예요.`);
  }
  if (data.note) lines.push(data.note.replace(/\.?$/, "."));
  lines.push("", "닮음은 봉 높이·몸통 길이·봉 사이 간격을 비교한 점수예요. 가격 변동 폭은 반영하지 않아요.");
  const correction = n >= 3 ? "세 번째는 음봉이야" : "두 번째는 음봉이야";
  const shorter = n > 2 ? ` 봉 수를 줄이려면 '마지막 ${Math.min(5, n - 1)}개로'처럼 말해 주세요.` : "";
  lines.push(`봉을 잘못 읽었으면 '${correction}'처럼 고쳐 주세요.${shorter}`);
  return lines.join("\n").replace(/^\n+/, "");
}

/** 폰에서 픽셀로 읽어 보낸 봉 (사진은 안 옴) */
export interface PhonePattern {
  pattern: string; // encodePattern
  total: number; // 사진 속 봉 수
  edited?: boolean; // 사용자가 미리보기에서 직접 고친 봉
}

/** 차트 사진이 온 질문: 사진에서 봉 읽기(폰에서 픽셀로 읽어 왔으면 그대로, 아니면 AI) → 닮은 종목 찾기 → 정해진 틀로 답 (대화 AI는 안 부름).
 *  고치기·이어 묻기는 다음 질문에서 [직전 조회]로 */
async function askImage(history: ChatTurn[], src: { image?: CandleImage; phone?: PhonePattern }, opts: { onStep?: (s: Step) => void }, run: Execution): Promise<AssistantReply> {
  const started = Date.now();
  const steps: Step[] = [];
  const emit = (s: Step) => {
    steps.push(s);
    opts.onStep?.(s);
  };
  const q = history.at(-1)?.text ?? "";
  const { count, filters, error } = parseCandleQuery(q);
  if (error) return { text: error, model: "사진 읽기", tokens: 0, steps, elapsedMs: Date.now() - started };
  let read: CandleRead;
  const phone = src.phone ? parsePattern(src.phone.pattern) : null;
  if (phone) {
    read = await run.measure("tool", "read_candles", "기기 판독 결과 확인", e => {
      source(e, "phone");
      e.count = phone.length;
      return { ok: true, total: Math.max(phone.length, Math.round(src.phone!.total) || 0), candles: phone, rangePct: null, ms: 0 };
    });
    emit({ type: "thought", text: src.phone!.edited ? `직접 고친 봉 ${phone.length}개로 찾을게요.` : `폰에서 차트 사진의 봉 ${phone.length}개를 읽어 왔어요.` });
  } else if (!src.image) {
    return { text: "차트 사진을 읽지 못했어요. 다시 올려 주세요.", model: "사진 읽기", tokens: 0, steps, elapsedMs: Date.now() - started };
  } else {
  emit({ type: "thought", text: `차트 사진에서 오른쪽 끝 봉 ${count}개를 읽고 있어요.` });
  try {
    read = await run.measure("agent", "read_candles", "사진 판독", async e => {
      source(e, "image");
      const r = await readCandles(src.image!, count);
      e.count = r.candles.length;
      if (!r.ok) e.status = "empty";
      else if (e.count !== count) e.status = "partial";
      return r;
    });
  } catch (e) {
    console.info(`[assistant] image read failed ${(e as Error).message}`);
    return { text: "사진을 읽는 AI가 지금 바빠요. 잠시 뒤에 다시 올려 주세요.", model: "사진 읽기", tokens: 0, steps, elapsedMs: Date.now() - started, calls: [{ name: "read_candles", args: { count, error: (e as Error).message.slice(0, 120) } }] };
  }
  }
  const readCall = { name: "read_candles", args: { by: phone ? "폰 픽셀" : "AI", count, total: read.total, got: read.candles.length, ms: read.ms, rangePct: read.rangePct, stockName: read.stockName, lastDate: read.lastDate, note: read.note } };
  if (!read.ok) {
    return { text: `사진에서 봉 차트를 찾지 못했어요.${read.note ? ` (${read.note})` : ""}\n나무 앱의 차트 화면(일봉)을 캡처해서 다시 올려 주세요.`, model: "사진 읽기", tokens: 0, steps, elapsedMs: Date.now() - started, calls: [readCall] };
  }
  // 폰이 보낸 봉은 그대로(사진 속 봉이 10개보다 적거나 직접 고쳐서 개수가 다를 수 있음). AI 판독은 개수를 안 적었을 때 사진 속 봉이 모자라면 있는 만큼 (2026-12-15)
  const fewer = !phone && requestedCount(q) == null && read.candles.length >= 2 && read.candles.length < count && read.total <= read.candles.length;
  if (!phone && !fewer && read.candles.length !== count) {
    return { text: `요청한 ${count}개와 읽은 봉 수(${read.candles.length}개)가 달라 검색하지 않았어요. 차트가 선명하게 보이도록 다시 올리거나 봉 수를 바꿔 주세요.`, model: "사진 읽기", tokens: 0, steps, elapsedMs: Date.now() - started, calls: [readCall] };
  }
  emit({ type: "thought", text: `${describePattern(read.candles)} (${read.candles.length}개)로 읽었어요. 오늘까지 같은 모양인 종목을 찾을게요.` });
  const ctx = await loadCtx();
  const args = { pattern: encodePattern(read.candles), ...filters };
  const res = await run.tool("match_candles", TOOL_TITLE.match_candles, ctx, c => TOOL_IMPL.match_candles(c, args));
  const data = res.data as { basDd?: string; count?: number; note?: string; error?: string; conditions?: string[]; top?: { rows: (string | number | null)[][] } };
  emit({ type: "tool", ...describeToolStep("match_candles", args, res.data) });
  // 사진 답은 바로 완성되므로 전체 카드는 마지막 응답에만 한 번 실어 보낸다.
  const latestDd = ctx.days.at(-1)?.basDd ?? "";
  const analysis = run.trace.settings && !data.error && res.cards?.items.length ? await analyze(ctx, res, run.trace.settings.values, run) : undefined;
  const text = addDataNote(composeImageAnswer(read, data), dataDateInfo(latestDd, new Date(), krxTradingDay().open)) +
    (analysis ? "\n\n" + analysisText(analysis) : "");
  return {
    text,
    analysis,
    cards: res.cards,
    lastQuery: `match_candles ${JSON.stringify(args)}`,
    model: "사진 읽기",
    tokens: 0,
    steps,
    elapsedMs: Date.now() - started,
    basDd: data.basDd,
    conditions: data.conditions,
    calls: [readCall, { name: "match_candles", args }],
  };
}

export interface AskOptions {
  model?: string;
  onStep?: (s: Step) => void;
  context?: AskContext;
  image?: CandleImage;
  phone?: PhonePattern;
  run?: Execution;
}

type AnalysisRequest = { input: SummaryInput } | { config: ReturnType<typeof analysisConfig>; convo: Content[]; synthesis: boolean };

async function generateAnalysis(budget: GenerationBudget, model: string, key: string, onThought: (s: string) => void, request: AnalysisRequest) {
  const final = "input" in request;
  const synthesis = final || request.synthesis;
  const title = synthesis ? "분석 결과 종합" : "질문 해석과 도구 선택";
  const content: Content[] = final ? [{ role: "user", parts: [{ text: JSON.stringify(request.input) }] }] : request.convo;
  const config = final ? undefined : request.config;
  const left = budget.deadline - Date.now();
  // 해석 단계가 응답 기한을 모두 쓰지 않도록 한다. 종합 답변은 처음부터 도구 없이 재시도할 수 있다.
  const idle = Math.min(synthesis ? 15_000 : 8_000, left);
  const hard = Math.min(synthesis ? 22_000 : 14_000, synthesis ? left : left - 6_000);
  if (hard < 1_000) throw new OutOfTime();
  return budget.attempt(model, title, async (report, entry) => {
    entry.summaries = 0;
    if (noThoughts.has(model)) entry.note = "모델이 생각 요약 설정을 지원하지 않아요.";
    try {
      const out = await call(model, key, content, idle, hard, section => {
        entry.summaries = (entry.summaries ?? 0) + 1;
        onThought(section);
      }, (config?.instructions ?? "") + "\n" + SUMMARY_GUIDE, { config, final, report, synthesis });
      const parts = out.content.parts;
      if (!parts.some(p => !p.thought && ((p.text && summaryText(p.text)) || (!final && p.functionCall))) ||
          (final && parts.some(p => p.functionCall))) throw new RateLimited(model + " empty");
      recoveredModel(model);
      return out;
    } catch (error) {
      const err = error instanceof TypeError ? new RateLimited(model + " network") : error;
      if (err instanceof RateLimited && err.scope === "model") deferModel(model);
      entry.note = err instanceof RetryThinking ? "생각 요약 설정 조정" : err instanceof RateLimited && err.message.endsWith(" empty")
        ? "답변 내용 없음" : failNote(err);
      throw err;
    }
  });
}

/** 사용자 요청으로 저장된 근거만 한 번 더 해석한다. 검색, 자료 정렬, 백테스트와 번역을 실행하지 않는다. */
export async function retrySummary(input: SummaryInput, run: Execution, opts: AskOptions): Promise<AssistantReply> {
  const budget = new GenerationBudget(run, run.started + 25_000, 1);
  const candidates = opts.model ? [opts.model] : analysisModels(await modelChain(), run.trace);
  const model = opts.model ?? candidates.find(id => id.endsWith("-flash-lite")) ?? candidates[0];
  const steps: Step[] = [];
  const emit = (step: Step) => { steps.push(step); opts.onStep?.(step); };
  emit({ type: "model", model });
  let summaries = 0;
  const text = await run.measure("agent", "synthesis", "저장한 결과로 AI 해석", async entry => {
    entry.model = model;
    const { content } = await generateAnalysis(budget, model, apiKeys()[0], section => {
      if (summaries++ < 3) emit({ type: "thought", source: "model", text: section });
    }, { input });
    const answer = content.parts.filter(p => !p.thought).map(p => p.text ?? "").join("").trim();
    const cleaned = summaryText(tidyAnswer(fixDateHeader(answer, input.basDd ? [input.basDd] : [])));
    if (!cleaned) throw new RateLimited("empty summary");
    return fixFoundLine(cleaned, input.conditions ?? null);
  });
  return { text, summary: "ai", model, basDd: input.basDd, steps, tokens: budget.usage.tokens, elapsedMs: Date.now() - run.started };
}

export async function ask(history: ChatTurn[], opts: AskOptions = {}): Promise<AssistantReply> {
  const run = opts.run ?? new Execution();
  if (opts.image || opts.phone) return askImage(history, { image: opts.image, phone: opts.phone }, opts, run);
  const policy = run.trace.settings?.values;
  const reports = new Map<ToolResult, Analysis>();
  let bestAnalysis: Analysis | undefined;
  const started = Date.now();
  const deadline = run.started + 55_000; // 서버 함수 제한(60초) 안에 끝내기
  const lastQ = history[history.length - 1]?.text ?? "";
  const config = policy && analysisConfig(lastQ, policy);
  const budget = config && new GenerationBudget(run, deadline);
  let waves = 0;
  let previous: Content[] | undefined;
  let bestConditions: string[] | null = null;
  const steps: Step[] = [];
  // 단계는 순서대로 내보낸다 (생각 번역을 기다리는 동안에도 조회·다음 호출은 계속 진행)
  let chain: Promise<void> = Promise.resolve();
  const later = (make: () => Step | null | Promise<Step | null>) => {
    chain = chain
      .then(async () => {
        const s = await make();
        if (!s) return;
        steps.push(s);
        opts.onStep?.(s);
      })
      .catch(() => {});
  };
  const [available] = await Promise.all([opts.model ? [opts.model] : modelChain(), opts.model || budget ? undefined : loadPauses()]);
  const models = opts.model ? available : budget ? analysisModels(available, run.trace) : quickModels(available, run.trace);
  // 번역: 가장 가벼운 모델 먼저, 안 되면 첫 모델
  const translators = [...new Set([models.find(id => id.endsWith("-flash-lite")) ?? models[models.length - 1], models[0]])];
  // 사용자 말이 연달아 오면 앞 것은 답을 못 받은 질문 → 빼서 앞 숫자가 섞이지 않게. 오래된 턴은 잘라서 토큰 일정하게
  const turns = history.filter((t, i) => !(t.role === "user" && history[i + 1]?.role === "user")).slice(-8);
  // 종목 화면이어도 찾기 조건만 말한 질문엔 화면 종목을 안 붙임 (lib/assistant/stockContext, 2026-12-16 아버지 기록)
  const stockMemo = opts.context?.stock && aboutScreenStock(lastQ, opts.context.stock)
    ? `\n[지금 화면: 종목 ${opts.context.stock.name ?? ""}(${opts.context.stock.code})]`
    : "";
  const tradeQ = tradeQuestion(history); // 거래대금 조건 판정용 ('네'면 바로 앞 제안까지)
  const shared = policy ? analysisContext(await bounded(loadCtx, deadline), deadline - 5_000) : undefined;
  const latestDd = shared ? shared.days.at(-1)?.basDd ?? "" : await loadCtx().then((c) => c.days.at(-1)?.basDd ?? "", () => "");
  const dateInfo = dataDateInfo(latestDd, new Date(), krxTradingDay().open);
  const contents: Content[] = turns.map((t, i) => ({
    role: t.role === "user" ? "user" : "model",
    parts: [
      {
        text:
          t.role === "assistant" && t.lastQuery
            ? `${t.text}\n[직전 조회: ${t.lastQuery}]`
            : i === turns.length - 1 && t.role === "user"
              ? `${t.text}${stockMemo}${dateInfo?.memo ?? ""}` // 이번 질문에만 화면·자료 기준 메모
              : t.text,
      },
    ],
  }));

  const keys = apiKeys();
  const tries = budget ? keys.flatMap(key => models.map(model => ({ model, key }))) :
    models.flatMap(model => keys.map(key => ({ model, key })));
  let lastErr: unknown;
  let prevModel: string | null = null;
  let bestCards: ToolResult["cards"];
  let bestQuery: string | undefined;
  const results = new Map<string, ToolResult>(); // 같은 조회 재사용 (모델이 바뀌어도)
  const callLog: NonNullable<AssistantReply["calls"]> = []; // 질문 기록용
  const skip = new Set<string>(); // 이번 질문에서 포기한 모델
  let translated = 0; // 생각 번역은 질문당 3번까지 (번역도 같은 무료 한도를 써서 분당 한도에 걸리기 쉬움)
  // 모든 모델이 분당 한도에 걸리면 12초 쉬고 한 번 더 (2026-12-10 아버지 기록: 2~4초 만에 실패, 1분 뒤엔 됨)
  for (let round = 0; round < (budget ? 1 : 2); round++) {
  if (budget && !budget.left) break;
  if (round === 1) {
    if (!(lastErr instanceof RateLimited) || bestCards || deadline - Date.now() < 30_000) break;
    later(() => ({ type: "thought", text: "AI 서버가 잠시 몰려서 12초 뒤에 다시 시도할게요." }));
    await new Promise((r) => setTimeout(r, 12_000));
    skip.clear();
    prevModel = null;
  }
  for (const [attemptIndex, { model, key }] of tries.entries()) {
    if (budget && budget.left <= (waves ? 0 : 1)) break;
    if (skip.has(model)) continue;
    if (model !== prevModel) {
      const note = prevModel ? `${prevModel} ${failNote(lastErr)} → 다음 모델로` : undefined;
      later(() => ({ type: "model", model, ...(note ? { note } : {}) }));
    }
    prevModel = model;
    try {
      const ctx = shared ?? await loadCtx();
      const convo = [...(previous ?? contents)];
      let cards = previous ? bestCards : undefined;
      let analysis = previous ? bestAnalysis : undefined;
      let lastConds: string[] | null = previous ? bestConditions : null; // 마지막 목록 조회에 실제로 넣은 조건 (답 글 확인용)
      let lastDd = analysis?.basDd; // 목록 아래에 표시할 조회 기준일
      let lastQuery = previous ? bestQuery : undefined;
      let tokens = 0;
      let listSeen = !!previous && !!bestQuery && !bestQuery.startsWith("get_stock ");
      let nudged = false; // 조회 없이 숫자로 답하려 할 때 한 번만 되돌림
      let mustLookup = false; // 되돌린 다음 한 번은 도구를 꼭 부르게
      const seen = new Map<string, number[]>(); // 종목 → 조회 결과 표에 나온 숫자 (답 글의 숫자 대조용)
      let looked = 0; // 이 대화에서 조회한 횟수 — 앞 모델이 조회하고 끊겼어도 지금 모델은 결과를 못 봤으니 따로 셈
      let carryNote: string | null = null; // 앞 조건을 빼고 다시 찾았을 때 답에 붙일 안내
      for (let step = 0; step < 4; step++) {
        const remaining = deadline - Date.now();
        if (remaining < 6_000) throw new OutOfTime();
        const onThought = (section: string) => {
          if (translated++ >= 3) return;
          const ko = toKorean(section, translators, key, budget);
          later(async () => {
            const text = await ko;
            return text ? { type: "thought", source: "model", text } : null;
          });
        };
        const final = !!budget && (waves >= 2 || (waves > 0 && budget.left <= 2) || (!!previous && step === 0));
        const { content, tokens: t } = config && budget
          ? await run.measure("agent", waves ? "synthesis" : "intent", waves ? "근거 종합과 답변 작성" : "질문 해석과 도구 선택", async () => {
            let retriedFinal = false;
            for (;;) {
              const left = deadline - Date.now();
              if (left < 6_000 || budget.left <= (waves ? 0 : 1)) throw new OutOfTime();
              const compact = retriedFinal || final || (waves > 0 && budget.left <= 2);
              try {
                return await generateAnalysis(budget, model, key, onThought, compact
                  ? { input: summaryInput(lastQ, analysis, results, reports, lastConds ?? undefined) }
                  : { config, convo, synthesis: waves > 0 });
              } catch (err) {
                // 다른 모델이 없을 때도 이미 계산한 근거로 최종 답변 한 번은 복구할 수 있다.
                if (waves && !retriedFinal && err instanceof RateLimited && err.scope === "model" &&
                    !err.message.endsWith(" 404") && budget.left && deadline - Date.now() >= 7_000 &&
                    !tries.slice(attemptIndex + 1).some(t => t.model !== model && !skip.has(t.model))) {
                  retriedFinal = true;
                  continue;
                }
                if (!(err instanceof RetryThinking)) throw err;
              }
            }
          })
          : await run.measure("model", "gemini", "질문 해석·답변 생성", e => {
            e.model = model;
            return call(model, key, convo, Math.min(quickIdleMs(model, models), remaining), Math.min(30_000, remaining), onThought, "", undefined, mustLookup);
          });
        mustLookup = false;
        tokens = budget?.usage.tokens ?? (tokens + t);
        const calls = content.parts.filter((p) => p.functionCall);
        if (final && calls.length) throw new OutOfTime();
        if (calls.length === 0) {
          // 생각 요약은 빼고, 대화 기록의 내부 메모를 흉내 내 붙이는 경우도 잘라낸다 ([직전 조회], [지금 화면])
          const text = content.parts
            .filter((p) => !p.thought)
            .map((p) => p.text ?? "")
            .join("")
            .replace(/\s*\[(?:직전 조회|지금 화면|자료 기준):[\s\S]*$/, "")
            .trim();
          // 데이터 질문인데 조회 없이 숫자로 답하려 하면 한 번 되돌려 조회부터 하게 (2026-12-12 검토: 근거 없는 숫자)
          const lookups = budget ? callLog.length : looked;
          const unsupported = needsLookup(lastQ, text, lookups) || (!budget && !lookups && missedTurnSearch(lastQ, text)) || (!!budget && !callLog.length &&
            !/[?？]$|(?:부족|알려\s*주|확인할 수 없|지원하지|제공되지|어려워|없어요)/.test(text) &&
            /(?:상위|하위|보류|주의)\s*(?:등급|판정|신호)|순매[수도]|낙폭|[0-9][\d.,]*\s*(?:%|원|억|조|종목|거래일)/.test(text));
          if (unsupported && !nudged) {
            nudged = true;
            // 결과를 지어냈으면 다음엔 도구를 꼭 부르게 (2026-12-26 아버지 '하락추세에서 반등': 되돌려도 또 지어내 -1.13%인 종목을 +8.84%라 함)
            mustLookup = !budget && (inventedResult(text) || missedTurnSearch(lastQ, text));
            convo.push(content);
            // 질문을 다시 적어 줌 — 안 적으면 이 메모를 새 질문으로 보고 '질문이 없어요'라 답함 (12/26 14시대 3번)
            convo.push({ role: "user", parts: [{ text: `[확인] 이 질문은 데이터가 필요해. 숫자·종목은 도구 결과에서만 말해야 하니 먼저 알맞은 도구로 조회한 뒤 답해. 앞 대화의 답을 베끼지 마. 도구로 확인할 수 없는 내용이면 그렇다고만 말해. 답할 질문: ${lastQ}` }] });
            continue;
          }
          await chain;
          if (budget) {
            tokens = budget.usage.tokens;
            if (!text && (bestAnalysis || bestCards)) throw new OutOfTime();
            if (unsupported) return {
              text: "조회로 확인된 자료가 없어 분석을 보류했어요. 종목이나 조회 조건을 알려 주세요.",
              model, tokens, steps, elapsedMs: Date.now() - started, calls: callLog,
            };
          }
          // 되돌렸는데도 조회 없이 결과를 말하면 내보내지 않음
          if (!budget && !looked && unsupported && inventedResult(text)) return {
            text: "이번엔 자료를 조회하지 못해서 답을 보류했어요. 조건을 조금 바꿔서 다시 물어봐 주세요.",
            model, tokens, steps, elapsedMs: Date.now() - started, calls: callLog,
          };
          recoveredModel(model);
          const dds = [...results.values()].map((r) => (r.data as { basDd?: unknown } | null)?.basDd).filter((d): d is string => typeof d === "string");
          // 물은 날이 휴장일이면 답 맨 앞에 안내 (tools closedDayNote)
          const closed = [...results.values()].map((r) => (r.data as { closed?: unknown } | null)?.closed).find((c): c is string => typeof c === "string");
          const usedDd = lastDd ?? ctx.days.at(-1)?.basDd;
          const dated = addDataNote(fixDateHeader(budget ? summaryText(text) : text, dds), usedDd === latestDd ? dateInfo : null);
          // 조건 검색을 한 가지만 했으면 '이렇게 찾았어요' 줄은 실제 조건으로 (여러 번 다르게 찾았으면 숫자만 대조)
          const screens = new Set(callLog.filter((c) => c.name === "screen_stocks").map((c) => JSON.stringify(c.args)));
          const only = !budget && (screens.size === 1 || !!carryNote) && !!lastQuery?.startsWith("screen_stocks ") && !!cards;
          const found = fixFoundLine(tidyAnswer(dated), lastConds, only ? { count: cards!.items.length, pastDay: usedDd !== latestDd || !!dateInfo } : undefined);
          const onlyScreens = callLog.length > 0 && callLog.every((c) => c.name === "screen_stocks");
          const plain = budget ? found : fixNumbers(onlyScreens ? fixAverageSubject(found) : found, cards?.items ?? []);
          const listOnly = !budget && callLog.length > 0 && callLog.every((c) => LIST_TOOLS.has(c.name));
          const body = withCarryNote(listOnly ? fixStockFacts(plain, cards?.items ?? [], seen) : plain, carryNote);
          return { text: (closed && body && !body.includes("휴장") ? `${closed}\n\n${body}` : body) || "답을 만들지 못했어요. 다르게 물어봐 주세요.", analysis,
            ...(budget && waves ? { summary: "ai" as const } : {}), cards, lastQuery, model, tokens, steps, elapsedMs: Date.now() - started, basDd: lastDd ?? ctx.days.at(-1)?.basDd, conditions: lastConds ?? undefined, calls: callLog };
        }
        looked += calls.length;
        convo.push(content); // 모델 응답 그대로 (서명 등 포함)
        const responses: Part[] = [];
        if (budget) waves++;
        const prepared = calls.map(p => {
          const { name: callName, args: original = {} } = p.functionCall!;
          const { agents, testRule, ...rawArgs } = original;
          const chart = callName === "match_candles" ? refineCandleQuery(lastQ, history.at(-2)?.lastQuery, rawArgs) : null;
          // "10일동안 -20%"처럼 기준 숫자가 있는데 순위 도구를 고르면 기준 검색으로 (2026-12-17 아버지: 892종목이 다 나옴)
          const today = chart ? null : streakToToday(callName, stripUnaskedTradeValue(callName, rawArgs, tradeQ), lastQ);
          const asked = today && reversalInTrend(today.name, today.args, lastQ);
          const fixed = chart ? { name: callName, args: chart.args } : thresholdToScreen(asked!.name, asked!.args, lastQ);
          const name = fixed.name; // 실제로 부르는 도구 (응답 이름은 모델이 부른 callName 그대로)
          const own = chart?.args ?? [turnTradeFloor, fillInvestorSide, fixInvestorDays, fixLowHighDays, fixHighLowWords, fixAsOfDate, fixTodayLow, fixSeqPcts, fixCandleRuns, fixHammer, fixPrevDayDrop]
            .reduce((a, fix) => fix(name, a, lastQ), todayTradeValue(name, fixed.args, tradeQ));
          // 새 질문인데 앞 질문 조건이 따라붙었으면 뗌 (2026-12-21 아버지: 'Ml상위 이고 거래대금 100억 이상'에 앞의 '고가 -5%·15%'가 붙어 0개 — 실제 38개)
          const stale = chart || budget ? null : staleCarry(prevScreenArgs(history), own, lastQ);
          if (stale) carryNote = stale.note;
          const args = stale?.args ?? own;
          const impl = Object.hasOwn(TOOL_IMPL, name) ? TOOL_IMPL[name] : undefined;
          const sig = name + " " + JSON.stringify(Object.fromEntries(Object.entries(args).sort(([a], [b]) => a.localeCompare(b))));
          return { name, callName, agents, testRule, chart, args, impl, sig };
        });
        const invalid = prepared.find(row => row.chart?.error);
        if (invalid) return { text: invalid.chart!.error!, lastQuery: history.at(-2)?.lastQuery, model, tokens, steps, elapsedMs: Date.now() - started, calls: callLog };

        // 독립 조회만 동시에 시작한다. 응답, 화면 카드와 직전 조회는 모델의 요청 순서를 유지한다.
        const pending = new Map<string, Promise<ToolResult>>();
        const lookup = ({ name, impl, args, sig }: typeof prepared[number]) => {
          const again = results.get(sig);
          callLog.push({ name, args, model, ...(again ? { cached: true } : {}) });
          const work = async (c: typeof ctx) => {
            if (!impl) return { data: { error: "알 수 없는 도구" } };
            const compact = name === "get_stock" && !/업종|산업|obv|macd|per|pbr|eps|배당|재무|실적|거래량|거래대금|이평|이동평균|일선|고가|저가|연속|개인|반전|시가|캔들|일별|\d+\s*(?:거래)?[일주개월년]/i.test(lastQ);
            return budget ? bounded(async () => impl(c, args, compact), deadline - 5_000) : impl(c, args);
          };
          return run.tool(name, TOOL_TITLE[name] ?? name, ctx, work, again);
        };
        if (budget) {
          for (const row of prepared) {
            if (pending.has(row.sig) || results.has(row.sig)) continue;
            if (pending.size >= 4) {
              pending.set(row.sig, Promise.resolve({ data: { error: "한 번에 네 가지 조회까지만 가능해요." } }));
              continue;
            }
            pending.set(row.sig, lookup(row).catch(err => {
              if (prepared.length === 1 && !bestAnalysis) throw err;
              return { data: { error: err instanceof AnalysisTimeout ? "조회 시간 초과" : "자료 조회 실패" } };
            }));
          }
        }
        for (const row of prepared) {
          const { name, callName, chart, impl, sig, agents, testRule } = row;
          let args = row.args;
          const again = results.get(sig);
          let result = await (again ? lookup(row) : pending.get(sig) ?? lookup(row));
          if (!again) {
            results.set(sig, result);
            const toolStep = describeToolStep(name, args, result.data);
            later(() => ({ type: "tool", ...toolStep }));
          }
          // 이어 물은 조회가 앞 조건과 합쳐져 0개면 이번 조건만으로 한 번 더 — 아버지는 새 질문도 같은 대화에 이어서 하심 (2026-12-15 기록 3건).
          // '그중·여기서'처럼 좁히라고 했거나 '네'(앞 제안 수락)면 합친 게 맞으니 그대로
          const zero = resultCount(result.data) === 0;
          if (zero && !carryNote && impl && name === "screen_stocks" && !NARROW_WORDS.test(lastQ) && !(lastQ.trim().length <= 12 && AFFIRM.test(lastQ.trim()))) {
            const prevArgs = prevScreenArgs(history);
            const split = prevArgs ? carryOverSplit(prevArgs, args) : null;
            if (split && !explicitlyRepeated(split.dropped, lastQ)) {
              const alt = await run.tool(name, TOOL_TITLE[name], ctx, c => impl(c, split.fresh));
              const n = resultCount(alt.data);
              if (typeof n === "number" && n > 0) {
                const both = ((result.data as { conditions?: unknown }).conditions as string[] | undefined) ?? [];
                const mine = ((alt.data as { conditions?: unknown }).conditions as string[] | undefined) ?? [];
                const gone = both.filter((c) => !mine.includes(c));
                carryNote = `앞 질문 조건${gone.length ? `(${gone.join(", ")})` : ""}까지 합치면 0개라, 이번 조건만으로 찾았어요.`;
                callLog.push({ name, args: split.fresh, model });
                const altStep = describeToolStep(name, split.fresh, alt.data);
                later(() => ({ type: "tool", ...altStep }));
                results.set(`${name} ${JSON.stringify(split.fresh, Object.keys(split.fresh).sort())}`, alt);
                const prevNote = (alt.data as { note?: unknown }).note;
                result = { ...alt, data: { ...(alt.data as object), note: [typeof prevNote === "string" ? prevNote : "", carryNote].filter(Boolean).join(". ") } };
                args = split.fresh;
              }
            }
          }
          for (const r of (result.data as { top?: { rows?: unknown[][] } } | null)?.top?.rows ?? []) {
            if (typeof r[0] === "string") seen.set(r[0], [...(seen.get(r[0]) ?? []), ...r.filter((v): v is number => typeof v === "number")]);
          }
          // 목록 조회가 있었으면 그 카드·조건을 유지 (같은 턴에 get_stock으로 한 종목을 자세히 봐도 "그중 …"이 목록을 가리키게)
          const isList = name !== "get_stock" && (!budget || !!result.cards);
          let evidence = reports.get(result);
          if (policy && !evidence && !(result.data as { error?: string })?.error &&
              (result.cards?.items.length || ["market_summary", "index_status", "sector_summary"].includes(name))) {
            evidence = await analyze(ctx, result, policy, run, {
              tool: name, question: lastQ, agents, testRule,
              progress: (title, result) => later(() => ({ type: "analysis", title, result })),
            });
            reports.set(result, evidence);
          }
          // 시장 보조 조회나 실패한 보완 조회가 기존 종목 카드와 검증 결과를 덮지 않게 한다.
          const keepPrimary = !!budget && (!!cards?.items.length && !result.cards?.items.length ||
            !!analysis && !!(result.data as { error?: string } | null)?.error);
          if (!keepPrimary && (isList || !listSeen)) {
            if (result.cards) cards = bestCards = result.cards;
            if (result.cards || evidence) analysis = bestAnalysis = evidence;
            const saved = { ...args };
            if (chart && result.cards?.pattern) {
              saved.pattern = encodePattern(result.cards.pattern);
              delete saved.last;
              delete saved.colors;
              delete saved.rangePct;
            }
            lastQuery = bestQuery = `${name} ${JSON.stringify(saved)}`;
            const cs = (result.data as { conditions?: unknown } | null)?.conditions;
            if (isList) lastConds = Array.isArray(cs) ? cs.filter((c): c is string => typeof c === "string") : null;
            const dd = (result.data as { basDd?: unknown } | null)?.basDd;
            if (typeof dd === "string") lastDd = dd;
            // 결과 먼저: 목록이 나오면 AI 설명을 기다리지 않고 화면에 바로 (같은 조회를 다시 받은 거면 안 보냄)
            if (isList && result.cards && !again) opts.onStep?.({ type: "result", cards: result.cards, conditions: lastConds ?? [], basDd: lastDd });
          }
          if (!keepPrimary && isList) listSeen = true;
          responses.push({ functionResponse: { name: callName, response: { result: evidence ? { ...(result.data as object), analysis: evidence } : result.data } } });
        }
        convo.push({ role: "user", parts: responses });
        if (budget) {
          previous = [...convo];
          bestConditions = lastConds;
          if (analysis && !hasEvidence(analysis) && prepared.length === 1 && results.size === 1) {
            await chain;
            return { text: automaticSummary(analysis), summary: "unavailable", analysis, cards, lastQuery, model,
              tokens: budget.usage.tokens, steps, elapsedMs: Date.now() - started, basDd: analysis.basDd, calls: callLog };
          }
        }
      }
      await chain;
      if (budget) throw new OutOfTime();
      return { text: "조회가 너무 길어졌어요. 질문을 조금 좁혀 주세요.", cards, lastQuery, model, tokens, steps, elapsedMs: Date.now() - started, basDd: ctx.days.at(-1)?.basDd, calls: callLog };
    } catch (e) {
      lastErr = e;
      if (e instanceof OutOfTime || e instanceof AnalysisTimeout) { lastErr = new OutOfTime(); break; }
      if (e instanceof RateLimited) {
        if (e.scope === "model") {
          skip.add(model); // 다른 키로 같은 모델을 또 기다리지 않음
          if (!budget) pauseQuick(model); // 다음 질문들도 한동안 이 모델을 맨 뒤로, 다른 서버도 함께 (종합 분석은 생성 쪽에서 2분)
        }
        continue;
      }
      if (budget && previous) break;
      throw e;
    }
  }
  if (lastErr instanceof OutOfTime) break;
  }
  // 시간이 다 됐거나 모든 모델이 실패: 찾아 둔 결과가 있으면 그것이라도 보여준다
  await chain;
  if (bestCards || bestAnalysis) {
    if (budget) budget.usage.fallback = !budget.left ? "생성 한도 도달" : "답변 생성 미완료";
    const available = bestAnalysis ? hasEvidence(bestAnalysis) : !!bestCards?.items.length;
    if (budget && available) {
      run.summaryInput = summaryInput(lastQ, bestAnalysis, results, reports, bestConditions ?? undefined);
      later(() => ({ type: "analysis", title: "데이터 기반 자동 요약", result: "계산을 마친 항목을 정리했어요." }));
      await chain;
    }
    return {
      ...(budget ? { summary: available ? "automatic" as const : "unavailable" as const } : {}),
      text: bestAnalysis ? automaticSummary(bestAnalysis) : budget
        ? (available ? "조건에 맞는 종목 " + bestCards!.items.length + "개를 찾았어요. 아래 목록에서 확인해 주세요." : "조건에 맞는 종목이 없어요.")
        : timeoutText(bestCards!),
      basDd: bestAnalysis?.basDd,
      conditions: bestConditions ?? undefined,
      cards: bestCards,
      analysis: bestAnalysis,
      lastQuery: bestQuery,
      model: prevModel ?? "",
      tokens: budget?.usage.tokens ?? 0,
      steps,
      elapsedMs: Date.now() - started,
      calls: callLog,
    };
  }
  if (lastErr instanceof OutOfTime) throw new RateLimited("time budget");
  throw lastErr instanceof RateLimited ? new RateLimited("all models limited") : lastErr;
}

/** 요약 전에 시간이 다 됐을 때 — 목록이 비었으면 '아래 목록' 대신 조건에 맞는 종목이 없다고 (2026-12-10 기록: 0개인데 목록을 보라고 함) */
export function timeoutText(cards: NonNullable<ToolResult["cards"]>): string {
  if (cards.items.length) return "AI 서버 응답이 늦어 요약을 마치지 못했어요. 찾아 둔 결과는 아래 목록에서 보실 수 있어요. 잠시 뒤 다시 물어보시면 요약해 드릴게요.";
  const cond = cards.title.replace(/\s*\(0종목\)$/, "").trim();
  return `조건에 맞는 종목이 없었어요${cond && cond !== "전체" ? ` (${cond})` : ""}. 조건을 조금 넓혀서 다시 물어봐 주세요. (AI 서버가 늦어 자세한 설명은 못 붙였어요)`;
}

const DATA_WORDS = /종목|올랐|오른|내린|내렸|상승|하락|등락|순매수|순매도|거래|ML|등급|코스피|코스닥|지수|수익률|가격|종가|얼마|몇\s*개|%|교차|이평|이동\s*평균|일선|크로스|배열|[양앙음]\s*봉|음봄|캔들|망치|도지|저점|고점|저가|고가|갭|반등|추세|MACD|OBV/i;
const NUMBERS = /\d[\d,.]*\s*(%|개|원|억|조|배)/;

// 찾은 결과처럼 쓴 글: '총 51개 종목', '이렇게 찾았어요', '12월 24일 마감 기준 … 8.84% 오른'
const RESULT_COUNT = /(?:총|모두|전체)\s*[\d,]+\s*(?:개|종목)|[\d,]+\s*개\s*종목|종목(?:은|이|만)?\s*(?:총|모두)?\s*[\d,]+\s*개/;
const RESULT_LIKE = /이렇게\s*찾았어요|마감\s*기준[\s\S]*\d\s*(?:%|원|억)/;
/** '그 조건은 걸 수 없어요'처럼 못 한다는 답 */
const DECLINED = /수(?:는|가)?\s*없|지원하지|지원되지|기능(?:이|은)?\s*없|(?:도구|데이터|자료)(?:에|로|가)?[^.\n]{0,12}\s없/;
// 뜻·쓰는 법을 묻는 질문은 숫자를 예로 들어도 조회가 필요 없음
const MEANING = /뭐야|뭐예요|뭐에요|뭔가요|뭐지|무슨\s*(?:뜻|의미|말)|뜻이|의미가|설명해|차이가|차이는|차이점|어떻게\s*(?:계산|읽|써|쓰|사용|보는)/;

/** 조회하지 않은 글이 찾은 결과처럼 쓰였는지 (못 한다는 답은 아님) */
export function inventedResult(answer: string): boolean {
  return RESULT_COUNT.test(answer) || (RESULT_LIKE.test(answer) && !DECLINED.test(answer));
}

/** MACD·OBV 상승 전환은 찾을 수 있는데 조회 없이 못 한다고 하는지 — 앞 대화의 '지원하지 않아요'를 따라 하는 것 (2026-12-26 아버지 대화에 5번 남아 있음) */
export function missedTurnSearch(question: string, answer: string): boolean {
  return /m[as]c[dk]|맥디|맥드|\bobv\b/i.test(question) && !/데드|하락|아래로|내려|▼|매도/.test(question) && !MEANING.test(question) && DECLINED.test(answer);
}

/** 데이터 질문에 조회 없이 숫자 답을 내려는지 — 인사·사용법·되묻기(숫자 없음)는 통과 */
export function needsLookup(question: string, answer: string, toolCalls: number): boolean {
  const t = answer.trim();
  if (toolCalls === 0 && inventedResult(t)) return true; // 질문이 어떤 말이든 (12/26 '오늘 이동평균 5,20일선의 교차': 앞 답을 그대로 베낌)
  if (MEANING.test(question)) return false;
  // 선택지를 담아 되묻는 답은 통과. 다만 끝 질문 앞에 결과 숫자(18개·12.24%·1,482억)가 있으면 지어낸 결과에 질문만 붙인 것
  // (2026-12-17 22:47 아버지 '4%갭 상승 하고 거래대그이 100억 이상': 조회 없이 "총 18개…다시 찾아볼까요?" — 실제는 36개)
  const body = t.replace(/[^\n.!?。]*[?？]\s*$/, "");
  const asking = /[?？]\s*$/.test(t) && !NUMBERS.test(body);
  return toolCalls === 0 && !asking && DATA_WORDS.test(question) && NUMBERS.test(answer);
}

/**
 * "120일중 저점", "6개월 중 최저", "60거래일 중 고점"인데 AI가 기간을 빼거나 1처럼 엉뚱하게 넣으면 질문의 기간으로 (2026-12-18 17:52 아버지:
 * '120일중 저점이고 거래대금 100억 이상'을 lowestInDays 1 + lowDays 120으로 → '최근 2거래일 중 최저' 85종목).
 * '저점에서 10% 오른'처럼 저점 대비(FromLow) 조건이면 건드리지 않음
 */
export function fixLowHighDays(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks") return args;
  const q = question.replace(/\s+/g, "");
  const out = { ...args };
  // '20거래일 저가에서 망치형캔들'을 lowestInDays 1 로 넣으면 '최근 2거래일 중 최저'가 됨 → '저점에서 [봉]' 규칙대로 최근 3거래일 안에 그 기간 저점 (2026-12-26 아버지)
  const at = /(\d+)(거래일|일|개월|달|주)(?:중|동안|간|이후|이내|내|안)?(?:의)?(?:최?저점|최?저가|바닥)에서/.exec(q);
  // 저점 조건을 아예 빠뜨리거나 lowDays만 넣어도 같은 뜻으로 ('20거래일 이후 저가에서 망치형캔들'이 저점 조건 없이 129종목)
  const candleAtLow = at && out.lowestInDays == null && !Object.keys(out).some((k) => /FromLow|LowDaysAgo/.test(k)) &&
    /^(?:\d+(?:\.\d+)?%(?:이상)?)?(?:장대|긴)?(?:역?망치|양봉|음봉|도지|아랫?꼬리)/.test(q.slice(at.index + at[0].length));
  if (at && (candleAtLow || (out.lowestInDays != null && Number(out.lowestInDays) < 2))) {
    delete out.lowestInDays;
    out.lowDays = Number(at[1]) * (at[2] === "개월" || at[2] === "달" ? 21 : at[2] === "주" ? 5 : 1);
    if (!Object.keys(out).some((k) => /FromLow|LowDaysAgo/.test(k))) out.maxLowDaysAgo = 3;
  }
  const rules: [key: "lowestInDays" | "highestInDays", words: string, relative: RegExp, from: RegExp][] = [
    ["lowestInDays", "저점|최저|바닥|신저", /FromLow/, /(?:저점|바닥|최저가?)(?:에서|대비|보다)/],
    ["highestInDays", "고점|최고|신고", /FromHigh/, /(?:고점|최고가?)(?:에서|대비|보다)/],
  ];
  for (const [key, words, relative, from] of rules) {
    if (Object.keys(out).some((k) => relative.test(k)) || from.test(q)) continue;
    const m = new RegExp(`(\\d+)(거래일|일|개월|달|주)(?:중|동안|간|기간|사이|내|안)?[^\\d]{0,6}?(?:${words})`).exec(q);
    if (!m) continue;
    const n = Number(m[1]) * (m[2] === "개월" || m[2] === "달" ? 21 : m[2] === "주" ? 5 : 1);
    const cur = Number(out[key]);
    if (n >= 2 && !(Number.isFinite(cur) && cur >= 2)) {
      out[key] = n;
      // 저점 대비 % 조건 없이 붙은 저점 기간(lowDays/highDays)은 뜻이 없어 뺌
      const extra = key === "lowestInDays" ? "lowDays" : "highDays";
      if (out[extra] != null) delete out[extra];
    }
  }
  return out;
}

/**
 * '고가에서 -5%'는 그날 고가 대비 종가 (2026-12-20 06:44·06:46 아버지: 20일·3일 최고가 대비로 찾아 1,835·665종목).
 * 'N% 오른'인데 저점·바닥 말이 없으면 그날 등락 (12/20 19:19: '15%오른'을 20일 저점 대비 15%로 — 같은 꼴 19:12는 그날 15%)
 */
export function fixHighLowWords(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks") return args;
  const q = question.replace(/\s+/g, "").replace(/\d{1,2}월\d{1,2}일/g, ""); // '12월16일 고가'의 '16일 고가'는 기간이 아님
  const out = { ...args };
  if (out.maxFromHighPct != null && out.maxCloseVsHighPct == null && /(?<![최신])고가/.test(q) &&
      !/고점|최고|신고|\d+(?:거래)?일(?:중|동안|간)?(?:의)?고가|52주/.test(q)) {
    out.maxCloseVsHighPct = -Math.abs(Number(out.maxFromHighPct));
    delete out.maxFromHighPct;
    delete out.highDays;
  }
  if (out.minFromLowPct != null && out.minTodayChangePct == null && !/저점|바닥|최저|저가|신저|반등|회복|올라온/.test(q)) {
    out.minTodayChangePct = Number(out.minFromLowPct);
    delete out.minFromLowPct;
    delete out.lowDays;
  }
  return out;
}

/**
 * '오늘 저가보다 5% 이상 종가'·'오늘 저점에서 10% 오른'은 그날 장중 저가 대비 (2026-12-22·23 아버지: 2일·20일 최저가로 찾아 77·1,649종목 — 실제 44·40).
 * 그냥 '저점에서 10%'는 지금처럼 최근 20거래일 최저가. '고가에서 -5%'와 같은 말버릇이라 기간 없이 '저가'라고만 해도 그날 저가
 */
export function fixTodayLow(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks") return args;
  const q = question.replace(/\s+/g, "").replace(/\d{1,2}[월윌]\d{1,2}일(?:에|의|날)?|(?:어제|그저께|\d+(?:거래)?일전)(?:에|의)?(?=최?저)/g, "그날");
  const LOW = "(?:최?저가|최?저점|바닥)";
  const period = /\d+(?:거래)?일|\d+(?:개월|달|주)|신저|최근/.test(q);
  const dayLow = !period && (new RegExp(`(?:오늘|당일|금일|그날|이날|장중)(?:의|장중)?${LOW}`).test(q) || /(?<![최신])저가(?:에서|보다|대비)/.test(q));
  const out = { ...args };
  if (dayLow) {
    const said = new RegExp(`${LOW}(?:에서|보다|대비|부터)?\\+?(\\d+(?:\\.\\d+)?)%(?:이상|넘게)?(?:위|높|오[르른]|올|상승|반등|회복|종가)`).exec(q);
    const min = out.minCloseVsLowPct ?? out.minFromLowPct ?? (said ? Number(said[1]) : null);
    const max = out.maxCloseVsLowPct ?? out.maxFromLowPct ?? null;
    if (min == null && max == null) return args;
    if (said && Number(out.minTodayChangePct) === Number(said[1]) && !new RegExp(`${said[1]}%.*${said[1]}%`).test(q)) delete out.minTodayChangePct;
    for (const k of ["minFromLowPct", "maxFromLowPct", "lowDays", "minLowDaysAgo", "maxLowDaysAgo"]) delete out[k];
    if (min != null) out.minCloseVsLowPct = min;
    if (max != null) out.maxCloseVsLowPct = max;
  } else if ((out.minCloseVsLowPct != null || out.maxCloseVsLowPct != null) && /저점|바닥|최저/.test(q)) {
    // 거꾸로: 기간 저점을 물었는데 그날 저가로 넣은 것
    if (out.minCloseVsLowPct != null) out.minFromLowPct ??= out.minCloseVsLowPct;
    if (out.maxCloseVsLowPct != null) out.maxFromLowPct ??= out.maxCloseVsLowPct;
    delete out.minCloseVsLowPct;
    delete out.maxCloseVsLowPct;
    const n = /(\d+)(?:거래)?일/.exec(q);
    out.lowDays ??= n ? Number(n[1]) : 20;
  }
  return out;
}

const CANDLE_TOKEN = /(?:(\d+(?:\.\d+)?)\s*%\s*(?:이상|넘는|짜리|상승한?|오른|하락한?|내린)?\s*)?(?:장대\s*)?([양앙]봉|음[봉봄]|도지)(?:(\d+(?:\.\d+)?)%)?/g;
/** '15%양봉 음봉 음봉'의 봉마다 % (2026-12-20·22 아버지: %를 말없이 빼고 찾아 306종목 — 실제 3). 봉을 이어서 둘 이상 말했을 때만 */
export function fixSeqPcts(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks") return args;
  let runs: { color: string; pct: number | null }[][] = [];
  let end = -1;
  for (const m of question.matchAll(CANDLE_TOKEN)) {
    const bar = { color: m[2] === "도지" ? "도" : m[2][0] === "음" ? "음" : "양", pct: Number(m[1] ?? m[3]) || null };
    const joined = end >= 0 && /^[\s,→>·-]*(?:(?:그\s*)?다음\s*날?|뒤|후|이후|그리고|하고|이고)?[\s,→>·-]*$/.test(question.slice(end, m.index));
    if (joined) runs.at(-1)!.push(bar);
    else runs.push([bar]);
    end = m.index + m[0].length;
  }
  runs = runs.filter((r) => r.length >= 2 && r.length <= 10 && r.some((b) => b.pct != null));
  if (runs.length !== 1) return args;
  const bars = runs[0];
  const seq = bars.map((b) => b.color).join("");
  const given = typeof args.candleSeq === "string" ? args.candleSeq.replace(/봉|[\s,·→>-]/g, "") : null;
  if (given != null && given !== seq) return args;
  const out: Record<string, unknown> = { ...args, candleSeq: seq, seqPcts: bars.map((b) => b.pct ?? "*").join(",") };
  if (given == null) for (const k of ["candle", "prevCandle"]) delete out[k];
  // 봉에 붙은 %를 오늘 등락·몸통으로도 넣었으면 겹치거나(마지막 봉) 틀린 것(앞 봉)
  for (const k of ["minTodayChangePct", "maxTodayChangePct", "minBodyPct"]) if (bars.some((b) => b.pct === Math.abs(Number(out[k])))) delete out[k];
  return out;
}

const COUNT_WORDS: Record<string, number> = { 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6 };
const COUNT = "(\\d{1,2}|두|세|네|다섯|여섯)";
const BAR = "([양앙]봉|음[봉봄])";
const IN_ROW = "(?:연속|연달아|연이어)";
// '3연속 음봉', '3일 연속으로 양봉', '음봉 3개', '음봉이 3일 연속'
const CANDLE_RUN = new RegExp(`(?:${COUNT}\\s*(?:거래일|일|번|개|차례)?\\s*(?:이상\\s*)?${IN_ROW}(?:으로|해서|된)?\\s*${BAR})|(?:${BAR}(?:이|가)?\\s*${COUNT}\\s*(?:개|(?:거래일|일|번)?\\s*${IN_ROW}))`);
const NEXT_BARS = new RegExp(`^(?:\\s|나온|나오고|이후|다음\\s*날?|후에?|뒤에?|하고|이고|그리고|오늘|,|→)*(?:\\d+(?:\\.\\d+)?\\s*%\\s*(?:이상\\s*)?)?(?:오[르른]\\s*|상승\\s*)?((?:(?:[양앙]봉|음[봉봄]|도지)[\\s,→]*)+)`);

/** 'N연속 음봉 후 양봉'은 봉 색 순서 (2026-12-26 아버지 '3연속 음봄 후 양봉': 전날보다 내린 날 3일로 찾아 49종목 — 음봉 3개는 96) */
export function fixCandleRuns(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks" || args.seqPcts != null) return args;
  const m = CANDLE_RUN.exec(question);
  if (!m) return args;
  if (/개$/.test(m[0].trim()) && /일\s*(?:중|동안|사이|간)/.test(question)) return args; // '10일 중 양봉 7개'는 이어진 게 아님
  const n = COUNT_WORDS[m[1] ?? m[4]] ?? Number(m[1] ?? m[4]);
  const color = (m[2] ?? m[3])[0] === "음" ? "음" : "양";
  const after = question.slice(m.index + m[0].length);
  const second = CANDLE_RUN.exec(after);
  const next = second && !/[^\s,→이후뒤에다음날하고그리]/.test(after.slice(0, second.index))
    ? ((second[2] ?? second[3])[0] === "음" ? "음" : "양").repeat(COUNT_WORDS[second[1] ?? second[4]] ?? Number(second[1] ?? second[4]))
    : (NEXT_BARS.exec(after)?.[1].match(/[양앙]봉|음[봉봄]|도지/g) ?? []).map((b) => (b === "도지" ? "도" : b[0] === "음" ? "음" : "양")).join("");
  const seq = color.repeat(n) + next;
  if (n < 2 || seq.length > 10 || args.candleSeq === seq) return args;
  const out: Record<string, unknown> = { ...args, candleSeq: seq };
  for (const k of ["candle", "prevCandle", "priorEndDaysAgo"]) delete out[k];
  // 같은 말을 '전날보다 내린/오른 날'로도 넣은 것만 뺌
  const [streak, dir] = color === "음" ? ["priorDownStreak", "down"] : ["priorUpStreak", "up"];
  if (Number(out[streak]) === n) delete out[streak];
  if (out.priceDirection === dir && Number(out.priceDays) === n) for (const k of ["priceDirection", "priceDays"]) delete out[k];
  if (typeof out.changeSeq === "string" && out.changeSeq.length === seq.length) delete out.changeSeq;
  return out;
}

/** 망치형은 반대쪽 꼬리가 짧아야 함: 몸통의 절반 이하 (2026-12-26 아버지 '망치형캔들': 윗꼬리가 긴 봉까지 646종목) */
export function fixHammer(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks" || !/망치/.test(question)) return args;
  const out = { ...args };
  const inverted = /역\s*망치/.test(question);
  for (const [long, short] of inverted
    ? [["minUpperWickToBody", "maxLowerWickToBody"], ["prevMinUpperWickToBody", "prevMaxLowerWickToBody"]]
    : [["minLowerWickToBody", "maxUpperWickToBody"], ["prevMinLowerWickToBody", "prevMaxUpperWickToBody"]]) {
    if (out[long] != null && out[short] == null) out[short] = 0.5;
  }
  return out;
}

/** '전일 종가보다 5% 하락하고 5% 오른' = 장중에 전일 종가보다 5% 넘게 빠졌다가 5% 넘게 올라 마감 (2026-12-26 아버지: 앞 조건을 빼고 83종목 — 실제 7). 갭은 따로 */
export function fixPrevDayDrop(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks") return args;
  const m = /(?:전일|전날|어제)(?:의)?종가(?:보다|대비|에서|에비해)-?(\d+(?:\.\d+)?)%(?:이상|넘게)?(?:하락|빠[졌지진]|내[려렸린]|떨어)(?:(?!저가|저점|고가|고점|바닥)[^%\d]){0,10}(\d+(?:\.\d+)?)%(?:이상|넘게)?(?:오[르른]|올|상승|반등|양봉|앙봉)/.exec(question.replace(/\s+/g, ""));
  if (!m) return args;
  const out: Record<string, unknown> = { ...args, maxLowVsPrevPct: -Number(m[1]), minTodayChangePct: Number(m[2]) };
  // 앞 하락을 다른 조건으로 대신 넣은 것은 뺌
  for (const k of ["maxTodayChangePct", "maxLowVsOpenPct", "maxCloseVsHighPct", "changeSeq", "seqUpMinPct", "seqDownMinPct", "priorDays", "maxPriorReturnPct", "priorDownStreak", "priorEndDaysAgo", "maxGapPct"]) delete out[k];
  return out;
}

/** '거래대금 50억 이상'은 그날 거래대금 (2026-12-21 아버지: 기간 평균으로 넣어 63·45종목 — 그날 기준 58·42). '평균·꾸준히·N일 동안'이라고 할 때만 평균 */
export function todayTradeValue(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks" || args.minAvgTradeValueEok == null || /평균|꾸준|기간|동안|매일|\d\s*일간/.test(question)) return args;
  if (!TRADE_WORDS.test(question) && !BARE_EOK.test(question)) return args;
  const { minAvgTradeValueEok, ...rest } = args;
  return { ...rest, minTradeValueEok: rest.minTradeValueEok ?? minAvgTradeValueEok };
}

const MONTH_DAY = /(\d{1,2})\s*월\s*(\d{1,2})\s*일/g;
// '5일전에 15%', '3일 전 20%' — '5일전이 최저가'(저점이 며칠 전), '20일 전에 비해'(기간 비교)는 아님
const DAYS_AGO = /(\d{1,2})\s*(?:거래)?일\s*전\s*(?:(?:에|어|날)(?!\s*(?:비해|비하|보다|대비|비교))|\s(?=[+-]?\d))/;
/**
 * 날짜를 코드가 바로잡음 (asOfDate, 2026-12-20 아버지 기록)
 * - 'M월 D일'이 하나 있으면 그 날짜 (연도는 오늘 이전 가장 최근 그날) — AI가 2025-12-18로 넣어 '없어요' 3번, 12월16일을 12/18로 1번
 * - 'N일전에'는 거래일로 N일 전 그날 하루 (기준 = 오늘이 개장일이면 오늘, 아니면 마지막 개장일. 토 12/19의 '5일전' = 12/11)
 *   AI가 'N일 동안 합쳐서'로 풀었으면(periodDays=N) 그날 등락으로 바꿈 — 12/19 '5일전에 15%이상'이 '5일 누적 15%' 166종목
 * - 날짜 말이 없는데 AI가 넣은 날짜는 연도만 가장 최근 그날로
 * '작년·2025년'처럼 연도를 말하면 건드리지 않음
 */
export function fixAsOfDate(name: string, args: Record<string, unknown>, question: string, now: Date = new Date()): Record<string, unknown> {
  if (name !== "screen_stocks" || /작년|지난\s*해|\d{4}\s*년/.test(question)) return args;
  const today = kstDateString(now);
  const recent = (mmdd: string) => (`${today.slice(0, 4)}-${mmdd}` <= today ? `${today.slice(0, 4)}-${mmdd}` : `${Number(today.slice(0, 4)) - 1}-${mmdd}`);
  const pad = (n: number) => String(n).padStart(2, "0");
  const out = { ...args };
  const dates = [...question.matchAll(MONTH_DAY)].filter(([, mo, da]) => +mo >= 1 && +mo <= 12 && +da >= 1 && +da <= 31);
  // '12월16일부터 오늘까지'처럼 기간의 시작이면 그날 기준 검색이 아님
  const span = out.periodFrom != null || /부터|이후|이래|까지/.test(question);
  if (dates.length === 1 && !span) {
    out.asOfDate = recent(`${pad(+dates[0][1])}-${pad(+dates[0][2])}`);
    return out;
  }
  if (dates.length) return out;
  const ago = DAYS_AGO.exec(question);
  if (ago && !/[최죄]근\s*$/.test(question.slice(0, ago.index)) && !Object.keys(out).some((k) => /DaysAgo$/.test(k))) {
    const n = Number(ago[1]);
    if (n >= 1 && n <= 60) {
      out.asOfDate = krxTradingDaysBefore(krxOpenOnOrBefore(today), n);
      if (Number(out.periodDays) === n && (out.minPeriodReturnPct != null || out.maxPeriodReturnPct != null)) {
        if (out.minPeriodReturnPct != null && out.minTodayChangePct == null) out.minTodayChangePct = out.minPeriodReturnPct;
        if (out.maxPeriodReturnPct != null && out.maxTodayChangePct == null) out.maxTodayChangePct = out.maxPeriodReturnPct;
        for (const k of ["periodDays", "minPeriodReturnPct", "maxPeriodReturnPct"]) delete out[k];
        if (out.sortBy === "periodDesc" || out.sortBy === "periodAsc") delete out.sortBy;
      }
      if (Number(out.crossWithinDays) === n) delete out.crossWithinDays;
      return out;
    }
  }
  if (typeof out.asOfDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(out.asOfDate)) {
    const fixed = recent(out.asOfDate.slice(5));
    if (fixed !== out.asOfDate) out.asOfDate = fixed;
  }
  return out;
}

const TRADE_KEYS = ["minTradeValueEok", "minAvgTradeValueEok"] as const;
// '거래대금'을 말한 질문만 — '2거래일', '거래량 3배', '외국인 순매수 10억'은 거래대금 제한이 아님 (질문 해석 원칙)
// '거래대그이·거래대굼'처럼 잘못 친 것도 (2026-12-18: 아버지 '거래대그이 100억'에 AI가 붙인 조건을 서버가 빼서 58종목 + 답 글은 '100억 이상'이라 함)
const TRADE_WORDS = /거래\s*대\s*[금그굼긍김]|대금|거래액|거래가?\s*(많|적|활발|큰|크)|활발|유동성/;
const NARROW_WORDS = /그\s?중|이\s?중|여기서|거기서|그 결과|위 결과|이 종목들/;

const AFFIRM = /^(네|넵|예|응|어|그래|좋아|ㅇㅇ|ㅇㅋ|오케이|ok|부탁|해\s?줘|그렇게|붙여)/i;
/** 거래대금 판정에 쓸 말: 짧은 '네·응·좋아요'면 바로 앞 답의 끝(제안)까지 함께 본다
 *  (2026-12-14 아버지 기록: '거래대금 조건을 붙여 볼까요?' → '네' 에서 서버가 조건을 빼 '반영되지 않아'라고 답함) */
export function tradeQuestion(history: { role: string; text: string }[]): string {
  const q = (history.at(-1)?.text ?? "").trim();
  const prev = history.at(-2);
  return prev?.role === "assistant" && q.length <= 12 && AFFIRM.test(q) ? `${q} ${prev.text.slice(-200)}` : q;
}

const WD = "일월화수목금토";
const ddDay = (dd: string) => WD[new Date(`${dd.slice(0, 4)}-${dd.slice(4, 6)}-${dd.slice(6, 8)}T00:00:00Z`).getUTCDay()];
const ddMd = (dd: string) => `${Number(dd.slice(4, 6))}/${Number(dd.slice(6, 8))}`;
/** 자료 기준일이 오늘이 아닐 때: AI에 주는 메모(그날을 '오늘'이라 하지 않게) + 개장일 장 시작 뒤면 답에 붙일 안내 한 줄
 *  (2026-12-14 아버지 기록: 월요일 18:23 '오늘 갭상승'에 금요일 자료로 "오늘 시장 전체에서…"라고 답함 — 저녁 수집은 18~19시대) */
export function dataDateInfo(basDd: string, now: Date, todayOpen: boolean): { dd: string; memo: string; note: string | null } | null {
  const k = new Date(now.getTime() + 9 * 3600_000);
  const today = k.toISOString().slice(0, 10).replace(/-/g, "");
  if (!/^\d{8}$/.test(basDd) || basDd >= today) return null;
  const mins = k.getUTCHours() * 60 + k.getUTCMinutes();
  const was = `지금은 ${ddMd(basDd)}(${ddDay(basDd)}) 마감 자료예요.`;
  const note = !todayOpen || mins < 9 * 60 ? null : mins < 20 * 60 ? `오늘(${ddMd(today)}) 장 자료는 저녁 7시쯤 들어와요. ${was}` : `오늘(${ddMd(today)}) 장 자료가 아직 안 들어왔어요. ${was}`;
  const memo = `\n[자료 기준: ${ddMd(basDd)}(${ddDay(basDd)}) 마감. 오늘은 ${ddMd(today)}(${ddDay(today)})라서 답에서 그날을 '오늘'이라고 하지 말고 '${ddMd(basDd)}'처럼 날짜로 말해]`;
  return { dd: basDd, memo, note };
}
/** 머리말 'O월 O일 마감 기준'에 요일을 붙이고, 안내가 있으면 그 줄 바로 아래에 */
export function addDataNote(text: string, info: { dd: string; note: string | null } | null): string {
  if (!info) return text;
  const md = `${Number(info.dd.slice(4, 6))}월 ${Number(info.dd.slice(6, 8))}일`;
  const re = new RegExp(`${Number(info.dd.slice(4, 6))}월\\s*${Number(info.dd.slice(6, 8))}일(?!\\()(\\s*마감\\s*기준)`);
  if (!re.test(text)) return text;
  const out = text.replace(re, `${md}(${ddDay(info.dd)})$1`);
  if (!info.note) return out;
  const lines = out.split("\n");
  const i = lines.findIndex((l) => /마감\s*기준/.test(l));
  lines.splice(i + 1, 0, info.note);
  return lines.join("\n");
}

/** 질문에 거래대금 말이 없는데 AI가 붙인 거래대금 조건은 뺌 (2026-12-12: 평가 8건 중 4건, 아버지 질문에도 앞 질문의 '50억'이 계속 붙음).
 *  '그중·여기서'처럼 앞 결과를 좁히는 질문은 앞 조건을 이어 쓰는 거라 그대로 둠. 기간 순위의 기본 10억은 도구 안 기본값이라 여기서 안 건드림 */
const SELL_WORDS = /매도|팔았|팔고|팔아|팔던|팔린|(?:^|\s)판(?:\s|$)|던진|던지/; // '판단·판매'는 아님
/** 수급 조건에 매수·매도 방향이 빠졌으면 질문 말로 채움 — '팔았·판 종목·매도'면 순매도, 아니면 순매수 (도구 기본값도 순매수) */
export function fillInvestorSide(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks" || !args.investor || args.investorSide) return args;
  return { ...args, investorSide: SELL_WORDS.test(question) ? "sell" : "buy" };
}

// '3일 연속', '사흘', '5일 동안', '3일 산', '요즘·꾸준히' — 며칠에 걸쳐 산 것을 묻는 말
const DAYS_BOUGHT = /연속|연달아|연이어|계속|꾸준|요즘|최근|이틀|사흘|나흘|닷새|일주일|\d+\s*(?:거래)?일\s*(?:째|간|동안|내내|산|판|사는|파는|매수|매도|순매|외국인|기관|개인)|\d+\s*(?:주|달|개월)|[한두세]\s*(?:주|달)|이번\s*[주달]|지난/;
const BUY_SELL = /매수|매도|순매|손매|산\s|산$|산종목|샀|사는|팔|(?:^|\s)판(?:\s|$)/;
const SAME_AS_BEFORE = /그럼|그러면|말고|대신|바꿔|바꾸/;
/** 며칠에 걸쳐 산 것을 묻나 ('12월 24일'·'3일 전' 같은 날짜는 빼고 봄) */
const daysBought = (question: string) => DAYS_BOUGHT.test(question.replace(MONTH_DAY, " ").replace(/\d+\s*(?:거래)?일\s*전/g, " "));
/** 새로 '외국인이 순매수한'이라고 했는데 며칠인지 말이 없으면 그날 하루 (AI가 채운 연속 일수를 뺌) */
export function fixInvestorDays(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks" || !args.investor || args.investorDays == null || !BUY_SELL.test(question)) return args;
  if (daysBought(question) || NARROW_WORDS.test(question) || SAME_AS_BEFORE.test(question)) return args;
  const { investorDays: _days, ...rest } = args;
  void _days;
  return rest;
}

/** '하락추세에서 반등'은 추세와 반등 패턴을 함께 (2026-12-26 아버지: 반등 패턴 도구만 쓰면 '하락추세'가 말없이 빠짐) */
export function reversalInTrend(name: string, args: Record<string, unknown>, question: string): { name: string; args: Record<string, unknown> } {
  const q = question.replace(/\s+/g, "");
  const trend = /하락추세|하락세|우하향|내림세/.test(q) ? "down" : /상승추세|상승세|우상향|오름세/.test(q) ? "up" : null;
  if (name !== "find_reversal_patterns" || !trend) return { name, args };
  const { minDrop, ...rest } = args;
  return { name: "screen_stocks", args: { ...rest, trend, reversalMinDrop: /\d%/.test(q) ? minDrop ?? 5 : 5 } };
}

/** '외국인이 산 종목'처럼 며칠인지 말이 없는데 연속 순매수 도구(최소 2일)를 고르면 그날 하루 순매수로 찾음 */
export function streakToToday(name: string, args: Record<string, unknown>, question: string): { name: string; args: Record<string, unknown> } {
  if (name !== "find_investor_streaks" || !BUY_SELL.test(question) || daysBought(question) || NARROW_WORDS.test(question) || SAME_AS_BEFORE.test(question)) return { name, args };
  const { days: _days, side, ...rest } = args;
  void _days;
  return { name: "screen_stocks", args: { ...rest, investorSide: side ?? "buy", sortBy: "investorNet" } };
}

/**
 * "10일동안 -20%", "20거래일 중 30% 오른"처럼 기간과 기준 %가 있는데 AI가 순위 도구(rank_period_returns)를 고르면
 * 기준으로 거르는 만능 검색(screen_stocks)으로 바꿈 (2026-12-17 아버지: '10일동안 -20%'에 892종목이 순위로 다 나옴).
 * 방향: 마이너스 부호·하락 말 → 이하(max), 플러스·상승 말 → 이상(min). 방향을 모르면 그대로
 */
export function thresholdToScreen(name: string, args: Record<string, unknown>, question: string): { name: string; args: Record<string, unknown> } {
  if (name !== "rank_period_returns" || args.fromDate) return { name, args };
  const q = question.replace(/\s+/g, "");
  const m = /(\d+)(?:거래)?일(?:동안|간|중|사이|새)?[^%]*?([+-]?)(\d+(?:\.\d+)?)%/.exec(q);
  if (!m) return { name, args };
  const down = m[2] === "-" || (m[2] !== "+" && /하락|빠[진지졌]|내[린렸려]|떨어|급락|빠짐/.test(q));
  const up = m[2] === "+" || (m[2] !== "-" && /상승|오[른르]|올[랐라]|급등/.test(q));
  if (down === up) return { name, args };
  const x = Math.abs(Number(m[3]));
  const days = Number(args.days) || Number(m[1]);
  return {
    name: "screen_stocks",
    args: {
      periodDays: days,
      ...(down ? { maxPeriodReturnPct: -x, sortBy: "periodAsc" } : { minPeriodReturnPct: x, sortBy: "periodDesc" }),
      ...(args.market ? { market: args.market } : {}),
      ...(args.minAvgTradeValueEok != null ? { minAvgTradeValueEok: args.minAvgTradeValueEok } : {}),
      ...(args.limit != null ? { limit: args.limit } : {}),
    },
  };
}

// '5%갭 상승 50억'처럼 금액만 말해도 거래대금 (2026-12-18 19:57 아버지: 서버가 조건을 빼 45종목인데 답 글은 '거래대금 50억 이상 45개').
// 시총·순매수 금액이면 아님
const BARE_EOK = /\d\s*억/;
const NOT_TRADE_EOK = /시총|시가\s*총액|순매[수도]|매수|매도/;

export function stripUnaskedTradeValue(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks" && name !== "rank_period_returns") return args;
  if (TRADE_WORDS.test(question) || NARROW_WORDS.test(question)) return args;
  if (BARE_EOK.test(question) && !NOT_TRADE_EOK.test(question)) return args;
  if (!TRADE_KEYS.some((k) => args[k] != null)) return args;
  const out = { ...args };
  for (const k of TRADE_KEYS) delete out[k];
  return out;
}

/** 지표 전환 검색엔 거래대금 10억 기본 조건이 붙어 있어, '거래대금 조건 없이'를 AI가 빈칸으로 두면 0(전체)으로 채움 */
export function turnTradeFloor(name: string, args: Record<string, unknown>, question: string): Record<string, unknown> {
  if (name !== "screen_stocks" || !args.turnUp || args.minTradeValueEok != null) return args;
  return /거래\s*대금[^,.]{0,8}(?:없이|빼|제외|상관\s*없|무관)/.test(question) ? { ...args, minTradeValueEok: 0 } : args;
}

/** '이렇게 찾았어요' 줄에 실제 조건에 없는 숫자가 있으면(앞 대화 조건을 글에만 가져다 쓴 경우 — 2026-12-12 '50억') 그 줄을 실제 조건으로 바꿈 */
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
];
const CARRY_META = new Set(["limit", "sortBy"]);
const MOVE = /상승|하락|오[르른]|올[랐라]|내[린렸려]|떨어|등락|급등|급락|연속|%/;
const CANDLE_WORDS = /[양앙음]\s*봉|음봄|도지|봉/;
const MA_WORDS = /이평|이동\s*평균|일선|크로스|교차|정배열|역배열|이격/;
/** 조건 묶음 → [질문에 그 조건을 말했나, 안내에 쓸 이름]. 2026-12-23: 등락·고가 대비·봉·갭 등이 빠져 있어 '모르는 조건'이라며 0개인 채로 두던 것 */
const CARRY_WORDS: Record<string, [RegExp, string]> = {
  market: [/코스피|코스닥|KOSPI|KOSDAQ/i, "시장"], price: [MOVE, "연속 상승·하락"],
  investor: [/외국인|기관|개인|매수|매도|수급/, "투자자 수급"], net: [/외국인|기관|개인|매수|매도|수급/, "순매수 금액"],
  period: [/수익률|기간|개월|동안|등락|오르|상승|하락|%/, "기간 수익률"], prior: [/전|후|뒤|동안|하락|상승|%/, "앞 기간 등락"],
  trend: [/추세|우상향|우하향|꾸준|하락/, "추세"], volume: [/거래량|거래대금/, "거래량"], minTradeValueEok: [TRADE_WORDS, "거래대금"],
  today: [MOVE, "그날 등락"], gap: [/갭/, "갭"], dayRange: [/고가|고점|저가|저점|시가|전일|전날/, "고가·저가 대비"],
  candle: [CANDLE_WORDS, "봉 색"], prevCandle: [CANDLE_WORDS, "전날 봉"], minBodyPct: [/몸통|장대/, "몸통 크기"], wick: [/꼬리|망치/, "꼬리"],
  engulfing: [/장악/, "장악형"], seq: [/봉|도지|상승|하락|연속|순서/, "봉 순서"], low: [/저점|저가|바닥|최저/, "저점"], high: [/고점|고가|최고/, "고점"],
  lowestInDays: [/저점|저가|바닥|최저|신저/, "기간 최저"], highestInDays: [/고점|고가|최고|신고/, "기간 최고"], lowRise: [/저점/, "저점 상승"],
  ml: [/ML|엠엘|등급/i, "ML 등급"], mktcap: [/시총|시가\s*총액/, "시가총액"], maCross: [MA_WORDS, "이평선 교차"], maTurn: [MA_WORDS, "이평선 방향"],
  turn: [/MACD|OBV|맥디|맥드|지표|전환|돌아[서선섰]|맞춰/i, "OBV·MACD 전환"],
  maGap: [MA_WORDS, "이평선 간격"], maAligned: [MA_WORDS, "정배열"], fvg: [/fvg|공정\s*가치/i, "FVG"], reversal: [/반등|패턴/, "반등 패턴"],
};
const KEEP_WORDS = /유지|추가|기존|좁혀|포함/;
// 사용자가 명시한 조건은 0개여도 유지한다. 인지하지 못하는 종류의 조건도 자동으로 빼지 않는다.
function explicitlyRepeated(keys: string[], text: string) {
  return KEEP_WORDS.test(text) || keys.some(k => CARRY_WORDS[carryGroup(k)]?.[0].test(text) ?? true);
}
const carryGroup = (k: string) => CARRY_GROUPS.find(([, re]) => re.test(k))?.[0] ?? k;

/** 직전 조회가 조건 검색이었으면 그 조건 */
function prevScreenArgs(history: ChatTurn[]): Record<string, unknown> | null {
  const m = /^screen_stocks (\{[\s\S]*\})$/.exec(history.at(-2)?.lastQuery ?? "");
  try {
    return m ? (JSON.parse(m[1]) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * 새 질문에 따라붙은 앞 조건 떼기: 이번 질문이 새 조건을 둘 이상 말했고('ML상위 이고 거래대금 100억') 앞 조건은 말하지 않았으면 새 질문으로 봄.
 * '거래대금이 200억 이상'처럼 하나만 더하면 앞 결과를 좁히는 말이라 그대로 둠. '그중·여기서·추가·네'도 그대로. 날짜(asOfDate)는 건드리지 않음
 */
export function staleCarry(prev: Record<string, unknown> | null, args: Record<string, unknown>, question: string): { args: Record<string, unknown>; note: string } | null {
  const q = question.trim();
  if (!prev || NARROW_WORDS.test(q) || KEEP_WORDS.test(q) || (q.length <= 12 && AFFIRM.test(q))) return null;
  const split = carryOverSplit(prev, args);
  if (!split) return null;
  const spoken = new Set(Object.keys(split.fresh).filter((k) => !CARRY_META.has(k) && args[k] != null).map(carryGroup).filter((g) => g !== "asOf"));
  if (spoken.size < 2) return null;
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
export function carryOverSplit(prev: Record<string, unknown>, args: Record<string, unknown>): { fresh: Record<string, unknown>; dropped: string[] } | null {
  const keys = Object.keys(args).filter((k) => !CARRY_META.has(k) && args[k] != null);
  const same = (k: string) => k in prev && JSON.stringify(prev[k]) === JSON.stringify(args[k]);
  const freshGroups = new Set(keys.filter((k) => !same(k)).map(carryGroup));
  if (!freshGroups.size) return null;
  const dropped = keys.filter((k) => same(k) && !freshGroups.has(carryGroup(k)));
  if (!dropped.length) return null;
  const fresh = Object.fromEntries(Object.keys(args).filter((k) => !dropped.includes(k)).map((k) => [k, args[k]]));
  return { fresh, dropped };
}

/** 앞 조건을 뺀 결과일 때 안내 한 줄 — '이렇게 찾았어요' 줄 바로 아래 (없으면 '마감 기준' 줄 아래, 그것도 없으면 맨 앞). AI가 이미 '합치면'을 말했으면 안 붙임 */
export function withCarryNote(text: string, note: string | null): string {
  if (!note || (/합치면/.test(note) && /합치면|합쳐서|합친/.test(text))) return text;
  const lines = text.split("\n");
  let i = lines.findIndex((l) => /이렇게 찾았어요/.test(l));
  if (i < 0) i = lines.findIndex((l) => /마감\s*기준/.test(l));
  lines.splice(i + 1, 0, note);
  return lines.join("\n");
}

export function fixFoundLine(text: string, conds: string[] | null, only?: { count: number; pastDay?: boolean }): string {
  if (!conds?.length || conds[0].startsWith("조건 없음")) return text;
  if (only) return writeFoundLine(text, conds, only);
  const allowed = new Set(conds.join(" ").replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? []);
  return text.replace(/(이렇게 찾았어요\s*[:：]\s*)([^\n]*)/, (m, head: string, body: string) => {
    const used = body.replace(/\d{1,2}월\s*\d{1,2}일/g, "").replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? [];
    return used.every((n) => allowed.has(n)) ? m : `${head}${conds.join(" + ")}`;
  });
}

/**
 * '이렇게 찾았어요' 줄을 코드가 실제 조건으로 씀 (2026-12-23 19:58 아버지: 조건은 '장중 고가 대비 -5%'로 맞게 걸고 글은 '최근 20거래일 최고가 대비'라 함).
 * 줄이 없으면 머리말('마감 기준') 아래에 넣고, 머리말 줄에 AI가 조건을 풀어 쓴 문장은 개수만 남김. 지난 날 자료면 '오늘' → '그날'
 */
function writeFoundLine(text: string, conds: string[], { count, pastDay }: { count: number; pastDay?: boolean }): string {
  const line = `이렇게 찾았어요: ${conds.map((c) => (pastDay ? c.replace(/오늘/g, "그날").replace(/어제/g, "그 전날") : c)).join(" + ")}`;
  const lines = text.split("\n");
  const i = lines.findIndex((l) => /이렇게 찾았어요/.test(l));
  if (i >= 0) {
    const m = /^(.*?)이렇게 찾았어요\s*[:：]?\s*(.*)$/.exec(lines[i])!;
    const rest = /\.\s+(\S.*)$/.exec(m[2].replace(/^[^.]*?(?=\.\s)/, "")); // 같은 줄에 이어 쓴 다음 문장은 살림
    lines.splice(i, 1, ...(m[1].trim() && !/^[-*•\s]+$/.test(m[1]) ? [m[1].trim()] : []), line, ...(rest ? [rest[1]] : []));
    return lines.join("\n");
  }
  const h = lines.findIndex((l) => /마감\s*기준/.test(l));
  if (h < 0) return `${line}\n${text}`;
  const m = /^(.*?마감\s*기준)(?:이에요|예요|입니다|으로)?\s*[.,]?\s*(.*)$/.exec(lines[h])!;
  const told = m[2] && /이상|이하|대비|최고가|최저가|최저점|조건/.test(m[2]);
  lines.splice(h, 1, m[1], line, ...(told ? [`조건에 맞는 종목은 ${count.toLocaleString("ko-KR")}개예요.`] : m[2] ? [m[2]] : []));
  return lines.join("\n");
}

/** 글 속 숫자 실수: 쉼표 자리('9,2231억' → '92,231억')와 종목 등락률의 소수점 밀림('다비오: 18.0% 오른' ← 실제 180%). 2026-12-21·22 가벼운 모델 */
export function fixNumbers(text: string, items: { name: string; sub?: string; chg?: number }[]): string {
  let out = text.replace(/(?<![\d.,])\d{1,3}(?:,\d+)+(?![\d,])/g, (m) => {
    const groups = m.split(",");
    return groups.slice(1).every((g) => g.length === 3) || groups.slice(1).every((g) => g.length <= 2) ? m : Number(groups.join("")).toLocaleString("en-US");
  });
  for (const { name, sub, chg } of items) {
    if (chg == null || !name || Math.abs(chg) < 1 || !out.includes(name)) continue;
    const known = (sub?.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    const at = new RegExp(`(${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:\\*\\*)?[^\\n%\\d]{0,12}?[+-]?)(\\d+(?:\\.\\d+)?)(?=\\s*%)`, "g");
    out = out.replace(at, (m, head: string, num: string) => {
      const v = Number(num), real = Math.abs(chg);
      if (known.some((k) => Math.abs(k - v) < 0.06) || Math.abs(v - real) < 0.06) return m;
      return Math.abs(v * 10 - real) < 0.6 || Math.abs(v / 10 - real) < 0.06 ? `${head}${Math.round(real * 100) / 100}` : m;
    });
  }
  return out;
}

/**
 * 찾은 종목들의 평균을 시장 전체처럼 쓴 말 바로잡기 (2026-12-26 아버지: '오늘 전체 시장은 평균 1.32% 올랐어요' — 찾은 302종목 평균, 실제 시장은 -0.12%).
 * 조건 검색만 한 답에만 씀 — 시장 요약·지수를 함께 조회했으면 진짜 시장 평균일 수 있음
 */
export function fixAverageSubject(text: string): string {
  return text.split("\n").map((l) => (/평균|중간\s*값|중간\s*기간|중앙값/.test(l) && !/^이렇게 찾았어요/.test(l)
    ? l.replace(/(?:시장\s*)?전체\s*(?:해당\s*|상승\s*|하락\s*)?(시장|종목들|종목)(은|는|의)(?=[^.\n]{0,24}?(?:평균|중간|중앙))/g, (_m, _w: string, j: string) => `찾은 종목${j === "의" ? "의" : "은"}`)
    : l)).join("\n");
}

/** 카드에 그날 등락률·종가·거래대금이 다 있는 목록 조회 */
const LIST_TOOLS = new Set(["screen_stocks", "find_streak_movers", "find_investor_streaks", "find_reversal_patterns"]);
const FLIP: Record<string, string> = { 오른: "내린", 상승한: "하락한", 뛴: "내린", 급등한: "하락한", 내린: "오른", 하락한: "상승한", 떨어진: "오른" };

/**
 * 답 글에 적힌 종목별 등락률·종가·거래대금을 실제 값과 대조해, 조회 결과 어디에도 없는 숫자면 실제 값으로 바꿈
 * (2026-12-26 '하락추세에서 반등': 알체라 +18.55%·1,425원·37억을 '15.2% 오른 알체라(14,200원, 거래대금 342억 원)'이라 함).
 * 어느 종목의 숫자인지 분명한 자리만: 이름 바로 앞 'N% 오른', 이름 바로 뒤 괄호 안, 그 종목만 있는 글머리 줄의 '종가 N원'·'거래대금 N억'
 */
export function fixStockFacts(text: string, items: { name: string; sub?: string; sub2?: string; chg?: number; tv?: number; close?: number }[], seen: Map<string, number[]> = new Map()): string {
  const named = items.filter((x) => x.close != null && x.chg != null && x.name && text.includes(x.name)).sort((x, y) => y.name.length - x.name.length);
  if (!named.length) return text;
  const num = (v: string) => Number(v.replace(/,/g, ""));
  return text.split("\n").map((line) => {
    if (/이렇게 찾았어요/.test(line)) return line;
    // 이름 자리: 긴 이름부터, 겹치지 않게
    const spots: { at: number; end: number; x: (typeof named)[number] }[] = [];
    for (const x of named) {
      for (let i = line.indexOf(x.name); i >= 0; i = line.indexOf(x.name, i + 1)) {
        const end = i + x.name.length;
        if (/[가-힣A-Za-z0-9]/.test(line[i - 1] ?? " ") || spots.some((s) => i < s.end && end > s.at)) continue;
        if (x.name.length <= 2 && !/^(?:\*\*)?\s*[(:]/.test(line.slice(end))) continue; // '대상'·'전방'처럼 흔한 낱말
        spots.push({ at: i, end, x });
      }
    }
    if (!spots.length) return line;
    let out = line;
    for (const { at, end, x } of spots.sort((p, q) => q.at - p.at)) {
      const known = [x.chg!, ...[...`${x.sub ?? ""} ${x.sub2 ?? ""}`.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => num(m[0])), ...(seen.get(x.name) ?? [])].map(Math.abs);
      const okPct = (v: string) => {
        const digits = v.split(".")[1]?.length ?? 0;
        return known.some((k) => Math.abs(k - Math.abs(Number(v))) < (digits === 0 ? 0.51 : 0.06));
      };
      const chg = Math.round(Math.abs(x.chg!) * 100) / 100;
      const tv = Math.round(x.tv ?? 0);
      const okEok = (v: string) => Math.abs(num(v) - tv) <= Math.max(1, tv * 0.02) || (seen.get(x.name) ?? []).some((k) => Math.abs(Math.abs(k) - num(v)) < 1);
      const eok = (s: string) => (/평균/.test(s) ? s : s
        .replace(/(거래대금[이은]?\s*(?:약\s*)?)([\d,]+)(?=\s*억)/, (m, head: string, v: string) => (okEok(v) ? m : head + tv.toLocaleString("en-US")))
        .replace(/([\d,]+)(?=\s*억\s*원?의\s*거래대금)/, (m, v: string) => (okEok(v) ? m : tv.toLocaleString("en-US"))));
      const won = (s: string) => s.replace(/(종가\s*(?:는\s*)?)([\d,]+)(?=\s*원)/, (m, head: string, v: string) => (num(v) === x.close || (seen.get(x.name) ?? []).includes(num(v)) ? m : head + x.close!.toLocaleString("en-US")));
      let tail = out.slice(end);
      const paren = /^((?:\*\*)?\s*(?:\((?:KOSPI|KOSDAQ|코스피|코스닥)\)\s*)?\()([^()\n]*)(?=\))/.exec(tail);
      if (paren) {
        const inside = paren[2].split(/(,\s+|\s*·\s*)/).map((p) => won(eok(p))
          .replace(/^(\s*)([\d,]+)(\s*원\s*)$/, (m, a: string, v: string, b: string) => (num(v) === x.close ? m : a + x.close!.toLocaleString("en-US") + b))
          .replace(/^(\s*(?:오늘\s*)?)([+-]?)(\d+(?:\.\d+)?)(\s*%\s*(?:상승|하락)?\s*)$/, (m, a: string, sign: string, v: string, b: string) => (okPct(v) ? m
            : `${a}${sign || x.chg! < 0 ? (x.chg! < 0 ? "-" : "+") : ""}${chg}${b.replace(/상승|하락/, x.chg! < 0 ? "하락" : "상승")}`))).join("");
        tail = paren[1] + inside + tail.slice(paren[0].length);
      }
      // 글머리 줄에 종목이 하나뿐이면 줄 끝까지 그 종목 얘기
      if (spots.length === 1 && /^\s*(?:[-*•]|\d+\.)\s/.test(line)) tail = won(eok(tail));
      const head = out.slice(0, at).replace(/([+-]?)(\d+(?:\.\d+)?)(\s*%\s*)(오른|상승한|뛴|급등한|내린|하락한|떨어진)(\s*(?:\*\*)?)$/, (m, _s: string, v: string, p: string, verb: string, gap: string) => {
        if (okPct(v)) return m;
        const up = /오른|상승|뛴|급등/.test(verb);
        return `${chg}${p}${up === x.chg! >= 0 ? verb : FLIP[verb]}${gap}`;
      });
      out = head + out.slice(at, end) + tail;
    }
    return out;
  }).join("\n");
}

/** 이상한 머리말 정리: "증권데이터 분석 중..." · '---' 줄 · "### [검색 결과]" 같은 대괄호 제목 */
export function tidyAnswer(text: string): string {
  return text
    .replace(/^[^\n]{0,30}?(?:분석|조회|검색|확인)\s*중\s*(?:\.{2,}|…)\s*/, "")
    .split("\n")
    .filter((l) => !/^\s*-{3,}\s*$/.test(l) && !/^\s*#{1,6}\s*\[[^\]]*\]\s*$/.test(l))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** 답 첫머리 'O월 O일 마감 기준'이 이번 조회의 기준일과 다르면 바로잡기 — AI가 지시문 예시 날짜를 베낀 일(2026-12-11 '12월 4일 마감 기준')
 *  기준일이 여럿이면(수급이 하루 늦는 등) 그중 하나와 맞으면 그대로 둔다 */
export function fixDateHeader(text: string, basDds: string[]): string {
  const dds = [...new Set(basDds.filter((d) => /^\d{8}$/.test(d)))].sort();
  if (!dds.length) return text;
  return text.replace(/(\d{1,2})월\s*(\d{1,2})일\s*마감\s*기준/, (m, mo: string, da: string) => {
    const md = `${mo.padStart(2, "0")}${da.padStart(2, "0")}`;
    if (dds.some((d) => d.slice(4) === md)) return m;
    const d = dds.at(-1)!;
    return `${Number(d.slice(4, 6))}월 ${Number(d.slice(6, 8))}일 마감 기준`;
  });
}

export { RateLimited };

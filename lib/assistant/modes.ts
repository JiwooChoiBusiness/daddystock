// 브라우저와 API가 공유하는 선택지. 자동 선택은 항상 서버에서 결정한다.
export const MODES = [
  { id: "auto", label: "자동", description: "질문에 맞는 방식을 선택해요" },
  { id: "quick", label: "빠른 검색", description: "조건에 맞는 종목과 수치를 찾아요" },
  { id: "analysis", label: "종합 분석", description: "시장과 종목의 추세·수급·위험을 함께 살펴요" },
  { id: "strategy", label: "전략 검증", description: "매매 조건을 과거 일봉에 적용해 확인해요" },
] as const;
export type Mode = typeof MODES[number]["id"];
export const DEFAULT_MODE = "auto";
export interface Routing {
  requested: Mode;
  resolved: Exclude<Mode, "auto">;
  reason: string;
}
export const isMode = (v: unknown): v is Mode => MODES.some(m => m.id === v);

export function wantsStrategy(text: string) {
  const q = text.replace(/\s+/g, "");
  if (/(?:백테스트|전략검증|모의실험)(?:는|은|을)?(?:말고|빼고|제외|하지마|없이)/.test(q)) return false;
  return /백테스[트팅]|backtest|전략(?:을)?(?:검증|실험|테스트)|모의실험|시뮬레이션/i.test(q) ||
    /(?:매수해서|매수하고|매수후|매수시|사서|샀|사면|살때|진입).*(?:매도|팔면|보유|손절|익절|수익률|며칠뒤|뒤에팔)/.test(q);
}

export function resolveMode(requested: Mode, text: string, previous?: string, photo = false): Routing {
  if (requested !== "auto") return { requested, resolved: requested, reason: "직접 선택" };
  const q = text.replace(/\s+/g, "");
  const route = (resolved: Routing["resolved"], reason: string) => ({ requested, resolved, reason });
  if (/빠른검색|검색만|목록만|종목명만/.test(q)) return route("quick", "조회만 요청");
  if (wantsStrategy(q)) {
    if (!photo && /종합분석|심층분석|분석하고|분석해주고|분석과|분석도|분석한뒤/.test(q)) {
      return route("analysis", "종목 분석과 전략 검증을 함께 요청");
    }
    return route("strategy", "과거 전략 검증 또는 매매 규칙 요청");
  }
  if (/종합분석|심층분석|분석해|분석좀|분석부탁|정밀분석|리스크|위험요인|장단점|강점과약점|종합적으로|분석[?？!]*$|수급.*(?:차트|추세).*같이|차트.*수급.*같이/.test(q)) {
    return route("analysis", "종합 해석 또는 위험 분석 요청");
  }
  if (!photo && previous?.startsWith("strategy_test ") &&
      ((previous.includes('"pending":"target"') && /^[가-힣0-9A-Za-z&]{2,16}$/.test(q) && !/찾아|얼마|보여/.test(q)) ||
      /(?:^그대로|^같은조건|^다시검증|[0-9]+일(?:로|간|뒤|후|만)|보유|손절|익절|팔기|팔아|매도조건|바꿔|늘려|줄여|로검증|^코스닥전체$|^코스피전체$|^(?:코스피|코스닥)(?:전체|시장|종목)?(?:으로|로|에서)?(?:해줘|검증해줘)?$)/.test(q))) {
    return route("strategy", "직전 전략의 조건 수정");
  }
  return route("quick", photo ? "차트 모양 검색" : "기본 데이터 조회");
}

// 계산식은 서버에서 실행한다. 관리자가 바꿀 수 있는 값은 아래 범위의 정수뿐이다.
export const FIELDS = {
  maxSymbols: { label: "상세 분석 종목 수", min: 1, max: 5, unit: "종목", initial: 3 },
  trendDays: { label: "추세 비교 기간", min: 2, max: 120, unit: "거래일", initial: 20 },
  flowDays: { label: "누적 순매수 기간", min: 1, max: 60, unit: "거래일", initial: 5 },
  riskDays: { label: "위험 측정 기간", min: 2, max: 120, unit: "거래일", initial: 20 },
  historyDays: { label: "검증에 불러올 최대 일봉 수", min: 30, max: 260, unit: "거래일", initial: 260 },
  minTrades: { label: "거래 표본 부족 경고 기준", min: 1, max: 500, unit: "건", initial: 30 },
};
export type Parameters = { [K in keyof typeof FIELDS]: number };
export interface Settings {
  version: number;
  updatedAt: number | null;
  values: Parameters;
}
export const DEFAULTS = Object.fromEntries(Object.entries(FIELDS).map(([key, f]) => [key, f.initial])) as Parameters;
export const INITIAL: Settings = { version: 0, updatedAt: null, values: DEFAULTS };

export function validParameters(raw: unknown): raw is Parameters {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).length !== Object.keys(FIELDS).length) return false;
  return Object.entries(FIELDS).every(([key, f]) => {
    const n = (raw as Record<string, unknown>)[key];
    return typeof n === "number" && Number.isInteger(n) && n >= f.min && n <= f.max;
  });
}

export const METHOD_VERSION = 4;
export const METHODS = [
  {
    id: "market", mode: "analysis", title: "시장 확산도", fields: [],
    formula: "상승한 개별 종목 수 ÷ 등락률이 확인된 개별 종목 수 × 100",
    guide: "시장별로 보합을 포함한다. 지수 등락률과 상승 종목 비중을 구분한다.",
  },
  {
    id: "trend", mode: "analysis", title: "기간 수익률과 이동평균", fields: ["maxSymbols", "trendDays"],
    formula: "N일 수익률 = (현재 수정 종가 ÷ N거래일 전 수정 종가 − 1) × 100. 이격률은 최근 N개 수정 종가의 산술평균을 기준으로 한다.",
    guide: "검색 순서의 앞쪽 종목만 상세 분석한다. 추가 지표는 원래 검색 조건을 바꾸지 않는다.",
  },
  {
    id: "flow", mode: "analysis", title: "주체별 수급", fields: ["flowDays"],
    formula: "최근 N거래일 순매수 금액 합계 ÷ 1억. 외국인과 기관을 구분한다.",
    guide: "누적 순매수와 연속 순매수는 다르다. 시세와 수급의 거래일이 일치하지 않으면 판단을 보류한다.",
  },
  {
    id: "risk", mode: "analysis", title: "일간 변동성과 최대 낙폭", fields: ["riskDays"],
    formula: "일간 등락률의 표본 표준편차(분모 N−1). 최대 낙폭은 구간 내 직전 최고 수정 종가 대비 하락률의 최솟값이다.",
    guide: "변동성은 일간 기준이다. 과거 낙폭은 미래 손실의 한도가 아니다. 누락된 수치를 0으로 대체하지 않는다.",
  },
  {
    id: "ml", mode: "analysis", title: "공개 ML 등급과 모델 상호 검증", fields: [],
    formula: "다음 거래일 시가부터 5거래일째 종가까지의 상대 성과를 본다. ML1은 평균 초과, ML2는 시계열, ML3는 순위, ML4는 상위와 하위 위험을 각각 판단한다. 통합은 ML1·2 순위 평균의 양 끝 10%에서 두 모델 이상 동의와 반대 신호 여부를 확인한다.",
    guide: "같은 기준일의 공개 등급과 근거를 먼저 제시한다. 비교용 판단은 반드시 비교용이라 밝히고 의견 충돌이나 보류 이유를 별도로 설명한다. 보류를 보통으로 간주하거나 등급을 상승 확률 또는 매매 지시로 해석하지 않는다. 없는 근거는 추측하지 않는다.",
  },
  {
    id: "backtest", mode: "strategy", title: "과거 매매 규칙 검증", fields: ["historyDays"],
    formula: "기본 진입은 신호 다음 거래일 시가. 보유 기간 종료일 종가 청산. 동일 일봉에서 손절과 익절에 모두 도달하면 손절 우선.",
    guide: "연속 N일은 정확히 N일(==), N일 이상은 >=로 구별한다. 현재 종목으로 과거를 검증한 결과에는 종목 선택 편향이 있다.",
  },
  {
    id: "statistics", mode: "strategy", title: "거래 표본과 수익 분포", fields: ["minTrades"],
    formula: "승률은 수익 거래 수 ÷ 종료 거래 수. 수익률 평균과 중앙값은 거래비용 차감 후 종료 거래 기준이다.",
    guide: "보유 중인 거래는 제외한다. 같은 날의 여러 종목은 독립 표본으로 단정하지 않는다. 표본 기준은 경고용이며 통계적 유의성이나 미래 확률을 뜻하지 않는다.",
  },
] as const;
export type Method = typeof METHODS[number]["id"];

export function reference(mode: "analysis" | "strategy", p: Parameters) {
  return METHODS.filter(m => m.mode === mode).map(m => {
    const conditions = m.fields.map(k => FIELDS[k].label + " " + p[k] + FIELDS[k].unit).join(", ");
    return [m.title, conditions, m.formula, m.guide].filter(Boolean).join(" · ");
  }).join("\n");
}

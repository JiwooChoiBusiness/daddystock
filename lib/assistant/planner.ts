import { RULE_FIELDS, RULE_GRAMMAR } from "@/lib/lab/ai";
import { checkRule, DEFAULT_RULE, type Rule } from "@/lib/lab/sim";
import { reference, type Parameters } from "./methods";
import { wantsStrategy } from "./modes";
import { TOOL_DECLS } from "./tools";

const labels = { market: "시장", trend: "추세", flow: "수급", risk: "위험", ml: "ML", strategy: "전략 검증" };
export type Agent = keyof typeof labels;
const dataAgents: Agent[] = ["market", "trend", "flow", "risk"];
const valid = (v: unknown): v is Agent => typeof v === "string" && Object.hasOwn(labels, v);
export const agentNames = (agents: Agent[]) => agents.map(a => labels[a]).join(" · ");

export interface PlanInput {
  question: string;
  tool: string;
  agents?: unknown;
  testRule?: unknown;
  progress?: (title: string, result: string) => void;
}

export interface PlanRecord {
  tool: string;
  basDd: string;
  intent: string;
  selection: string;
  reason: string;
  extra?: string;
  checks: string[];
}

// 첫 조회에 필요한 분석 종류를 함께 받는다. 검색 구현이나 직전 조회에는 전달하지 않는다.
export function analysisConfig(question: string, p: Parameters) {
  const test = wantsStrategy(question);
  const declarations = TOOL_DECLS.map(d => {
    const market = ["market_summary", "sector_summary", "index_status"].includes(d.name);
    const allowTest = test && !market;
    return { ...d, parameters: { ...d.parameters, properties: {
      ...d.parameters.properties,
      agents: { type: "ARRAY", items: { type: "STRING", enum: market ? ["market"] :
        [...dataAgents, "ml", ...(allowTest ? ["strategy"] : [])] } },
      ...(allowTest ? { testRule: { type: "OBJECT", properties: RULE_FIELDS, required: ["buy"] } } : {}),
    } } };
  });
  const instructions = [
    "[종합 분석 모드]",
    "질문에 맞는 도구로 조회하면서 각 도구의 agents에 필요한 분석만 선택해. 시장 market, 추세 trend, 수급 flow, 위험 risk, 모델 비교 ml. 일반적인 종목 종합 분석에는 다섯 가지를 함께 사용해.",
    "한 종목은 get_stock, 여러 종목은 compare_stocks로 묶어. 독립 조회는 한 번에 요청하고 처음 결과에 꼭 필요한 근거가 빠졌을 때만 한 차례 보완해. 같은 조건을 반복하지 마.",
    "반환된 analysis의 기간·표본·기준일과 checks의 상반된 근거를 함께 밝혀. 상세 분석은 items에 한정하고 null과 warnings는 한계로 설명해. 미실행 분석과 자료 부족을 구분해. 요청 기간과 기본 기간을 섞지 마.",
    "근거가 없으면 추측하지 말고 부족한 조건을 물어봐. 사용자에게 표시하는 생각 요약과 답변은 한국어로 작성해.",
    reference("analysis", p),
    ...(test ? [
      "전략 검증은 분석한 종목에만 적용해. agents에 strategy를 넣고 명시된 매수·청산 규칙을 testRule에 함께 전달해. 조건이 모호하면 testRule은 생략하고 물어봐. 시점 기본값은 nextOpen. 사용자가 말하지 않은 조건과 숫자를 만들지 마.",
      RULE_GRAMMAR, reference("strategy", p),
      "전략 통계는 analysis.strategy만 사용하고 대상과 거래 비용, 표본 한계를 설명해. 과거 시점에 종목을 다시 고른 실험으로 설명하지 마.",
      "analysis.strategy.compare가 있으면 같은 기간 그냥 들고 있었을 때(holdAvgPct)와 전략대로 했을 때(strategyAvgPct, 비용 반영)를 비교해 어느 쪽이 나았는지 한 문장으로 결론을 말해. 거래가 있었던 종목끼리의 평균이라는 점도 밝혀.",
      "analysis.strategy.open이 있으면 아직 팔지 못하고 들고 있는 거래(산 날·산 값·지금 수익률)를 꼭 밝혀. 이 거래는 승률·거래당 평균엔 빠지고 전략대로 누적엔 들어가.",
    ] : []),
  ].join("\n");
  return { declarations, instructions: "\n\n" + instructions };
}

function readRule(raw: unknown, question: string): Rule | undefined {
  if (!/매수|진입|사서|사면|샀|살때|산뒤|돌파|크로스|정배열|역배열|신고가|신저가|순매수|순매도|신호|상승|하락|오른날|내린날|[><=]/.test(question)) return;
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some(k => !Object.hasOwn(RULE_FIELDS, k))) return;
  const r = raw as Record<string, unknown>;
  if (typeof r.buy !== "string" || !r.buy.trim() || r.buy.length > 500 ||
      (r.sell != null && (typeof r.sell !== "string" || r.sell.length > 500))) return;
  const rule: Rule = { ...DEFAULT_RULE, buy: r.buy.trim(), sell: typeof r.sell === "string" && r.sell.trim() || null };
  for (const k of ["entry", "exit"] as const) {
    if (r[k] == null) continue;
    if (r[k] !== "close" && r[k] !== "nextOpen") return;
    rule[k] = r[k];
  }
  for (const k of ["maxHoldDays", "stopLossPct", "takeProfitPct"] as const) {
    const v = r[k];
    if (v == null || v === 0) continue;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 ||
        (k === "maxHoldDays" && !Number.isInteger(v)) || (k === "stopLossPct" && v >= 100)) return;
    if (!question.match(/\d+(?:\.\d+)?/g)?.some(n => Number(n) === v)) return;
    if (k === "maxHoldDays" && !/보유|유지|들고|일(?:만에|뒤|후|째|간)/.test(question)) return;
    if (k === "stopLossPct" && !/손절|손실|하락|떨어|빠지|내리/.test(question)) return;
    if (k === "takeProfitPct" && !/익절|수익|상승|오르|올라/.test(question)) return;
    rule[k] = v;
  }
  try {
    checkRule(rule);
    return rule;
  } catch {
    return;
  }
}

export function makePlan(input: PlanInput, stocks: number, hasMl: boolean, basDd: string) {
  const q = input.question.replace(/\s+/g, "");
  const test = wantsStrategy(q);
  const requested = Array.isArray(input.agents) ? input.agents.filter(valid).filter(a => a !== "strategy") : [];
  const focus = (["trend", "flow", "risk", "ml", "market"] as const).find(a =>
    ({ trend: /추세만/, flow: /수급만/, risk: /(?:위험|리스크)만/, ml: /(?:ml|모델)(?:분석)?만/i, market: /시장만/ })[a].test(q));
  const defaults: Agent[] = [...dataAgents, ...(hasMl ? ["ml" as const] : [])];
  let agents: Agent[] = Array.from(new Set(requested.length ? requested : defaults));
  if (/ML|모델|머신러닝/i.test(q) && !agents.includes("ml")) agents.push("ml");
  if (/위험|리스크|낙폭/.test(q) && !agents.includes("risk")) agents.push("risk");
  if (/수급|외국인|기관|순매수|순매도/.test(q) && !agents.includes("flow")) agents.push("flow");
  if (/추세/.test(q) && !agents.includes("trend")) agents.push("trend");
  if (focus) agents = [focus];
  if (!stocks) agents = ["market"];
  if (test && stocks) agents.push("strategy");
  const record: PlanRecord = {
    tool: input.tool, basDd, selection: agentNames(agents), checks: [],
    intent: !stocks ? "시장 분석" : (stocks > 1 ? "종목 비교" : "종목 분석") + (test ? "과 전략 검증" : ""),
    reason: !stocks ? "시장 자료 조회" : focus ? "사용자가 지정한 항목" : requested.length ? "AI가 선택한 항목과 질문에 명시된 조건" : "기본 분석 기준 적용",
  };
  // 시장 전체 요청을 검색 결과의 앞쪽 종목으로 대체하지 않는다.
  const wholeMarket = /전종목|전체시장|시장전체|(?:코스피|코스닥)전체|전체종목/.test(q);
  return { agents, record, focused: !!focus, wholeMarket, rule: test && stocks && !wholeMarket ? readRule(input.testRule, q) : undefined };
}

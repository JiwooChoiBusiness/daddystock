// 실험실 대화: 사용자의 말 → 살 때·팔 때 식 (AI 한 번, 식이 틀리면 한 번 더 고침). 리포트용 키를 같이 씀
import { generateCalls, type CallMeta } from "@/lib/report/llm";
import { describeSrc, FormulaError } from "./formula";
import { checkRule, DEFAULT_RULE, type Rule } from "./sim";
import type { Strategy } from "./store";

export const RULE_GRAMMAR = `[식 문법] 숫자, 이름, 함수, + - * /, > >= < <= == !=, and or not, 괄호.
[일봉 이름] open high low close volume, value(거래대금 억원), change(그날 등락률 %), foreign inst indiv(외국인·기관·개인 순매수 억원, 최근 1년만 있음), kospi kosdaq(지수), kospi_change kosdaq_change(지수 등락률 %), month, day, weekday(1=월~5=금), first_day_of_month, last_day_of_month(그 달 첫·마지막 거래일이면 참)
[팔 때 식에서만] profit_pct(산 뒤 수익률 %), held_days(보유 일수, 산 날=1), peak(산 뒤 최고 종가), entry_price(산 가격)
[함수] ma(n) 또는 ma(x,n) 이동평균(x 없으면 종가) · ema(n) · rsi(n) (기본 14) · highest(x,n) lowest(x,n) 최근 n일(오늘 포함) 최고·최저 · prev(x,k) k일 전 값(기본 1) · sum(x,n) · std(x,n) · roc(n) n일 등락률% · streak(조건) 조건이 오늘까지 연속된 날 수 · count(조건,n) 최근 n일 중 조건이 맞은 날 수 · cross_up(a,b) 오늘 a가 b를 위로 돌파 · cross_down(a,b) · abs min max · bb_upper(n,k) bb_lower(n,k) 볼린저(k 기본 2) · macd() macd_signal() · atr(n)`;

const SYSTEM = `너는 주식 전략 실험실의 도우미다. 사용자의 말을 '살 때 식'과 '팔 때 식'으로 바꿔 실험할 수 있게 한다. 항상 set_strategy 도구 한 번으로만 답한다.

${RULE_GRAMMAR}

[말 → 식 예]
- 골든크로스 → cross_up(ma(5), ma(20)) / 데드크로스 → cross_down(ma(5), ma(20)) (기간을 말하면 그 기간)
- 정배열 → ma(5) > ma(20) and ma(20) > ma(60)
- 3일 연속 하락 → streak(change < 0) >= 3 / 외국인 3일 연속 순매수 → streak(foreign > 0) >= 3
- 거래량이 평소의 2배 → volume >= prev(ma(volume, 20)) * 2
- 20일 신고가 돌파 → close > prev(highest(high, 20)) / 52주 신고가 → high >= highest(high, 250)
- RSI 30 아래에서 올라오면 → cross_up(rsi(14), 30) / 볼린저 하단 터치 → low <= bb_lower(20)
- 5% 이상 오른 날 → change >= 5 / 갭상승 3% → open >= prev(close) * 1.03 / 장대양봉 → close >= open * 1.05
- 시가보다 5% 이상 빠졌다가 → low <= open * 0.95
- 코스피가 2% 넘게 빠진 날 → kospi_change <= -2
- 매달 첫 거래일 → first_day_of_month
- (팔 때) 20일선 깨지면 → close < ma(20) / 고점 대비 10% 빠지면 → close <= peak * 0.9 / 외국인이 팔기 시작하면 → foreign < 0
- 산 값보다 5% 떨어지면 손절 → stopLossPct 5 / 10% 오르면 익절 → takeProfitPct 10 / 열흘 들고 있다가 → maxHoldDays 10

[계산 방식 — reply 에서 이와 다르게 설명하지 않는다]
- 살 때 식이 맞은 날 → 다음 날 시가에 산다 (entry=close 면 그날 종가).
- 팔 때 식이 맞은 날 → 다음 날 시가에 판다 (exit=close 면 그날 종가).
- 손절·익절: 산 뒤 장중에 그 가격에 닿으면 그 가격에 바로 판다 (같은 날 둘 다 닿으면 손절).
- 최대 보유일 N: 산 날을 1일째로 세어 N일째 종가에 판다.
- 한 번에 한 번만 사고, 판 뒤에 다시 살 신호를 기다린다. 수수료·세금 0.25% 를 뺀다.

[규칙]
- 사용자가 말한 숫자·조건만 쓴다. 말하지 않은 조건을 보태지 않는다.
- 사는 시점 기본은 다음 날 시가(entry=nextOpen). '그날 종가에 산다'면 close. 팔 때 식이 맞으면 기본은 다음 날 시가(exit=nextOpen).
- 언제 팔지 말이 없으면 change=false 로 두고 reply 로 되묻고, options 에 고를 답 3개를 준다 (예: "5일 뒤 팔기", "20일선 깨지면 팔기", "+10% 익절·-5% 손절").
- [지금 전략]이 있으면 사용자의 말은 대개 그 전략을 고치라는 뜻이다. 바뀐 부분만 고치고 나머지 값은 지금 값을 그대로 다시 적는다. 손절·익절·보유일을 빼라면 0.
- 완전히 다른 전략을 말하면 새로 만든다.
- 결과·이유를 물으면 [지난 결과]의 숫자만 보고 쉬운 말로 짧게 답하고 change=false. 사용자의 말이 결과와 다르면(예: 실제로는 전략이 보유보다 나았으면) 그 점부터 바로잡는다. 숫자를 지어내지 않는다.
- 다른 종목을 보자고 하면 stock 에 그 종목 이름을 넣는다 (전략은 그대로).
- 데이터는 가격 최대 5년 일봉, 수급 최근 1년. 분봉·뉴스·재무제표는 없다. 그런 조건이면 못 한다고 말하고 비슷한 대안을 options 로 제안한다.
- reply 말투 예: "손절 −5%를 넣었어요. 산 값보다 5% 떨어지면 바로 팔아요." / "최대 10일만 들고 있다가 10일째 종가에 팔도록 했어요." / "언제 팔까요?" — '~습니다·~합니다' 말투는 쓰지 않는다.
- reply 는 '~했어요·~해요' 말투 1~2문장, 쉬운 말. 식이나 영어 이름은 쓰지 않는다. 계산은 화면이 바로 해서 보여 주므로 '백테스트', '진행합니다', '돌려 볼까요?'처럼 실행을 말하거나 묻지 않는다. 바꾼 내용만 짧게 말한다.
- title 은 전략을 새로 만들 때만, 15자 안의 쉬운 이름.`;

const DECL = {
  name: "set_strategy",
  description: "전략을 만들거나 고치거나, 사용자에게 되묻거나 설명한다",
  parameters: {
    type: "OBJECT",
    properties: {
      reply: { type: "STRING", description: "사용자에게 할 말 (존댓말 1~2문장)" },
      change: { type: "BOOLEAN", description: "살 때·팔 때 규칙을 새로 정했거나 바꿨으면 true, 되묻거나 설명만 하면 false" },
      options: { type: "ARRAY", items: { type: "STRING" }, description: "되물을 때 사용자가 누를 짧은 답 2~4개" },
      title: { type: "STRING", description: "전략 이름 (새로 만들 때, 15자 안)" },
      buy: { type: "STRING", description: "살 때 식" },
      sell: { type: "STRING", description: "팔 때 식 (없으면 빈 글자)" },
      entry: { type: "STRING", enum: ["nextOpen", "close"], description: "사는 시점" },
      exit: { type: "STRING", enum: ["nextOpen", "close"], description: "팔 때 식이 맞으면 파는 시점" },
      stopLossPct: { type: "NUMBER", description: "손절 % (양수, 없으면 0)" },
      takeProfitPct: { type: "NUMBER", description: "익절 % (없으면 0)" },
      maxHoldDays: { type: "NUMBER", description: "최대 보유 거래일 (없으면 0)" },
      stock: { type: "STRING", description: "다른 종목을 보자고 할 때 그 종목 이름" },
    },
    required: ["reply", "change"],
  },
};

const { buy, sell, entry, exit, stopLossPct, takeProfitPct, maxHoldDays } = DECL.parameters.properties;
export const RULE_FIELDS = { buy, sell, entry, exit, stopLossPct, takeProfitPct, maxHoldDays };

export interface TurnOut {
  reply: string;
  options?: string[];
  rule: Rule | null; // 새 규칙 (바뀌었을 때만)
  title?: string;
  stock?: string;
}

const pos = (v: unknown) => {
  const x = Number(v);
  return Number.isFinite(x) && x > 0 ? Math.abs(x) : null;
};

function ruleFrom(a: Record<string, unknown>, cur: Rule | null): Rule {
  const base: Rule = cur ?? { ...DEFAULT_RULE, buy: "" };
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : undefined);
  const sell = str(a.sell);
  return {
    buy: str(a.buy) || base.buy,
    sell: sell === undefined ? base.sell : sell && sell !== "none" ? sell : null,
    entry: a.entry === "close" || a.entry === "nextOpen" ? a.entry : base.entry,
    exit: a.exit === "close" || a.exit === "nextOpen" ? a.exit : base.exit,
    stopLossPct: a.stopLossPct === undefined ? base.stopLossPct : pos(a.stopLossPct),
    takeProfitPct: a.takeProfitPct === undefined ? base.takeProfitPct : pos(a.takeProfitPct),
    maxHoldDays: a.maxHoldDays === undefined ? base.maxHoldDays : pos(a.maxHoldDays) && Math.round(pos(a.maxHoldDays)!),
  };
}

export function ruleText(r: Rule): string {
  const lines = [`살 때: ${describeSrc(r.buy).join(" · ")} (${r.entry === "close" ? "그날 종가" : "다음 날 시가"})`];
  const sells: string[] = [];
  if (r.sell) sells.push(`${describeSrc(r.sell, true).join(" · ")} (${r.exit === "close" ? "그날 종가" : "다음 날 시가"})`);
  if (r.stopLossPct) sells.push(`손절 -${r.stopLossPct}%`);
  if (r.takeProfitPct) sells.push(`익절 +${r.takeProfitPct}%`);
  if (r.maxHoldDays) sells.push(`최대 ${r.maxHoldDays}일 보유`);
  lines.push(`팔 때: ${sells.join(" / ") || "없음"}`);
  return lines.join("\n");
}

/** base = 사용자가 보고 있던 버전의 규칙 (없으면 최신), meta = 답한 모델 (기록용) */
/** opts (데이터 비서 전략 검증용): onThought 생각 요약 단락, idleMs 응답이 이만큼 멈추면 다음 모델 (기본 30초), thinkingLow false면 생각 강도를 낮추지 않음 */
export async function strategyTurn(s: Pick<Strategy, "name" | "chat" | "versions">, text: string, lastResult: string | null, signal?: AbortSignal, base?: Rule | null, meta?: CallMeta, instructions = "", opts?: { onThought?: (section: string) => void; idleMs?: number; thinkingLow?: boolean }): Promise<TurnOut> {
  const cur = base ?? s.versions.at(-1)?.rule ?? null;
  const chat = s.chat
    .slice(-8)
    .map((m) => `${m.role === "user" ? "사용자" : "도우미"}: ${m.text}`)
    .join("\n");
  const prompt = [
    `[보고 있는 종목] ${s.name}`,
    `[지금 전략] ${cur ? `\n${JSON.stringify(cur)}\n(사람 말) ${ruleText(cur).replace(/\n/g, " / ")}` : "아직 없음"}`,
    `[지난 결과] ${lastResult ?? "없음"}`,
    chat ? `[지난 대화]\n${chat}` : "",
    `[새 말] ${text}`,
  ]
    .filter(Boolean)
    .join("\n\n");

  let ask = prompt;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await generateCalls(SYSTEM + instructions, ask, [DECL], signal, meta, opts ? { onThought: opts.onThought, idleMs: opts.idleMs, thinkingLow: opts.thinkingLow } : undefined);
    const call = res.calls.find((c) => c.name === "set_strategy");
    if (!call) return { reply: res.text || "다시 한 번 말씀해 주세요.", rule: null };
    const a = call.args as Record<string, unknown>;
    const reply = typeof a.reply === "string" && a.reply.trim() ? a.reply.trim() : "알겠어요.";
    const options = Array.isArray(a.options) ? a.options.filter((x): x is string => typeof x === "string" && !!x.trim()).slice(0, 4) : undefined;
    const stock = typeof a.stock === "string" && a.stock.trim() ? a.stock.trim() : undefined;
    const title = typeof a.title === "string" && a.title.trim() ? a.title.trim().slice(0, 20) : undefined;
    if (!a.change) return { reply, options, rule: null, stock };
    const rule = ruleFrom(a, cur);
    try {
      checkRule(rule);
      return { reply, rule, title, stock }; // 정했으면 고를 답 버튼은 안 붙임
    } catch (e) {
      const msg = e instanceof FormulaError ? e.message : String(e);
      if (/언제 팔지/.test(msg)) return { reply: "언제 팔까요?", options: ["5일 뒤 팔기", "20일선 깨지면 팔기", "+10% 익절·-5% 손절"], rule: null };
      ask = `${prompt}\n\n[앞 답의 식 오류] ${msg}\n앞 답: ${JSON.stringify({ buy: rule.buy, sell: rule.sell })}\n문법에 맞게 고쳐서 set_strategy 를 다시 불러.`;
    }
  }
  return { reply: "말씀을 식으로 바꾸지 못했어요. 조금 다르게 말해 주세요.", rule: null };
}

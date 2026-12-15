// 장 마감 시점의 순위만 입력받는다. 실전과 과거 실험에서 동일한 규칙을 사용한다.
export const RULE_VERSION = 1;
export const MODELS = ["ML1", "ML2", "ML3", "ML4"] as const;
export type Model = typeof MODELS[number];
export const GROUPS = {
  upper: "상위 일치", lower: "주의 일치", conflict: "모델 간 충돌", both: "ML4 양쪽",
  singleUpper: "상위 한 곳", singleLower: "주의 한 곳", neutral: "중립", incomplete: "판단 보류",
} as const;
export type Group = keyof typeof GROUPS;
export interface Decision {
  code: string;
  upper: Model[];
  lower: Model[];
  both: boolean;
  conflict: boolean;
  group: Group;
}
export interface Signals {
  code: string;
  g?: 1 | 0 | -1;
  rank2?: number;
  rank3?: number;
  rank4?: number;
  risk4?: number;
}

/** ML4의 두 명단은 독립적으로 확인한다. 한 종목을 두 방향의 동의로 세지 않는다. */
export function decide(row: Signals, n: number, verified: boolean): Decision {
  const upper: Model[] = [], lower: Model[] = [];
  const k = Math.max(1, Math.floor(n / 10));
  function vote(model: Model, rank?: number) {
    if (rank == null) return;
    if (rank <= k) upper.push(model);
    else if (rank > n - k) lower.push(model);
  }
  if (row.g === 1) upper.push("ML1");
  if (row.g === -1) lower.push("ML1");
  vote("ML2", row.rank2);
  vote("ML3", row.rank3);
  if (row.rank4 != null && row.rank4 <= k) upper.push("ML4");
  if (row.risk4 != null && row.risk4 <= k) lower.push("ML4");

  const both = upper.includes("ML4") && lower.includes("ML4");
  const conflict = upper.some(a => lower.some(b => a !== b));
  const complete = verified && row.g != null && row.rank2 != null && row.rank3 != null && row.rank4 != null && row.risk4 != null;
  let group: Group = "neutral";
  if (!complete) group = "incomplete";
  else if (both) group = "both";
  else if (conflict) group = "conflict";
  else if (upper.length >= 2) group = "upper";
  else if (lower.length >= 2) group = "lower";
  else if (upper.length) group = "singleUpper";
  else if (lower.length) group = "singleLower";
  return { code: row.code, upper, lower, both, conflict, group };
}

export function describeDecision(d: Decision): string {
  const up = d.upper.join("·"), down = d.lower.join("·");
  switch (d.group) {
    case "incomplete": return "네 모델의 같은 날 결과를 모두 검증할 수 없어 종합 판단을 보류해요.";
    case "both": return "ML4가 상위와 주의 양쪽에 있어요. 방향이 불분명해서 일치 집계에서 제외해요.";
    case "conflict": return up + "의 상위 판단과 " + down + "의 주의 판단이 엇갈려요.";
    case "upper": return up + "의 상위 판단이 일치해요. 주의 신호는 없어요.";
    case "lower": return down + "의 주의 판단이 일치해요. 상위 신호는 없어요.";
    case "singleUpper": return up + "만 상위로 분류했어요.";
    case "singleLower": return down + "만 주의로 분류했어요.";
    case "neutral": return "네 모델 모두 상위나 주의로 분류하지 않았어요.";
  }
}

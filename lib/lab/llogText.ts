// 실험실 기록의 모양 · 보여 줄 글 · 월간 집계 — 저장소 코드가 없어서 서버(기록·보관본)와 설정 화면이 같이 씀
export type LLogKind = "new" | "turn" | "sim" | "bulk" | "delete";

export interface LLogEntry {
  id: string;
  at: number;
  who: { account: string; name: string; ua?: string };
  kind: LLogKind;
  strategy: { id: string; title: string };
  stock?: { code: string; name: string };
  ms: number;
  error?: string;
  n?: number; // 쓴 버전 (대화로 바뀌었으면 새 버전 번호)
  // 대화
  q?: string;
  changed?: boolean;
  rule?: string; // 바뀐 전략 (ruleText — 살 때 / 팔 때)
  reply?: string; // 답 앞부분
  models?: string[];
  // 차트로 보기
  years?: number;
  sim?: { trades: number; winRate: number; totalRet: number; holdRet: number };
  // 여러 종목
  target?: string; // 거래대금 상위 100 · 관심 종목 …
  bulk?: { stocks: number; withTrades: number; trades: number; winRate: number; avgTotal: number; avgHold: number; beatHold: number };
}

export const LLOG_KIND: Record<LLogKind, string> = { new: "새 전략", turn: "대화", sim: "차트로 보기", bulk: "여러 종목", delete: "삭제" };

const pct = (v: number) => `${v > 0 ? "+" : ""}${v}%`;

/** 기록 한 건을 두 줄로: 무엇을 했는지 / 결과 */
export function llogLines(e: LLogEntry): { head: string; result: string } {
  const fail = e.error ? `✕ ${e.error}` : "";
  switch (e.kind) {
    case "turn":
      return { head: e.q ?? "", result: fail || (e.changed ? `✓ v${e.n} ${(e.rule ?? "").replace(/\n/g, " / ")}` : `답만 · ${(e.reply ?? "").slice(0, 80)}`) };
    case "sim": {
      const head = `차트로 보기 · ${e.stock?.name ?? ""} ${e.years ?? 3}년 · v${e.n ?? "?"}`;
      const s = e.sim;
      return { head, result: fail || (s ? `거래 ${s.trades}번 · 이긴 비율 ${s.winRate}% · 전략 ${pct(s.totalRet)} / 보유 ${pct(s.holdRet)}` : "") };
    }
    case "bulk": {
      const head = `여러 종목 · ${e.target ?? ""} · v${e.n ?? "?"}`;
      const b = e.bulk;
      return { head, result: fail || (b ? `${b.stocks}종목 · 거래 ${b.trades}번 · 이긴 비율 ${b.winRate}% · 평균 ${pct(b.avgTotal)} (보유 ${pct(b.avgHold)}) · 보유보다 나은 종목 ${b.beatHold}/${b.withTrades}` : "") };
    }
    case "new":
      return { head: `새 전략 · ${e.stock?.name ?? ""}`, result: fail };
    case "delete":
      return { head: "전략 삭제", result: fail };
  }
}

type Count = Record<string, number>;
const bump = (c: Count, k: string) => {
  c[k] = (c[k] ?? 0) + 1;
};
const top = (c: Count, n: number) =>
  Object.entries(c)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([key, count]) => ({ key, count }));

export interface LabDigest {
  total: number;
  byWho: { key: string; count: number }[];
  byKind: Count;
  avgTurnMs: number;
  models: Count;
  stocks: { key: string; count: number }[]; // 차트로 본 종목
  targets: { key: string; count: number }[]; // 여러 종목 대상
  errors: { key: string; count: number }[];
  events: { at: number; who: string; title: string; kind: LLogKind; text: string; result: string }[];
}

/** 월간 보관본의 실험실 부분 (AI 없이 단순 집계) */
export function summarizeLab(entries: LLogEntry[]): LabDigest {
  const byWho: Count = {};
  const byKind: Count = {};
  const models: Count = {};
  const stocks: Count = {};
  const targets: Count = {};
  const errors: Count = {};
  const turnMs: number[] = [];
  const events: LabDigest["events"] = [];
  for (const e of entries) {
    bump(byWho, e.who.name);
    bump(byKind, e.kind);
    if (e.kind === "turn") turnMs.push(e.ms);
    for (const m of new Set(e.models ?? [])) bump(models, m);
    if (e.kind === "sim" && e.stock) bump(stocks, e.stock.name);
    if (e.kind === "bulk" && e.target) bump(targets, e.target);
    if (e.error) bump(errors, `${LLOG_KIND[e.kind]}: ${e.error.slice(0, 120)}`);
    const l = llogLines(e);
    events.push({ at: e.at, who: e.who.name, title: e.strategy.title, kind: e.kind, text: l.head.slice(0, 300), result: l.result.slice(0, 300) });
  }
  return {
    total: entries.length,
    byWho: top(byWho, 20),
    byKind,
    avgTurnMs: turnMs.length ? Math.round(turnMs.reduce((a, b) => a + b, 0) / turnMs.length) : 0,
    models,
    stocks: top(stocks, 30),
    targets: top(targets, 20),
    errors: top(errors, 10),
    events,
  };
}

// 데이터 비서·관리자 화면의 순수 도우미 (에이전트 진행 합치기, 전략 대상 고르기, 관리자 거르기·데이터 범위 글)
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import AnalysisCard from "@/components/assistant/AnalysisCard";
import SummaryStatus from "@/components/assistant/SummaryStatus";
import { mergeAgent, runningAgent, type AgentRow } from "@/components/assistant/RunProgress";
import { strategyChoices } from "@/components/assistant/ModePicker";
import { modeMatch, sourceText, TraceDetails } from "@/components/admin/AssistantTrace";
import type { QLogEntry } from "./qlog";

const ev = (name: string, status: AgentRow["status"], ms = 0): AgentRow => ({ name, title: name, status, ms });

describe("종합 분석 답변 구분", () => {
  it("자동 요약에만 유효한 재시도 버튼을 표시하고 진행 중에는 중복 요청 방지", () => {
    const html = (kind: "ai" | "automatic" | "unavailable", retrying = false, expiresAt = Date.now() + 1000) =>
      renderToStaticMarkup(createElement(SummaryStatus, { kind, ticket: { id: "test", expiresAt }, retrying, busy: false, onRetry: () => {} }));
    expect(html("automatic")).toContain("데이터 기반 자동 요약");
    expect(html("automatic")).toContain("AI 심층 해석 재시도");
    expect(html("automatic", true)).toContain("disabled");
    expect(html("automatic", false, Date.now() - 1)).not.toContain("<button");
    expect(html("ai")).toContain("AI 종합 해석");
    expect(html("unavailable")).toContain("분석 자료 부족");
    expect(html("unavailable") + html("ai")).not.toContain("<button");
    expect(html("automatic") + html("unavailable") + html("ai")).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe("에이전트 진행 상태 (받은 이벤트만)", () => {
  it("running은 새 줄, 끝난 상태는 같은 이름의 마지막 running 줄을 바꿈", () => {
    let rows: AgentRow[] = [];
    rows = mergeAgent(rows, ev("analysis", "running"));
    rows = mergeAgent(rows, ev("market", "running"));
    rows = mergeAgent(rows, ev("market", "ok", 30));
    rows = mergeAgent(rows, ev("trend", "running"));
    expect(rows.map((r) => `${r.name}:${r.status}`)).toEqual(["analysis:running", "market:ok", "trend:running"]);
    expect(runningAgent(rows)?.name).toBe("trend");
    // 같은 분석이 두 번 돌면 따로
    rows = mergeAgent(rows, ev("trend", "partial", 40));
    rows = mergeAgent(rows, ev("trend", "running"));
    rows = mergeAgent(rows, ev("trend", "ok", 20));
    expect(rows.filter((r) => r.name === "trend").map((r) => r.status)).toEqual(["partial", "ok"]);
    // running 없이 온 끝 이벤트도 버리지 않음
    expect(mergeAgent([], ev("risk", "error", 5))).toEqual([ev("risk", "error", 5)]);
  });
});

describe("전략 검증 대상", () => {
  it("기본은 질문에서, 시장·상위, 보는 종목, 직전 목록은 최대 100종목", () => {
    const base = strategyChoices(null, null);
    expect(base[0]).toMatchObject({ key: "ask" });
    expect(base[0].target).toBeUndefined();
    expect(base.map((c) => c.target?.universe).filter(Boolean)).toEqual(["all", "KOSPI", "KOSDAQ", "top100", "top300"]);
    const codes = Array.from({ length: 130 }, (_, i) => String(100000 + i));
    const all = strategyChoices({ code: "005930", name: "삼성전자" }, { codes, total: 130 });
    expect(all.find((c) => c.key === "stock:005930")?.target).toEqual({ universe: "codes", codes: ["005930"] });
    const last = all.find((c) => c.key === "last")!;
    expect(last.target).toEqual({ universe: "codes", codes: codes.slice(0, 100) });
    expect(last.label).toContain("100");
  });
});

describe("관리자 기록", () => {
  const e = (routing?: QLogEntry["routing"]): QLogEntry => ({ id: "x", at: 0, who: {}, q: "q", turns: 0, ms: 1, calls: [], notes: [], ...(routing ? { routing } : {}) });
  it("관리자만 계획과 토큰 집계 범위를 보고 고객 카드에는 선택한 지표와 비교 근거만 표시", () => {
    const admin = renderToStaticMarkup(createElement(TraceDetails, { e: {
      ...e(), trace: {
        methodVersion: 4, entries: [],
        usage: { calls: 3, limit: 4, tokens: 1234, reported: 2 },
        plans: [{ tool: "get_stock", basDd: "20261201", intent: "종목 분석", selection: "수급", reason: "이 항목만 요청", checks: ["판단 근거"] }],
      },
    } }));
    expect(admin).toContain("3 / 4회");
    expect(admin).toContain("1,234 토큰");
    expect(admin).toContain("2회 집계");
    expect(admin).toContain("이 항목만 요청");
    const html = renderToStaticMarkup(createElement(AnalysisCard, { a: {
      basDd: "20261201", windows: { trendDays: 20, riskDays: 20, flowDays: 5 }, market: [], warnings: [], candidates: 1,
      agents: ["flow"], checks: ["판단 근거"], items: [{ name: "삼성전자", code: "005930", trend: null, risk: null,
        flow: { foreignEok: 3, institutionEok: -4 } }],
    } }));
    expect(html).toContain("판단 근거");
    expect(html).toContain("외국인");
    expect(html).not.toMatch(/자료 부족|최대 낙폭|추세|토큰/);
  });
  it("모드 거르기: 실제 실행 방식 기준, 예전 기록은 '기록 없음'", () => {
    const a = e({ requested: "auto", resolved: "analysis", reason: "r" });
    expect(modeMatch(a, "all")).toBe(true);
    expect(modeMatch(a, "analysis")).toBe(true);
    expect(modeMatch(a, "quick")).toBe(false);
    expect(modeMatch(e(), "none")).toBe(true);
    expect(modeMatch(a, "none")).toBe(false);
  });
  it("데이터 범위 글: 응답에 있는 값만", () => {
    expect(sourceText({ id: "prices", label: "KRX 일봉", from: "20261117", to: "20261215", snapshots: 21 })).toBe("2026.11.17 ~ 2026.12.15 · 21개");
    expect(sourceText({ id: "flows", label: "KRX 투자자 수급", from: "20261215", to: "20261215", snapshots: 1, version: "v2" })).toBe("2026.12.15 · 1개 · 버전 v2");
    expect(sourceText({ id: "history", label: "과거 신호 통계" })).toBe("");
  });
});

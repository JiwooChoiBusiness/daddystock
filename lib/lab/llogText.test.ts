import { describe, expect, it } from "vitest";
import { llogLines, summarizeLab, type LLogEntry } from "./llogText";

const base = { at: 1_765_400_000_000, who: { account: "u1", name: "아버지" }, strategy: { id: "s1", title: "골든크로스" }, ms: 1200 };
const e = (x: Partial<LLogEntry> & Pick<LLogEntry, "kind">, i = 0): LLogEntry => ({ id: `l${i}`, ...base, ...x });

describe("실험실 기록 글", () => {
  it("대화: 바뀌면 새 버전과 규칙, 아니면 답 앞부분, 실패면 오류", () => {
    expect(llogLines(e({ kind: "turn", q: "손절 5% 넣어줘", changed: true, n: 3, rule: "살 때: 5일선이 20일선 위로\n팔 때: 손절 -5%" }))).toEqual({
      head: "손절 5% 넣어줘",
      result: "✓ v3 살 때: 5일선이 20일선 위로 / 팔 때: 손절 -5%",
    });
    expect(llogLines(e({ kind: "turn", q: "이게 뭐야?", changed: false, reply: "5일선은 최근 5일 종가 평균이에요." })).result).toBe("답만 · 5일선은 최근 5일 종가 평균이에요.");
    expect(llogLines(e({ kind: "turn", q: "더 공격적으로", error: "AI 모델이 모두 바쁨" })).result).toBe("✕ AI 모델이 모두 바쁨");
  });

  it("차트로 보기 · 여러 종목: 결과 요약", () => {
    expect(llogLines(e({ kind: "sim", stock: { code: "005930", name: "삼성전자" }, n: 2, years: 3, sim: { trades: 12, winRate: 58, totalRet: 12.3, holdRet: -4 } }))).toEqual({
      head: "차트로 보기 · 삼성전자 3년 · v2",
      result: "거래 12번 · 이긴 비율 58% · 전략 +12.3% / 보유 -4%",
    });
    const bulk = llogLines(e({ kind: "bulk", n: 1, target: "거래대금 상위 100", bulk: { stocks: 100, withTrades: 80, trades: 340, winRate: 52, avgTotal: 3.2, avgHold: 5, beatHold: 41 } }));
    expect(bulk.head).toBe("여러 종목 · 거래대금 상위 100 · v1");
    expect(bulk.result).toBe("100종목 · 거래 340번 · 이긴 비율 52% · 평균 +3.2% (보유 +5%) · 보유보다 나은 종목 41/80");
    expect(llogLines(e({ kind: "sim", stock: { code: "000001", name: "새종목" }, n: 1, years: 1, error: "시세가 너무 짧음" })).result).toBe("✕ 시세가 너무 짧음");
  });

  it("월간 집계: 누가·무엇을·어느 종목·오류", () => {
    const d = summarizeLab([
      e({ kind: "new", stock: { code: "005930", name: "삼성전자" } }, 1),
      e({ kind: "turn", q: "골든크로스로 사줘", changed: true, n: 1, rule: "살 때: …", models: ["gemini-3.5-flash", "gemini-3.5-flash"], ms: 3000 }, 2),
      e({ kind: "turn", q: "왜?", changed: false, reply: "…", models: ["gemini-3.1-flash-lite"], ms: 1000 }, 3),
      e({ kind: "sim", stock: { code: "005930", name: "삼성전자" }, n: 1, years: 3, sim: { trades: 1, winRate: 100, totalRet: 1, holdRet: 2 } }, 4),
      e({ kind: "sim", stock: { code: "005930", name: "삼성전자" }, n: 1, years: 5, error: "시세를 불러오지 못함" }, 5),
      { ...e({ kind: "bulk", n: 1, target: "관심 종목" }, 6), who: { account: "u2", name: "관리자" } },
    ]);
    expect(d.total).toBe(6);
    expect(d.byWho).toEqual([
      { key: "아버지", count: 5 },
      { key: "관리자", count: 1 },
    ]);
    expect(d.byKind).toEqual({ new: 1, turn: 2, sim: 2, bulk: 1 });
    expect(d.avgTurnMs).toBe(2000);
    expect(d.models).toEqual({ "gemini-3.5-flash": 1, "gemini-3.1-flash-lite": 1 });
    expect(d.stocks).toEqual([{ key: "삼성전자", count: 2 }]);
    expect(d.targets).toEqual([{ key: "관심 종목", count: 1 }]);
    expect(d.errors).toEqual([{ key: "차트로 보기: 시세를 불러오지 못함", count: 1 }]);
    expect(d.events[1]).toMatchObject({ who: "아버지", title: "골든크로스", kind: "turn", text: "골든크로스로 사줘" });
  });
});

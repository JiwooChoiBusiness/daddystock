import { describe, expect, it, vi } from "vitest";
import * as llm from "@/lib/report/llm";
import { cleanCandles, rangeFromAxis, readCandles, wantedCount } from "./candleReader";
import { applyColors, parsePattern } from "./candleMatch";
import { composeImageAnswer } from "./gemini";

describe("차트 사진 읽기 정리", () => {
  it("봉 개수 말: '마지막 7개'·'최근 5일'·'6봉' (이평선·기간은 아님)", () => {
    expect(wantedCount("마지막 7개로 찾아줘")).toBe(7);
    expect(wantedCount("최근 5일 모양")).toBe(5);
    expect(wantedCount("오른쪽 6개")).toBe(6);
    expect(wantedCount("이 차트 12봉")).toBe(12);
    expect(wantedCount("봉 4개만")).toBe(4);
    expect(wantedCount("이 차트랑 같은 모양")).toBeNull();
    expect(wantedCount("20일선 위에 있는 것")).toBeNull();
    expect(wantedCount("최근 20일선")).toBeNull();
    expect(wantedCount("마지막 1개")).toBeNull(); // 봉 1개는 모양이 아님
    expect(wantedCount("마지막 30개")).toBeNull(); // 20개까지
  });

  it("AI가 준 봉 정리: 색을 믿고 몸통 방향을 맞추고, 고가·저가는 몸통 바깥, 이상한 건 버림", () => {
    const c = cleanCandles([
      { color: "양", open: 60, high: 70, low: 40, close: 45 }, // 양봉인데 종가 < 시가 → 바꿈
      { color: "음", open: 30, high: 80, low: 20, close: 50 }, // 음봉인데 종가 > 시가 → 바꿈
      { color: "빨강", open: 1, high: 2, low: 0, close: 1 }, // 모르는 색 → 버림
      { color: "도", open: "x", high: 2, low: 0, close: 1 }, // 숫자 아님 → 버림
      { color: "도", open: 50, high: 48, low: 52, close: 50 }, // 고가·저가가 거꾸로 → 몸통 끝으로
    ]);
    expect(c).toEqual([
      { color: "양", o: 45, c: 60, h: 70, l: 40 },
      { color: "음", o: 50, c: 30, h: 80, l: 20 },
      { color: "도", o: 50, c: 50, h: 50, l: 50 },
    ]);
    expect(cleanCandles("x")).toEqual([]);
  });

  it("AI 응답에 빠진 좌표가 있어도 이전 봉으로 개수를 채우지 않음", async () => {
    const bar = { color: "양", open: 15, high: 90, low: 10, close: 80 };
    const candles = [bar, bar, bar, { ...bar, close: null }];
    const generate = vi.spyOn(llm, "generateCalls").mockResolvedValue({
      text: "", calls: [{ name: "save_candles", args: { ok: true, candles } }],
    });
    try {
      const read = await readCandles({ mime: "image/jpeg", data: "mock" }, 3);
      expect(read.candles).toHaveLength(2);
      expect(cleanCandles([null, { ...bar, open: "" }, { ...bar, low: false }])).toEqual([]);
    } finally {
      generate.mockRestore();
    }
  });

  it("가격 눈금으로 구간 변동 폭: 칸 맨 위·아래 가격으로 그 봉들의 최저 → 최고 %", () => {
    const c = cleanCandles([
      { color: "음", open: 80, high: 100, low: 50, close: 60 },
      { color: "양", open: 0, high: 40, low: 0, close: 30 },
    ]);
    expect(rangeFromAxis(c, 300_000, 200_000)).toBe(50); // 200,000 → 300,000
    expect(rangeFromAxis(c, 200_000, 300_000)).toBeNull(); // 위·아래 거꾸로
    expect(rangeFromAxis(c, undefined, 1)).toBeNull();
    expect(rangeFromAxis(c, 100.1, 100)).toBeNull(); // 0.1% — 말이 안 됨
  });

  it("말로 색 고치기: 봉 수만큼일 때만, 몸통 방향도 맞춤", () => {
    const p = parsePattern("음:60,70,40,45 양:45,70,44,68 양:60,80,55,75")!;
    const q = applyColors(p, "음 양 음");
    expect(q.map((b) => b.color).join("")).toBe("음양음");
    expect(q[2]).toMatchObject({ o: 75, c: 60 });
    expect(applyColors(p, "음양")).toBe(p);
    expect(applyColors(p, "음양빨")).toBe(p);
    expect(applyColors(p, undefined)).toBe(p);
  });

  it("사진 답 글: 읽은 모양 · 찾은 수 · 가장 닮은 셋 · 사진 속 종목 순위 · 고치는 법", () => {
    const read = { total: 40, candles: parsePattern("음:60,70,40,45 음:45,50,30,32 양:30,80,28,78")!, stockName: "삼성전자", rangePct: 12.5 };
    const text = composeImageAnswer(read, {
      basDd: "20261214",
      count: 57,
      near: 12,
      nearGaps: "2/2",
      top: { rows: [["에이", 93.1], ["삼성전자", 90.2], ["씨", 88]] },
    });
    expect(text).toBe(
      [
        "12월 14일 마감 기준",
        "",
        "이렇게 읽었어요: 음봉 → 음봉 → 양봉 (사진 속 봉 약 40개 중 오른쪽 3개 · 삼성전자 · 그 구간 변동 폭 약 12.5%)",
        "봉 사이 간격: 붙음 → 붙음",
        "",
        "오늘까지 마지막 3봉이 모양과 간격까지 닮은 종목은 12개예요. 가장 닮은 건 에이(93.1%), 삼성전자(90.2%), 씨(88%)예요.",
        "봉 색 순서만 같은 종목은 45개 더 있어요. 아래 목록에서 '색만 같은 것도'를 누르면 같이 보여요.",
        "사진 속 종목 순위는 2위(삼성전자, 닮음 90.2%)예요.",
        "",
        "닮음은 봉 높이·몸통 길이·봉 사이 간격을 비교한 점수예요. 가격 변동 폭은 반영하지 않아요.",
        "봉을 잘못 읽었으면 '세 번째는 음봉이야'처럼 고쳐 주세요. 봉 수를 줄이려면 '마지막 2개로'처럼 말해 주세요.",
      ].join("\n"),
    );
    const rows = { rows: [["에이", 91], ["비", 88], ["씨", 80]] };
    const part = composeImageAnswer(read, { basDd: "20261214", count: 30, near: 2, nearGaps: "1/2", top: rows });
    expect(part).toContain("봉 사이 간격까지 모두 맞는 종목은 없어서, 간격 2곳 중 1곳이 맞고 모양이 닮은 2개를 먼저 보여 드려요. 가장 닮은 건 에이(91%), 비(88%)예요.");
    const far = composeImageAnswer(read, { basDd: "20261214", count: 30, near: 0, nearGaps: null, top: rows });
    expect(far).toContain("모양과 간격까지 닮은 종목은 오늘 없어요. 봉 색 순서가 같은 종목은 30개고, 그중 모양이 가장 가까운 건 에이(91%), 비(88%), 씨(80%)예요.");
    const none = composeImageAnswer({ ...read, total: 3, stockName: undefined, rangePct: null }, { basDd: "20261214", count: 0 });
    expect(none).toContain("사진 속 봉 3개)");
    expect(none).toContain("찾지 못했어요");
  });
});

// 종목 화면 질문 판정 (2026-12-16 아버지 기록에서 화면 종목 한 개 얘기로 빠졌던 질문들)
import { describe, expect, it } from "vitest";
import { aboutScreenStock } from "./stockContext";

const nhn = { code: "181710", name: "NHN" };

describe("종목 화면에서 물은 질문", () => {
  it("찾기 조건만 말하면 화면 종목을 안 붙임 (시장 전체에서 찾기)", () => {
    for (const q of [
      "30거래일중 저가인곳",
      "장악형이고 5일이평선 보다 아래에  위지",
      "20거래일중 기장 낮은굇에서 5,20이동평균선의 교차",
      "갭상승",
      "갭",
      "오늘 갭상승",
      "3%이상 갭상승",
      "Ml상위  거래대금 30억",
      "2일 연속 상승 하고 외국인과 기관이 2일 연속 순매수",
      "적삼병이고 오늘 7%양봉",
      "외국인이 3일 연속 산 종목",
    ]) expect(aboutScreenStock(q, nhn), q).toBe(false);
  });

  it("화면 종목을 가리키거나 한 종목에 대해 물으면 붙임", () => {
    for (const q of [
      "Ml",
      "왜 올랐어?",
      "PER 얼마야",
      "수급 어때",
      "이 종목 20일 중 최저가",
      "이거 갭 얼마였어",
      "NHN 최근 고점",
      "181710 거래량",
      "지금 사도 돼?",
    ]) expect(aboutScreenStock(q, nhn), q).toBe(true);
  });

  it("직전 목록을 가리키는 말('여기서', '이 종목들')은 화면 종목으로 보지 않음", () => {
    expect(aboutScreenStock("여기서 코스닥만", nhn)).toBe(true); // 조건 없는 이어 묻기는 그대로 (메모가 붙어도 [직전 조회]가 우선)
    expect(aboutScreenStock("여기서 거래대금 100억 이상만", nhn)).toBe(false);
    expect(aboutScreenStock("이 종목들 중 5% 오른 것", nhn)).toBe(false);
  });
});

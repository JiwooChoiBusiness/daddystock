import { describe, expect, it } from "vitest";
import { toDisclosure } from "./disclosures";

describe("네이버 공시 변환", () => {
  it("날짜·제목·제출인·링크", () => {
    expect(toDisclosure("005930", { disclosureId: 123, title: " 삼성전자(주) 주요사항보고서 ", datetime: "2026-12-07T15:42:52", author: "KOSCOM" })).toEqual({
      date: "2026-12-07",
      title: "삼성전자(주) 주요사항보고서",
      filer: "KOSCOM",
      url: "https://m.stock.naver.com/domestic/stock/005930/disclosure/123",
    });
  });
  it("형식이 다르면 버림", () => {
    expect(toDisclosure("005930", { title: "x" })).toBeNull();
    expect(toDisclosure("005930", { datetime: "2026-12-07T00:00:00" })).toBeNull();
  });
});

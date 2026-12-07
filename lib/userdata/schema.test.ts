import { describe, expect, it } from "vitest";
import { mergeData, sanitizeValue } from "./schema";

describe("사용자 데이터 형식 검사", () => {
  it("관심종목: 이상한 항목·중복 빼고 20개까지", () => {
    const list = [{ symbol: "005930.KS", name: "삼성전자", addedAt: 1 }, { symbol: "005930.KS", name: "중복", addedAt: 2 }, { symbol: "<script>", name: "x" }, "문자열"];
    expect(sanitizeValue("watchlist", list)).toEqual([{ symbol: "005930.KS", name: "삼성전자", addedAt: 1 }]);
    const many = Array.from({ length: 30 }, (_, i) => ({ symbol: `${String(i).padStart(6, "0")}.KS`, name: "a", addedAt: i }));
    expect((sanitizeValue("watchlist", many) as unknown[]).length).toBe(20);
    expect(sanitizeValue("watchlist", { a: 1 })).toBeNull();
  });
  it("진입가: 숫자·메모만", () => {
    expect(sanitizeValue("levels", { "005930.KS": { entry: 70000, qty: "10", memo: "메모", updatedAt: 5, hack: 1 } })).toEqual({ "005930.KS": { entry: 70000, memo: "메모", updatedAt: 5 } });
  });
  it("너무 크면 거부", () => {
    expect(sanitizeValue("settings", { x: "a".repeat(70_000) })).toBeNull();
  });
});

describe("첫 로그인 합치기", () => {
  const w = (symbol: string, addedAt = 1) => ({ symbol, name: symbol, addedAt });
  it("관심종목 합집합 (계정 순서 먼저)", () => {
    const m = mergeData({ watchlist: [w("A.KS"), w("B.KS")] }, { watchlist: [w("B.KS"), w("C.KS")] });
    expect((m.watchlist as { symbol: string }[]).map((x) => x.symbol)).toEqual(["A.KS", "B.KS", "C.KS"]);
  });
  it("진입가는 종목별 최근 수정 우선", () => {
    const m = mergeData(
      { levels: { "A.KS": { entry: 1, updatedAt: 10 }, "B.KS": { entry: 2, updatedAt: 30 } } },
      { levels: { "A.KS": { entry: 9, updatedAt: 20 }, "B.KS": { entry: 8, updatedAt: 5 }, "C.KS": { entry: 3, updatedAt: 1 } } }
    );
    expect(m.levels).toEqual({ "A.KS": { entry: 9, updatedAt: 20 }, "B.KS": { entry: 2, updatedAt: 30 }, "C.KS": { entry: 3, updatedAt: 1 } });
  });
  it("설정은 계정에 있으면 계정 것, 없으면 기기 것", () => {
    expect(mergeData({ settings: { theme: "light" } }, { settings: { theme: "dark" } }).settings).toEqual({ theme: "light" });
    expect(mergeData({}, { settings: { theme: "dark" } }).settings).toEqual({ theme: "dark" });
  });
  it("둘 다 비면 비움", () => {
    expect(mergeData({}, {})).toEqual({});
  });
});

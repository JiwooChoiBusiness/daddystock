import { describe, expect, it } from "vitest";
import { mergeSettings } from "./settings";

describe("종목 차트 ML 카드 기본값", () => {
  it("게스트·처음 들어온 사람은 켜진 채로", () => {
    expect(mergeSettings({}).mlOverlay).toBe(true);
  });
  it("직접 끄거나 켜 둔 사람은 그대로", () => {
    expect(mergeSettings({ mlOverlay: false, theme: "dark" }).mlOverlay).toBe(false);
    expect(mergeSettings({ mlOverlay: true }).mlOverlay).toBe(true);
  });
  it("이 항목이 없던 때 저장한 설정은 꺼진 그대로", () => {
    expect(mergeSettings({ theme: "light", chartBars: 60 }).mlOverlay).toBe(false);
  });
});

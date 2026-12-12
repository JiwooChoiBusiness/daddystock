import { describe, expect, it } from "vitest";
import { buildAlertMessage, distancePct, firstHit, makeAlert } from "./price";

const mk = (price: number, basePrice = 100_000, createdAt = Date.parse("2026-12-14T10:00:00+09:00")) => makeAlert({ id: "a1", symbol: "005930.KS", name: "삼성전자", price, basePrice, now: createdAt });
const t = (hm: string) => Date.parse(`2026-12-14T${hm}:00+09:00`);

describe("가격 알림", () => {
  it("지금 가격보다 높으면 '이상', 낮으면 '이하' — 같은 값·0은 안 됨", () => {
    expect(mk(110_000).dir).toBe("above");
    expect(mk(95_000).dir).toBe("below");
    expect(() => mk(100_000)).toThrow("다른 가격");
    expect(() => mk(0)).toThrow("정해 주세요");
  });

  it("정한 뒤의 1분봉만 봄 — 이상은 고가, 이하는 저가가 닿으면", () => {
    const a = mk(110_000);
    const bars = [
      { time: t("09:30"), high: 111_000, low: 100_000 }, // 정하기(10:00) 전 — 안 봄
      { time: t("10:05"), high: 109_000, low: 108_000 },
      { time: t("10:06"), high: 110_200, low: 109_500 },
    ];
    expect(firstHit(a, bars, a.createdAt)).toEqual({ at: t("10:06"), price: 110_200 });
    expect(firstHit(a, bars.slice(0, 2), a.createdAt)).toBeNull();
    const b = mk(95_000);
    expect(firstHit(b, [{ time: t("10:30"), high: 96_000, low: 94_900 }], b.createdAt)).toEqual({ at: t("10:30"), price: 94_900 });
  });

  it("남은 거리 %", () => {
    expect(distancePct({ price: 110_000 }, 100_000)).toBeCloseTo(10, 6);
    expect(distancePct({ price: 95_000 }, 100_000)).toBeCloseTo(-5, 6);
  });

  it("카톡 글: 장중 시각·가격, 저녁 보완은 '오늘 장중', 넘치면 '외 N개'", () => {
    const live = { ...mk(110_000), hitAt: t("10:07"), hitPrice: 110_200, via: "live" as const };
    const eve = { ...mk(95_000), name: "SK하이닉스", hitAt: t("15:30"), hitPrice: 94_000, via: "evening" as const };
    expect(buildAlertMessage([live, eve])).toBe("[가격 알림]\n🔺 삼성전자 110,000원 이상 도달 (10:07 무렵 110,200원)\n🔻 SK하이닉스 95,000원 이하 도달 (오늘 장중)");
    const many = Array.from({ length: 10 }, () => live);
    const msg = buildAlertMessage(many);
    expect(msg.length).toBeLessThanOrEqual(200);
    expect(msg).toMatch(/외 \d+개$/);
  });
});

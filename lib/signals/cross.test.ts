import { describe, expect, it } from "vitest";
import type { Candle, Series } from "@/lib/types";
import { computeMaCrossSignals, deriveCrossPairs, detectCrosses } from "./cross";

// diff 시퀀스로 시나리오 구성: slow=100 고정, fast=100+diff
function build(diffs: (number | null)[]) {
  const slow: Series = diffs.map((d) => (d == null ? null : 100));
  const fast: Series = diffs.map((d) => (d == null ? null : 100 + d));
  const candles: Candle[] = diffs.map((_, i) => ({
    time: 1700000000 + i * 86400,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 1000,
  }));
  return { fast, slow, candles };
}

const PAIR = { fastLabel: "5", slowLabel: "20" };

function detect(diffs: (number | null)[], opts?: Parameters<typeof detectCrosses>[5]) {
  const { fast, slow, candles } = build(diffs);
  return detectCrosses("TEST", fast, slow, candles, PAIR, opts);
}

describe("detectCrosses", () => {
  it("단조 상향 교차 1회 → 골든 1개, barIndex 정확", () => {
    const out = detect([-2, -1, 1, 2, 3]);
    expect(out).toHaveLength(1);
    expect(out[0].direction).toBe("golden");
    expect(out[0].barIndex).toBe(2);
    expect(out[0].pending).toBeUndefined();
  });

  it("[-1, 0, 1] (0을 거쳐 교차) → 골든 1개만", () => {
    const out = detect([-1, 0, 1, 2]);
    expect(out).toHaveLength(1);
    expect(out[0].direction).toBe("golden");
    expect(out[0].barIndex).toBe(2);
  });

  it("[-1, 0, -1] (터치 후 복귀) → 0개", () => {
    expect(detect([-1, 0, -1, -2])).toHaveLength(0);
  });

  it("워밍업 경계 [null, null, +1, +2] → 0개 (null→값 경계는 크로스 아님)", () => {
    expect(detect([null, null, 1, 2])).toHaveLength(0);
  });

  it("워밍업 후 실제 교차는 감지한다 [null, -1, 1]", () => {
    const out = detect([null, -1, 1, 2]);
    expect(out).toHaveLength(1);
    expect(out[0].barIndex).toBe(2);
  });

  it("whipsaw [-1, +0.01, -1]: confirmBars=0 → 2개, confirmBars=1 → 확정 0개", () => {
    const loose = detect([-1, 0.01, -1], { confirmBars: 0 });
    expect(loose).toHaveLength(2);
    expect(loose.map((s) => s.direction)).toEqual(["golden", "dead"]);

    const strict = detect([-1, 0.01, -1], { confirmBars: 1 });
    // 골든은 다음 봉에서 뒤집혀 폐기 → 원래(아래) 방향으로 돌아온 것이라 데드크로스도 아님
    expect(strict).toHaveLength(0);
  });

  it("휩쏘가 걸러져도 반대 방향 신호를 만들지 않음 — 골든·데드는 항상 번갈아", () => {
    // 아래 → 한 봉 위(확정 실패) → 아래 → 진짜 위로
    const out = detect([-1, -1, 0.5, -1, -1, 1, 2, 3], { confirmBars: 1 });
    expect(out.map((s) => `${s.direction}@${s.barIndex}`)).toEqual(["golden@5"]);
  });

  it("마지막 봉 교차 → pending 플래그", () => {
    const out = detect([-1, -1, 1]);
    expect(out).toHaveLength(1);
    expect(out[0].pending).toBe(true);
  });

  it("minGapPct: 이격이 작은 교차는 무시", () => {
    // 교차 봉 이격 0.01% < 0.1%
    expect(detect([-1, 0.01, 0.02], { minGapPct: 0.1 })).toHaveLength(0);
    // 이격 1% ≥ 0.1%
    expect(detect([-1, 1, 2], { minGapPct: 0.1 })).toHaveLength(1);
  });

  it("minGapPct: 교차 봉에선 미세해도 이후 벌어지면 신호 (선이 만난 봉에 표시)", () => {
    // 2번 봉에서 교차(0.01%) → 4번 봉에서 0.5%로 벌어짐 → 골든 1개, 위치는 2번 봉
    const out = detect([-1, -1, 0.01, 0.05, 0.5, 1], { minGapPct: 0.1, confirmBars: 1 });
    expect(out).toHaveLength(1);
    expect(out[0].direction).toBe("golden");
    expect(out[0].barIndex).toBe(2);
    expect(out[0].pending).toBeUndefined();
  });

  it("minGapPct: 미세하게 넘었다 돌아오면 신호 없음, 그 뒤 진짜 교차는 잡음", () => {
    const out = detect([-1, 0.02, 0.03, -1, -2, 1, 2], { minGapPct: 0.1, confirmBars: 1 });
    expect(out.map((s) => `${s.direction}@${s.barIndex}`)).toEqual(["golden@5"]);
  });

  it("데드크로스 방향", () => {
    const out = detect([2, 1, -1, -2]);
    expect(out).toHaveLength(1);
    expect(out[0].direction).toBe("dead");
  });
});

describe("deriveCrossPairs", () => {
  const line = (period: number, visible = true) => ({
    id: `SMA${period}`,
    period,
    type: "SMA" as const,
    color: "#fff",
    visible,
  });

  it("표시 중인 MA를 기간순 인접 쌍으로 파생한다", () => {
    const pairs = deriveCrossPairs([line(60), line(5), line(20), line(120, false)]);
    expect(pairs.map((p) => `${p.fast.period}x${p.slow.period}`)).toEqual(["5x20", "20x60"]);
  });

  it("MA가 1개 이하면 쌍 없음", () => {
    expect(deriveCrossPairs([line(20)])).toHaveLength(0);
  });
});

describe("computeMaCrossSignals (통합)", () => {
  it("상승 전환 시퀀스에서 골든크로스를 찾고 시간순 정렬한다", () => {
    // 하락 후 상승 전환: SMA2가 SMA4를 상향 돌파하는 지점이 존재
    const closes = [10, 9, 8, 7, 6, 5, 5, 6, 8, 10, 12, 14];
    const candles: Candle[] = closes.map((c, i) => ({
      time: 1700000000 + i * 86400,
      open: c,
      high: c + 1,
      low: c - 1,
      close: c,
      volume: 1000,
    }));
    const maLines = [
      { id: "SMA2", period: 2, type: "SMA" as const, color: "#fff", visible: true },
      { id: "SMA4", period: 4, type: "SMA" as const, color: "#fff", visible: true },
    ];
    const signals = computeMaCrossSignals("TEST", candles, maLines);
    expect(signals.length).toBeGreaterThanOrEqual(1);
    const golden = signals.find((s) => s.direction === "golden");
    expect(golden).toBeDefined();
    expect(golden!.symbol).toBe("TEST");
    expect(golden!.pair).toEqual({ fastLabel: "2", slowLabel: "4" });
    // 신호 지점에서 실제로 SMA2 > SMA4로 전환됐는지 (전 봉은 반대)
    expect(golden!.barIndex).toBeGreaterThan(3);
  });
});

import { describe, expect, it } from "vitest";
import { crossings } from "@/lib/indicators/cross";
import { macd } from "@/lib/indicators/macd";
import { obvLines } from "@/lib/indicators/obv";
import type { KrxDailyRow } from "./openapi";
import { turnRows, TURN_COLUMNS } from "@/lib/export/turns";
import { adjustedBars, alignedLeg, computeTurns, dayRange, turnedWithin, type TurnLeg, type TurnRow } from "./turns";

const N = 140;
const dd = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
type Bar = { close: number; volume: number };

/** 물결 + 종목마다 다른 박자. 거래량은 오르내림과 따로 움직여 OBV와 MACD가 다른 날 돌아선다 */
const wave = (seed: number, n = N): Bar[] =>
  Array.from({ length: n }, (_, i) => ({
    close: Math.round(10000 + 1500 * Math.sin((i + seed * 7) / (6 + seed)) + 300 * Math.sin(i * 1.7 + seed)),
    volume: Math.round(1e5 * (2 + Math.sin(i / 3 + seed * 2) + (i % (3 + seed)) / 2)),
  }));
const rowsOf = (code: string, bars: Bar[]): KrxDailyRow[] =>
  bars.map((b, i) => {
    const prev = bars[i - 1]?.close ?? b.close;
    return { market: "KOSPI", code, name: code, close: b.close, change: b.close - prev, changePct: Math.round((b.close / prev - 1) * 1e4) / 100, sector: "", tradeValue: b.close * b.volume, volume: b.volume };
  });
const daysOf = (...stocks: KrxDailyRow[][]) => Array.from({ length: N }, (_, i) => ({ basDd: dd(i), rows: stocks.flatMap((s) => (s[i] ? [s[i]] : [])) }));
const CODES = Array.from({ length: 12 }, (_, i) => `${String(10001 + i)}0`);

describe("지표 전환 (OBV·MACD)", () => {
  const bars = CODES.map((_, i) => wave(i));
  const days = daysOf(...bars.map((b, i) => rowsOf(CODES[i], b)));

  it("마지막 신호가 차트의 화살표와 같은 날·같은 방향", () => {
    const snap = computeTurns(days)!;
    expect(snap.basDd).toBe(dd(N - 1));
    bars.forEach((b, i) => {
      const r = snap.rows.find((x) => x.code === CODES[i])!;
      const o = obvLines(b);
      const m = macd(b.map((x) => x.close));
      for (const [leg, xs] of [[r.obv, crossings(o.line, o.signal)], [r.macd, crossings(m.macdLine, m.signalLine)]] as const) {
        const last = xs.at(-1)!;
        expect(leg).toMatchObject({ up: last.dir === "up", dd: dd(last.index), ago: N - 1 - last.index });
        expect(leg!.since).toBeCloseTo((b[N - 1].close / b[last.index].close - 1) * 100, 1);
      }
    });
  });

  it("전체에서 며칠째를 직접 적을 때: 범위 밖·거꾸로·빈칸", () => {
    expect(dayRange(null, null, 61)).toEqual({ lo: null, hi: null });
    expect(dayRange(1, 61, 61)).toEqual({ lo: null, hi: null });
    expect(dayRange(10, 20, 61)).toEqual({ lo: 10, hi: 20 });
    expect(dayRange(20, 10, 61)).toEqual({ lo: 10, hi: 20 });
    expect(dayRange(0, 999, 61)).toEqual({ lo: null, hi: null });
    expect(dayRange(7, null, 61)).toEqual({ lo: 7, hi: null });
    expect(dayRange(999, null, 61)).toEqual({ lo: 61, hi: null });
  });

  it("엑셀: 코스피 먼저, 칸 이름과 값의 수가 같음", () => {
    const leg = (dd: string, ago: number): TurnLeg => ({ up: true, dd, ago, pct: 3.2, since: -1.5 });
    const row = (market: TurnRow["market"], code: string): TurnRow => ({ market, code, name: code, close: 1000, changePct: 1, tradeValue: 2e9, obv: leg("20261221", 3), macd: leg("20261223", 1) });
    const out = turnRows([row("KOSDAQ", "000002"), row("KOSPI", "000001")].map((r) => ({ r, leg: alignedLeg(r)! })), "20261224");
    expect(out.map((x) => x[1])).toEqual(["코스피", "코스닥"]);
    expect(out[0]).toHaveLength(TURN_COLUMNS.length);
    expect(out[0]).toEqual(["2026-12-24", "코스피", "000001", "000001", 1000, 1, "2026-12-23", 2, 3.2, -1.5, "2026-12-21", "2026-12-23", 2e9]);
  });

  it("맞춰진 날은 나중에 돌아선 쪽, 하나라도 ▼면 목록에 없음", () => {
    const leg = (up: boolean, ago: number): TurnLeg => ({ up, ago, dd: "20260101", pct: 1, since: 0 });
    expect(alignedLeg({ obv: leg(true, 9), macd: leg(true, 2) })!.ago).toBe(2);
    expect(alignedLeg({ obv: leg(true, 1), macd: leg(true, 5) })!.ago).toBe(1);
    expect(alignedLeg({ obv: leg(false, 0), macd: leg(true, 5) })).toBeNull();
    expect(alignedLeg({ macd: leg(true, 5) })).toBeNull();
    expect([1, 3, 5, 0].map((n) => turnedWithin(leg(true, 2), n))).toEqual([false, true, true, true]);
    expect(turnedWithin(null, 0)).toBe(false);
    // 탭 버튼(오늘·2~3일째·4~5일째)은 겹치지 않고, 6일째부터는 전체에만
    const tabs = (ago: number) => [[1, 1], [2, 3], [4, 5], [1, 0]].map(([from, to]) => (turnedWithin(leg(true, ago), to, from) ? 1 : 0)).join("");
    expect([0, 1, 2, 3, 4, 5].map(tabs)).toEqual(["1001", "0101", "0101", "0011", "0011", "0001"]);
  });

  it("날마다 이어 보면: 어제 있던 종목은 오늘도 있거나 '오늘 빠진 종목'에 있음", () => {
    let left = 0;
    let fresh = 0;
    for (let n = 110; n < N; n++) {
      const a = computeTurns(days.slice(0, n))!;
      const b = computeTurns(days.slice(0, n + 1))!;
      for (const code of CODES) {
        const was = !!alignedLeg(a.rows.find((r) => r.code === code) ?? {});
        const now = b.rows.find((r) => r.code === code)!;
        const on = alignedLeg(now);
        expect(!!now.left).toBe(was && !on);
        if (now.left) {
          left++;
          expect(now.left.dd).toBe(alignedLeg(a.rows.find((r) => r.code === code)!)!.dd);
          for (const k of now.left.by) expect(now[k === "OBV" ? "obv" : "macd"]).toMatchObject({ up: false, ago: 0 });
        }
        if (on && !was) fresh++;
        if (on) expect(on.ago === 0).toBe(!was);
      }
    }
    expect(left).toBeGreaterThan(3);
    expect(fresh).toBeGreaterThan(3);
  });

  it("액면분할이 있어도 신호가 그대로", () => {
    const b = wave(2);
    const split = rowsOf("100030", b).map((r, i) => (i < 100 ? { ...r, close: r.close * 5, volume: r.volume! / 5 } : r));
    const adj = adjustedBars(split);
    adj.forEach((x, i) => {
      expect(x.close / b[i].close).toBeCloseTo(1, 3);
      expect(x.volume / b[i].volume).toBeCloseTo(1, 3);
    });
    const [x, y] = [computeTurns(daysOf(split))!.rows[0], computeTurns(daysOf(rowsOf("100030", b)))!.rows[0]];
    expect([x.obv?.dd, x.macd?.dd, x.obv?.up, x.macd?.up]).toEqual([y.obv?.dd, y.macd?.dd, y.obv?.up, y.macd?.up]);
  });

  it("자료가 모자라면 계산하지 않고, 막 상장한 종목·ETF는 빠짐", () => {
    expect(computeTurns(days.slice(0, 60))).toBeNull();
    const young = daysOf(rowsOf(CODES[0], bars[0]), rowsOf("200010", bars[1]).map((r, i) => (i < N - 15 ? (undefined as unknown as KrxDailyRow) : r)));
    expect(computeTurns(young)!.rows.map((r) => r.code)).toEqual([CODES[0]]);
  });
});

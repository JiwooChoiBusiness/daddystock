import type { Candle, MaConfig, Series, Signal } from "@/lib/types";
import { ema, sma } from "@/lib/indicators";

// 크로스오버 감지 — UI/서버 공용 순수 함수 (2단계 크론 푸시에서 재사용)

export interface DetectOptions {
  /** 교차 후 n봉 동안 부호가 유지돼야 확정. 확정 전이면 pending (기본 0 = 즉시 확정) */
  confirmBars?: number;
  /** 교차 봉의 |fast-slow|/|slow| 최소 % — 미세 교차 노이즈 필터 (기본 0) */
  minGapPct?: number;
}

export function detectCrosses(
  symbol: string,
  fast: Series,
  slow: Series,
  candles: Candle[],
  pair: { fastLabel: string; slowLabel: string },
  opts: DetectOptions = {}
): Signal[] {
  const { confirmBars = 0, minGapPct = 0 } = opts;
  const n = candles.length;
  const signals: Signal[] = [];

  const diff: Series = new Array(n);
  for (let i = 0; i < n; i++) {
    diff[i] = fast[i] != null && slow[i] != null ? fast[i]! - slow[i]! : null;
  }

  // prevSign: 마지막 0이 아닌 diff의 부호. "null → 값" 경계는 절대 크로스가 아니다
  // (긴 MA가 처음 생기는 봉에서 짧은 MA가 이미 위에 있다고 골든크로스로 찍는 오탐 차단).
  let prevSign = 0;
  let seenValid = false;

  for (let i = 0; i < n; i++) {
    const d = diff[i];
    if (d == null) {
      prevSign = 0;
      seenValid = false;
      continue;
    }
    if (!seenValid) {
      if (d !== 0) prevSign = Math.sign(d);
      seenValid = true;
      continue;
    }
    if (d === 0) continue; // 정확히 겹친 봉 — 부호 미갱신 (터치 후 복귀 이중 카운트 방지)

    const sign = Math.sign(d);
    if (prevSign !== 0 && sign !== prevSign) {
      const gapPct = slow[i] !== 0 ? (Math.abs(d) / Math.abs(slow[i]!)) * 100 : 0;
      if (gapPct >= minGapPct) {
        // 확정 검사: 교차 후 confirmBars봉 동안 부호 유지
        let flipped = false;
        let pending = i === n - 1; // 마지막(진행 중일 수 있는) 봉의 교차는 미확정
        for (let j = 1; j <= confirmBars; j++) {
          if (i + j >= n || diff[i + j] == null) {
            pending = true;
            break;
          }
          const dj = diff[i + j]!;
          if (dj !== 0 && Math.sign(dj) !== sign) {
            flipped = true;
            break;
          }
        }
        if (!flipped) {
          signals.push({
            symbol,
            type: "ma-cross",
            direction: sign > 0 ? "golden" : "dead",
            pair,
            barIndex: i,
            time: candles[i].time,
            price: candles[i].close,
            ...(pending ? { pending: true } : {}),
          });
        }
      }
    }
    prevSign = sign;
  }
  return signals;
}

/** 사용자 MA 설정 → 감지 대상 인접 쌍 (기간 오름차순, 표시 중인 선만) */
export function deriveCrossPairs(maLines: MaConfig[]): { fast: MaConfig; slow: MaConfig }[] {
  const visible = maLines.filter((l) => l.visible).sort((a, b) => a.period - b.period);
  const pairs: { fast: MaConfig; slow: MaConfig }[] = [];
  for (let i = 0; i + 1 < visible.length; i++) {
    if (visible[i].period === visible[i + 1].period) continue;
    pairs.push({ fast: visible[i], slow: visible[i + 1] });
  }
  return pairs;
}

export function maLabel(c: MaConfig): string {
  return c.type === "EMA" ? `EMA${c.period}` : String(c.period);
}

/** 캔들 + MA 설정 → 전체 크로스 신호 (시간순) */
export function computeMaCrossSignals(
  symbol: string,
  candles: Candle[],
  maLines: MaConfig[],
  opts?: DetectOptions
): Signal[] {
  const closes = candles.map((c) => c.close);
  const seriesOf = new Map<string, Series>();
  for (const l of maLines) {
    if (l.visible && !seriesOf.has(l.id)) {
      seriesOf.set(l.id, l.type === "EMA" ? ema(closes, l.period) : sma(closes, l.period));
    }
  }
  const all: Signal[] = [];
  for (const { fast, slow } of deriveCrossPairs(maLines)) {
    all.push(
      ...detectCrosses(symbol, seriesOf.get(fast.id)!, seriesOf.get(slow.id)!, candles, {
        fastLabel: maLabel(fast),
        slowLabel: maLabel(slow),
      }, opts)
    );
  }
  all.sort((a, b) => a.barIndex - b.barIndex);
  return all;
}

/** 사용자 신호 필터 → 감지 옵션. 분봉은 노이즈가 커서 확정 기준 +1봉 */
export function detectOptionsFrom(
  filter: { confirmBars: number; minGapPct: number },
  intraday: boolean
): DetectOptions {
  return {
    confirmBars: intraday ? filter.confirmBars + 1 : filter.confirmBars,
    minGapPct: filter.minGapPct,
  };
}

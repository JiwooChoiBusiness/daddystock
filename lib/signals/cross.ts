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

  // state: 신호로 '확정된' 위아래 관계 (+1 짧은 선이 위, −1 아래). "null → 값" 경계는 절대 크로스가 아니다
  // (긴 MA가 처음 생기는 봉에서 짧은 MA가 이미 위에 있다고 골든크로스로 찍는 오탐 차단).
  // 필터에 걸린 교차는 state를 바꾸지 않는다 — 그래야
  //  · 교차 봉에선 간격이 작다가 며칠 뒤 벌어지는 진짜 교차를 놓치지 않고 (벌어지는 봉에서 확정),
  //  · 잠깐 넘었다 돌아온 휩쏘가 '반대 방향 크로스'로 찍히지 않아 골든·데드가 항상 번갈아 나온다.
  let state = 0;
  let seenValid = false;
  let runStart = -1; // state와 반대 방향이 시작된 봉 (신호는 실제로 선이 만난 이 봉에 찍음)

  for (let i = 0; i < n; i++) {
    const d = diff[i];
    if (d == null) {
      state = 0;
      seenValid = false;
      runStart = -1;
      continue;
    }
    if (!seenValid) {
      if (d !== 0) state = Math.sign(d);
      seenValid = true;
      continue;
    }
    if (d === 0) continue; // 정확히 겹친 봉 — 방향 판단 보류 (터치 후 복귀 이중 카운트 방지)

    const sign = Math.sign(d);
    if (state === 0) {
      state = sign; // 처음부터 겹쳐 있던 경우: 첫 방향을 기준으로
      continue;
    }
    if (sign === state) {
      runStart = -1; // 원래 방향으로 돌아옴 — 크로스 아님
      continue;
    }
    if (runStart < 0) runStart = i;

    const gapPct = slow[i] !== 0 ? (Math.abs(d) / Math.abs(slow[i]!)) * 100 : 0;
    if (gapPct < minGapPct) continue; // 아직 미세한 차이 — 벌어지는지 기다림

    // 확정 검사: 이 봉 이후 confirmBars봉 동안 방향 유지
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
    if (flipped) continue; // 곧 되돌아감 — 되돌아가는 봉에서 runStart가 풀림

    const at = runStart;
    signals.push({
      symbol,
      type: "ma-cross",
      direction: sign > 0 ? "golden" : "dead",
      pair,
      barIndex: at,
      time: candles[at].time,
      price: candles[at].close,
      ...(pending ? { pending: true } : {}),
    });
    state = sign;
    runStart = -1;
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

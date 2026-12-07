// 종목별 지표를 하루 한 번 미리 계산 (ML 크론에서 호출) — 데이터 비서가 260일치를 매번 읽지 않게.
// 가격은 매일 등락률을 이어 곱한 '수정주가'로 계산 (액면분할·무상증자에도 이평선·52주 고가가 튀지 않게).
// 52주 최고·최저·신고가는 장중 고가·저가 기준 (증권 앱과 같은 숫자).
import { isIndividualStock } from "./movers";
import type { DerivedRow, DerivedSnapshot, KrxSnapshot } from "./snapshot";

const r2 = (v: number) => Math.round(v * 100) / 100;
const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** Wilder RSI (기간 14). 종가가 15개 미만이면 undefined */
export function rsi(closes: number[], period = 14): number | undefined {
  if (closes.length < period + 1) return undefined;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

/** days: 오래된 날 → 최근 날 (최대 260). 마지막 날 기준으로 계산 */
export function computeDerived(days: KrxSnapshot[]): DerivedSnapshot | null {
  if (!days.length) return null;
  const maps = days.map((d) => new Map(d.rows.map((r) => [`${r.market}:${r.code}`, r])));
  const lastIdx = days.length - 1;
  const rows: DerivedRow[] = [];
  for (const r of days[lastIdx].rows) {
    if (!isIndividualStock(r) || !r.close) continue;
    const key = `${r.market}:${r.code}`;
    // 최근부터 거꾸로, 빠진 날(상장 전·데이터 없음)이 나오면 멈춤
    const series = [];
    for (let i = lastIdx; i >= 0; i--) {
      const x = maps[i].get(key);
      if (!x) break;
      series.push(x);
    }
    series.reverse();
    const n = series.length;
    // 수정주가: 마지막 종가에서 등락률로 거꾸로
    const adj = new Array<number>(n);
    adj[n - 1] = r.close;
    for (let i = n - 1; i > 0; i--) adj[i - 1] = adj[i] / (1 + (series[i].changePct || 0) / 100);
    const ma = (k: number) => (n >= k ? r2(avg(adj.slice(-k))) : undefined);
    const ret = (k: number) => (n > k ? r2((adj[n - 1] / adj[n - 1 - k] - 1) * 100) : undefined);
    // 52주 최고·최저: 증권 앱처럼 장중 고가·저가 기준 (수정주가 비율 적용, 고가·저가가 없는 옛 데이터는 종가)
    const adjHigh = series.map((x, i) => (x.high && x.high > 0 ? x.high : x.close) * (adj[i] / x.close));
    const adjLow = series.map((x, i) => (x.low && x.low > 0 ? x.low : x.close) * (adj[i] / x.close));
    const hi = Math.max(...adjHigh.slice(-250));
    const lo = Math.min(...adjLow.slice(-250));
    const tvs = series.map((x) => x.tradeValue ?? 0);
    const prev20 = tvs.slice(-21, -1).filter((v) => v > 0);
    const avgTv20 = prev20.length ? avg(prev20) : undefined;
    const chg20 = series.slice(-20).map((x) => x.changePct || 0);
    const m = avg(chg20);
    const vol20 = chg20.length >= 10 ? Math.sqrt(avg(chg20.map((c) => (c - m) ** 2))) : undefined;
    const rs = rsi(adj.slice(-120));
    rows.push({
      market: r.market,
      code: r.code,
      ma20: ma(20),
      ma60: ma(60),
      ma120: ma(120),
      rsi14: rs === undefined ? undefined : r2(rs),
      hi52: r2(hi),
      lo52: r2(lo),
      // 52주 신고가·신저가는 최소 120거래일 이력이 있을 때만 (막 상장한 종목이 매일 '신고가'가 되지 않게)
      newHigh52: n >= 120 && adjHigh[n - 1] >= hi, // 오늘 장중 고가가 52주 최고
      newLow52: n >= 120 && adjLow[n - 1] <= lo,
      ret5: ret(5),
      ret20: ret(20),
      ret60: ret(60),
      ret120: ret(120),
      ret250: ret(250),
      avgTv20: avgTv20 === undefined ? undefined : Math.round(avgTv20),
      tvRatio: avgTv20 && r.tradeValue ? r2(r.tradeValue / avgTv20) : undefined,
      vol20: vol20 === undefined ? undefined : r2(vol20),
      days: n,
    });
  }
  return { basDd: days[lastIdx].basDd, savedAt: Date.now(), rows };
}

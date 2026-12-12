"use client";
// 모의 계좌 미니 봉 차트 — 보유 종목: 산 날·평균 단가 / 판 종목: 판 날·판 값. 그날 사흘 전(봉 8개 이상)부터 최근까지 (최대 20거래일), 그날 봉 아래 ▲, 기준 값 점선.
// 이미 모아 둔 KRX 일봉(/api/candles, AI 안 씀). 상승 빨강·하락 파랑
import { useEffect, useState } from "react";

type Bar = [number, number, number, number, string]; // 시가·고가·저가·종가·날짜
const cache = new Map<string, Bar[] | null>();
const N = 20;
const MIN_SLOTS = 8; // 봉이 적어도 너무 굵지 않게

/** 보유 종목들의 봉을 한 번에 받아 둠 */
export function useHoldingCandles(codes: string[]): Map<string, Bar[] | null> {
  const [, setTick] = useState(0);
  const key = codes.join(",");
  useEffect(() => {
    const missing = key.split(",").filter((c) => c && !cache.has(c));
    if (!missing.length) return;
    let alive = true;
    fetch(`/api/candles?n=${N}&dates=1&codes=${missing.join(",")}`)
      .then((r) => (r.ok ? r.json() : { candles: {} }))
      .then((b: { candles?: Record<string, Bar[]> }) => {
        for (const c of missing) cache.set(c, b.candles?.[c]?.length ? b.candles[c] : null);
        if (alive) setTick((t) => t + 1);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key]);
  return cache;
}

export default function HoldingChart({ bars, at, line, label, width = 84, height = 36 }: { bars: Bar[] | null | undefined; at: string; line: number; label: string; width?: number; height?: number }) {
  if (bars === undefined) return <span className="block shrink-0 animate-pulse rounded bg-base" style={{ width, height }} aria-hidden />;
  if (!bars || !bars.length) return <span className="block shrink-0" style={{ width, height }} aria-hidden />;
  const buyAt = bars.findIndex((b) => b[4] === at);
  // 산 날 사흘 전부터 — 최근에 샀으면 봉이 8개는 되게 앞을 더 보여 줌. 산 날이 20일보다 오래면 최근 20일만 (점선만)
  const start = buyAt >= 0 ? Math.max(0, Math.min(buyAt - 3, bars.length - MIN_SLOTS)) : 0;
  const shown = bars.slice(start);
  const buyIdx = buyAt >= 0 ? buyAt - start : -1;
  const hi = Math.max(line, ...shown.map((d) => d[1]));
  const lo = Math.min(line, ...shown.map((d) => d[2]));
  const span = hi - lo || 1;
  const markH = 5; // 아래 ▲ 자리
  const y = (v: number) => 2 + ((hi - v) / span) * (height - 4 - markH);
  const slots = Math.max(MIN_SLOTS, shown.length);
  const step = width / slots;
  const bw = step * 0.56;
  const off = (slots - shown.length) * step; // 오른쪽 정렬
  const xOf = (i: number) => off + i * step + step / 2;
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0 text-primary" aria-label={label}>
      <line x1={0} x2={width} y1={y(line)} y2={y(line)} stroke="currentColor" strokeWidth={0.8} strokeDasharray="2 2" opacity={0.45} />
      {shown.map(([o, h, l, c], i) => {
        const up = c >= o;
        const x = xOf(i);
        const top = y(Math.max(o, c));
        const bot = y(Math.min(o, c));
        return (
          <g key={i} className={up ? "fill-up stroke-up" : "fill-down stroke-down"} opacity={buyIdx >= 0 && i < buyIdx ? 0.5 : 1}>
            <line x1={x} x2={x} y1={y(h)} y2={y(l)} strokeWidth={1} />
            <rect x={x - bw / 2} y={top} width={bw} height={Math.max(1.2, bot - top)} strokeWidth={0} rx={0.5} />
          </g>
        );
      })}
      {buyIdx >= 0 && <path d={`M${xOf(buyIdx)} ${height - markH} l3 ${markH - 0.5} h-6 Z`} className="fill-accent" />}
    </svg>
  );
}

"use client";
// 데이터 비서 답 목록의 미니 봉 차트 (최근 8거래일) — 상승 빨강·하락 파랑, 오늘 봉은 테두리. 종목마다 자기 범위에 맞춰 그림
import { useEffect, useState } from "react";

type OHLC = [number, number, number, number];
const cache = new Map<string, OHLC[] | null>(); // null = 데이터 없음 (다시 묻지 않음)
const N = 8;

/** 보이는 종목들의 봉을 한 번에 받아 둠 (받아 둔 것은 다시 안 받음) */
export function useMiniCandles(codes: string[]): Map<string, OHLC[] | null> {
  const [, setTick] = useState(0);
  const key = codes.join(",");
  useEffect(() => {
    const missing = key.split(",").filter((c) => c && !cache.has(c));
    if (!missing.length) return;
    let alive = true;
    fetch(`/api/candles?n=${N}&codes=${missing.join(",")}`)
      .then((r) => (r.ok ? r.json() : { candles: {} }))
      .then((b: { candles?: Record<string, OHLC[]> }) => {
        for (const c of missing) cache.set(c, b.candles?.[c]?.length ? b.candles[c].slice(-N) : null);
        if (alive) setTick((t) => t + 1);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [key]);
  return cache;
}

/** count: 칸 수 (기본 8 — 차트 모양 찾기는 맞춘 봉 수만큼) */
export default function MiniCandles({ data, width = 84, height = 34, count = N }: { data: OHLC[] | null | undefined; width?: number; height?: number; count?: number }) {
  if (data === undefined) return <span className="block animate-pulse rounded bg-surface" style={{ width, height }} aria-hidden />;
  if (!data || !data.length) return <span className="block" style={{ width, height }} aria-hidden />;
  const hi = Math.max(...data.map((d) => d[1]));
  const lo = Math.min(...data.map((d) => d[2]));
  const span = hi - lo || 1;
  const y = (v: number) => 2 + ((hi - v) / span) * (height - 4);
  const slots = Math.max(count, data.length);
  const step = width / slots;
  const bw = step * 0.56;
  const off = (slots - data.length) * step; // 상장이 짧으면 오른쪽 정렬
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="shrink-0 text-primary" aria-hidden>
      {data.map(([o, h, l, c], i) => {
        const up = c >= o;
        const x = off + i * step + step / 2;
        const top = y(Math.max(o, c));
        const bot = y(Math.min(o, c));
        const today = i === data.length - 1;
        return (
          <g key={i} className={up ? "fill-up stroke-up" : "fill-down stroke-down"}>
            <line x1={x} x2={x} y1={y(h)} y2={y(l)} strokeWidth={1} />
            <rect x={x - bw / 2} y={top} width={bw} height={Math.max(1.2, bot - top)} strokeWidth={0} rx={0.5} />
            {today && <rect x={x - bw / 2 - 2} y={y(h) - 1.5} width={bw + 4} height={y(l) - y(h) + 3} fill="none" stroke="currentColor" strokeWidth={1} rx={2} opacity={0.5} />}
          </g>
        );
      })}
    </svg>
  );
}

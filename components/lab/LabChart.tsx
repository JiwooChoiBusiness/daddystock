"use client";
// 실험 차트: 일봉 + 전략에 쓰인 이평선 + 산 날▲·판 날▼ + 들고 있던 기간 칠하기
import { useEffect, useRef } from "react";
import { CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, TrackingModeExitMode, createChart, createSeriesMarkers, type SeriesMarker, type Time } from "lightweight-charts";

export interface LabChartData {
  dates: string[]; // YYYY-MM-DD
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  lines: { key: string; label: string; values: (number | null)[] }[];
}
export interface LabTradeMark {
  entryDd: string; // YYYYMMDD
  exitDd: string | null;
  retPct: number;
  reason: string;
}

const cssVar = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const dash = (dd: string) => `${dd.slice(0, 4)}-${dd.slice(4, 6)}-${dd.slice(6, 8)}`;
/** #rrggbb → rgba(…, a) */
function alpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color);
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}
export const lineColor = (i: number) => (typeof window === "undefined" ? "#f5a623" : cssVar(`--ma-${(i % 6) + 1}`) || "#f5a623");

export default function LabChart({ data, trades, height = 300 }: { data: LabChartData; trades: LabTradeMark[]; height?: number }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !data.dates.length) return;
    const up = cssVar("--up");
    const down = cssVar("--down");
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: cssVar("--text-tertiary"), fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11 },
      grid: { vertLines: { color: cssVar("--chart-grid") }, horzLines: { color: cssVar("--chart-grid") } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, rightOffset: 3 },
      crosshair: { mode: CrosshairMode.Normal },
      handleScroll: { vertTouchDrag: false },
      trackingMode: { exitMode: TrackingModeExitMode.OnNextTap },
      localization: { locale: "ko-KR", dateFormat: "yy.MM.dd" },
    });

    // 들고 있던 기간 (뒤에 깔리는 막대)
    const held = new Set<string>();
    const idx = new Map(data.dates.map((d, i) => [d, i]));
    for (const t of trades) {
      const a = idx.get(dash(t.entryDd));
      const b = t.exitDd ? idx.get(dash(t.exitDd)) : data.dates.length - 1;
      if (a == null || b == null) continue;
      for (let i = a; i <= b; i++) held.add(data.dates[i]);
    }
    const shade = chart.addSeries(HistogramSeries, { priceScaleId: "hold", color: alpha(cssVar("--accent"), 0.1), priceLineVisible: false, lastValueVisible: false, base: 0 });
    chart.priceScale("hold").applyOptions({ scaleMargins: { top: 0, bottom: 0 }, visible: false });
    shade.setData(data.dates.map((d) => (held.has(d) ? { time: d as Time, value: 1 } : { time: d as Time })));

    const candles = chart.addSeries(CandlestickSeries, { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false, priceLineVisible: false, priceFormat: { type: "price", precision: 0, minMove: 1 } });
    candles.setData(data.dates.map((d, i) => ({ time: d as Time, open: data.o[i], high: data.h[i], low: data.l[i], close: data.c[i] })));

    data.lines.forEach((ln, i) => {
      const s = chart.addSeries(LineSeries, { color: lineColor(i), lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
      s.setData(ln.values.map((v, j) => (v == null ? { time: data.dates[j] as Time } : { time: data.dates[j] as Time, value: v })));
    });

    const marks: SeriesMarker<Time>[] = [];
    for (const t of trades) {
      if (idx.has(dash(t.entryDd))) marks.push({ time: dash(t.entryDd) as Time, position: "belowBar", color: up, shape: "arrowUp", text: "" });
      // 거래가 많으면 수익률 글자는 빼서 덜 복잡하게
      if (t.exitDd && idx.has(dash(t.exitDd))) marks.push({ time: dash(t.exitDd) as Time, position: "aboveBar", color: down, shape: "arrowDown", text: trades.length <= 12 ? `${t.retPct > 0 ? "+" : ""}${Math.round(t.retPct)}%` : "" });
    }
    marks.sort((a, b) => String(a.time).localeCompare(String(b.time)));
    createSeriesMarkers(candles, marks);
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [data, trades]);

  return <div ref={ref} style={{ height }} className="w-full" />;
}

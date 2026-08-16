"use client";

import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  TrackingModeExitMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle, Interval } from "@/lib/types";
import { INTERVAL_SPECS } from "@/lib/yahoo/limits";

interface StockChartProps {
  candles: Candle[];
  gmtoffset: number; // 거래소 UTC 오프셋(초) — 표시 시각 보정
  currency: string;
  interval: Interval;
  /** 전체(캔들+거래량) 높이 px */
  height: number;
}

const VOLUME_PANE_HEIGHT = 80;

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export default function StockChart({ candles, gmtoffset, currency, interval, height }: StockChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);

  // 차트 인스턴스 생성 (1회)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const up = cssVar("--up");
    const down = cssVar("--down");
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "transparent" },
        textColor: cssVar("--text-tertiary"),
        fontFamily: getComputedStyle(document.body).fontFamily,
        fontSize: 11,
        panes: { separatorColor: cssVar("--border-subtle"), enableResize: false },
      },
      grid: {
        vertLines: { color: cssVar("--chart-grid") },
        horzLines: { color: cssVar("--chart-grid") },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, rightOffset: 3 },
      crosshair: { mode: CrosshairMode.Normal },
      // 모바일: 세로 터치 드래그는 페이지 스크롤에 양보, 롱프레스로 십자선
      handleScroll: { vertTouchDrag: false },
      trackingMode: { exitMode: TrackingModeExitMode.OnNextTap },
    });

    const candleSeries = chart.addSeries(
      CandlestickSeries,
      {
        upColor: up,
        downColor: down,
        wickUpColor: up,
        wickDownColor: down,
        borderVisible: false,
      },
      0
    );
    const volumeSeries = chart.addSeries(
      HistogramSeries,
      { priceFormat: { type: "volume" }, priceScaleId: "right" },
      1
    );

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;

    return () => {
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
    };
  }, []);

  // 데이터/주기 반영
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;

    const spec = INTERVAL_SPECS[interval];
    const isKrw = currency === "KRW";
    chart.applyOptions({
      timeScale: { timeVisible: spec.timeVisible, secondsVisible: false, borderVisible: false, rightOffset: 3 },
      localization: {
        priceFormatter: isKrw
          ? (p: number) => Math.round(p).toLocaleString("ko-KR")
          : (p: number) => p.toFixed(2),
      },
    });
    candleSeries.applyOptions({
      priceFormat: isKrw
        ? { type: "price", precision: 0, minMove: 1 }
        : { type: "price", precision: 2, minMove: 0.01 },
    });

    const upBg = "rgba(240, 68, 82, 0.4)";
    const downBg = "rgba(52, 133, 250, 0.4)";
    candleSeries.setData(
      candles.map((c) => ({
        time: (c.time + gmtoffset) as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );
    volumeSeries.setData(
      candles.map((c) => ({
        time: (c.time + gmtoffset) as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? upBg : downBg,
      }))
    );

    const panes = chart.panes();
    if (panes[1]) panes[1].setHeight(VOLUME_PANE_HEIGHT);

    // 초기 표시 구간: 최근 initialBars 봉 (과거 데이터는 팬/줌으로 탐색)
    chart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, candles.length - spec.initialBars),
      to: candles.length + 3,
    });
  }, [candles, gmtoffset, currency, interval]);

  return <div ref={containerRef} className="chart-touch w-full" style={{ height }} />;
}

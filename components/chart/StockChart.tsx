"use client";

import { useEffect, useRef } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  BaselineSeries,
  LineStyle,
  TickMarkType,
  TrackingModeExitMode,
  createChart,
  createSeriesMarkers,
  createTextWatermark,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle, Interval, MaConfig, Series, Signal } from "@/lib/types";
import { crossings, type BollingerResult, type MacdResult, type ObvResult } from "@/lib/indicators";
import { INTERVAL_SPECS } from "@/lib/yahoo/limits";
import { MA_PALETTE } from "@/lib/presets";
import { signalKey, signalsToMarkers } from "./markers";
import { nextBusinessTimes } from "@/lib/ml/band";
import { dayValues, dayValueText } from "@/lib/format";

/** 저장된 팔레트 hex → 현재 테마의 실제 색 (라이트 모드 저명도 버전 반영) */
function resolveMaColor(color: string): string {
  const idx = MA_PALETTE.indexOf(color.toLowerCase());
  if (idx < 0) return color;
  const themed = cssVar(`--ma-${idx + 1}`);
  return themed || color;
}

/** 리마운트를 넘어 팬/줌 위치를 보존하기 위한 부모 소유 메모 */
export interface RangeMemory {
  datasetId: string;
  from: number;
  to: number;
}

export interface ChartIndicators {
  rsi?: Series;
  macd?: MacdResult;
  disparity?: Series;
  /** '볼린저' 버튼 (가격 칸, 위·아래 선만, 둘 다 점선·색으로 구분): short 볼린저 3일·시가·3배 · long 볼린저 20일·종가·2배 — 2026-12-20 */
  boll?: { short: BollingerResult; long: BollingerResult };
  /** OBV 14일 평균 + 9일 시그널 (MACD 위 칸, 2026-12-18) */
  obv?: ObvResult;
}

export interface StockChartApi {
  /** 해당 봉이 화면 중앙에 오도록 스크롤 (신호 카드 탭 → 차트 이동) */
  focusBar: (barIndex: number) => void;
}

/** 가격 알림 (아직 안 닿은 것) — 차트에 수평선으로 표시 */
export type PriceLevels = { price: number; dir: "above" | "below" }[];

interface StockChartProps {
  candles: Candle[];
  gmtoffset: number; // 거래소 UTC 오프셋(초) — 표시 시각 보정
  currency: string;
  interval: Interval;
  maSeries: { config: MaConfig; data: Series }[];
  indicators: ChartIndicators;
  signals?: Signal[];
  /** 신호 카드에서 선택된 신호 — 해당 마커만 강조 표시 */
  selectedSignal?: Signal | null;
  levels?: PriceLevels;
  apiRef?: React.RefObject<StockChartApi | null>;
  /** 데이터셋 정체성 (예: "005930.KS|1d") — 바뀔 때만 초기 표시 구간을 잡는다 */
  datasetId: string;
  /** 부모가 소유하는 팬/줌 위치 메모 — pane 토글/테마 변경 리마운트에도 위치 유지 */
  rangeMemoryRef?: React.RefObject<RangeMemory | null>;
  /** 캔들 pane 높이 px (거래량/지표 pane은 내부 고정값) */
  candleHeight: number;
  /** 처음 보이는 봉 개수 (설정 > 차트) */
  initialBars: number;
  /** [ML] 5거래일 뒤 전망: 상위(1)·주의(-1)와 그쪽 '보통 가격' — 마지막 봉 오른쪽 5영업일에 연한 가로 띠 */
  mlHint?: { dir: 1 | -1; price: number } | null;
  /** 상장주식수 — KRX 자료가 없는 날 시가총액을 '약'으로 (정보 상자) */
  shares?: number;
}

export const VOLUME_PANE_HEIGHT = 80;
export const INDICATOR_PANE_HEIGHT = 100;

const UP_ALPHA = "rgba(240, 68, 82, 0.4)";
const DOWN_ALPHA = "rgba(52, 133, 250, 0.4)";

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

const isLight = () => document.documentElement.dataset.theme === "light";
/** OBV 두 선: 서로 반대되는 색 (하늘 ↔ 주황), 라이트 모드는 진하게 */
const obvColors = () => (isLight() ? { line: "#0284C7", signal: "#EA580C" } : { line: "#38BDF8", signal: "#FB923C" });

/**
 * 두 선이 엇갈린 봉에 화살표 — MACD·OBV 칸 (2026-12-18)
 * 아래→위 ▲(골든색)는 엇갈린 값 바로 아래, 위→아래 ▼(데드색)는 바로 위에 찍는다.
 * 봉 위·아래(aboveBar/belowBar)에 붙이면 라이브러리가 칸 위아래에 화살표 자리를 비워 둬서
 * 100px 칸의 선이 납작하게 눌렸다 (2026-12-20) → 값 위치에 찍고 createSeriesMarkers(..., { autoScale: false })
 */
function crossMarkers(candles: Candle[], a: Series, b: Series, gmtoffset: number) {
  const gc = cssVar("--signal-gc"), dc = cssVar("--signal-dc");
  return crossings(a, b).map(({ index, dir }) => ({
    time: (candles[index].time + gmtoffset) as UTCTimestamp,
    position: dir === "up" ? ("atPriceTop" as const) : ("atPriceBottom" as const),
    price: a[index] as number,
    shape: dir === "up" ? ("arrowUp" as const) : ("arrowDown" as const),
    color: dir === "up" ? gc : dc,
    size: 0.7,
  }));
}

/**
 * 1억 이상 숫자는 "6.3억"으로 짧게 (OBV 눈금 632,596,651 → 6.3억, 2026-12-20).
 * 차트 전체 localization.priceFormatter가 칸별 priceFormat보다 먼저 적용돼서 거기서 처리.
 * 주가·대부분의 거래량은 1억 미만이라 그대로 보인다. 축 글자가 짧아지면 모든 칸의 그림 폭도 넓어진다.
 */
function eokCount(v: number): string {
  const a = Math.abs(v);
  return `${v < 0 ? "-" : ""}${(a / 1e8).toLocaleString("ko-KR", { maximumFractionDigits: a >= 1e10 ? 0 : 1 })}억`;
}

/**
 * 볼린저 선 색 (둘 다 점선, 색으로 구분 — 2026-12-20 아버지 요청)
 * 3일·시가 = 흰색(라이트 진한 회색) · 20일·종가 = 연두(라이트 진한 올리브). 이평선 팔레트(주황·보라·초록·분홍·하늘·카키)와 안 겹치게
 */
const bollColor = (which: "short" | "long") =>
  which === "short"
    ? isLight() ? "rgba(17, 24, 39, 0.75)" : "rgba(255, 255, 255, 0.85)"
    : isLight() ? "rgba(77, 124, 15, 0.85)" : "rgba(190, 242, 100, 0.85)";

const WEEK = "일월화수목금토";

/** 시리즈 값과 캔들 시각을 짝지어 null 워밍업 구간 제거 */
function lineData(candles: Candle[], series: Series, gmtoffset: number) {
  const out: { time: UTCTimestamp; value: number }[] = [];
  for (let i = 0; i < candles.length; i++) {
    const v = series[i];
    if (v != null) out.push({ time: (candles[i].time + gmtoffset) as UTCTimestamp, value: v });
  }
  return out;
}

// 주의: 지표 pane 구성(rsi/macd/disparity 켜짐 여부)이 바뀔 때는
// 부모가 key를 바꿔 이 컴포넌트를 리마운트한다. 마운트 시점 구성이 곧 pane 구성.
export default function StockChart({
  candles,
  gmtoffset,
  currency,
  interval,
  maSeries,
  indicators,
  signals,
  selectedSignal,
  levels,
  apiRef,
  datasetId,
  rangeMemoryRef,
  candleHeight,
  initialBars,
  mlHint,
  shares,
}: StockChartProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const infoRef = useRef<HTMLDivElement>(null);
  // 정보 상자(차트를 누른 봉의 시·고·저·종·거래대금·시가총액)가 읽는 최신 값 — 십자선 콜백은 마운트 때 한 번만 등록
  const infoDataRef = useRef<{ candles: Candle[]; byTime: Map<number, number>; gmtoffset: number; interval: Interval; currency: string; shares?: number }>({
    candles: [], byTime: new Map(), gmtoffset: 0, interval: "1d", currency: "KRW",
  });
  const obvLineRef = useRef<ISeriesApi<"Line"> | null>(null);
  const obvSignalRef = useRef<ISeriesApi<"Line"> | null>(null);
  const obvMarkersRef = useRef<ISeriesMarkersPluginApi<UTCTimestamp> | null>(null);
  const macdMarkersRef = useRef<ISeriesMarkersPluginApi<UTCTimestamp> | null>(null);
  const bollRefs = useRef<ISeriesApi<"Line">[]>([]);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const lastIndexRef = useRef(-1); // 마지막 캔들 인덱스 (오른쪽 클램프용)
  const maRefs = useRef<ISeriesApi<"Line">[]>([]);
  const zoneRef = useRef<ISeriesApi<"Baseline"> | null>(null);
  const hadZoneRef = useRef(false);
  const rsiRef = useRef<ISeriesApi<"Line"> | null>(null);
  const macdLineRef = useRef<ISeriesApi<"Line"> | null>(null);
  const macdSignalRef = useRef<ISeriesApi<"Line"> | null>(null);
  const macdHistRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const disparityRef = useRef<ISeriesApi<"Line"> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<UTCTimestamp> | null>(null);
  const levelLinesRef = useRef<IPriceLine[]>([]);
  const paneHeightsRef = useRef<number[]>([]);
  // autoSize는 첫 측정이 비동기라, 폭이 정해지기 전에 잡은 초기 구간은 측정 직후 다시 적용한다
  const pendingRangeRef = useRef<{ from: number; to: number } | null>(null);
  // 초기 구간을 잡기 전(setData 직후 LWC 기본 배율)의 구간은 위치 메모에 남기지 않는다
  const rangeReadyRef = useRef(false);
  const datasetKeyRef = useRef("");
  const datasetIdRef = useRef(datasetId);
  useEffect(() => {
    datasetIdRef.current = datasetId;
  }, [datasetId]);

  const hasRsi = !!indicators.rsi;
  const hasMacd = !!indicators.macd;
  const hasObv = !!indicators.obv;
  const hasDisparity = !!indicators.disparity;

  // 차트 + pane 구성 생성 (리마운트 시에만 실행)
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
      timeScale: { borderVisible: false, rightOffset: 2 },
      crosshair: { mode: CrosshairMode.Normal },
      // 모바일: 세로 터치 드래그는 페이지 스크롤에 양보, 롱프레스로 십자선
      handleScroll: { vertTouchDrag: false },
      trackingMode: { exitMode: TrackingModeExitMode.OnNextTap },
    });

    const candleSeries = chart.addSeries(
      CandlestickSeries,
      { upColor: up, downColor: down, wickUpColor: up, wickDownColor: down, borderVisible: false },
      0
    );
    candleSeriesRef.current = candleSeries;
    markersRef.current = createSeriesMarkers(candleSeries) as ISeriesMarkersPluginApi<UTCTimestamp>;
    volumeSeriesRef.current = chart.addSeries(
      HistogramSeries,
      { priceFormat: { type: "volume" }, priceScaleId: "right" },
      1
    );

    const heights = [candleHeight, VOLUME_PANE_HEIGHT];
    const names = ["", "거래량"]; // 칸 이름 (가격 칸은 없음)
    let pane = 2;
    if (hasRsi) {
      const rsiSeries = chart.addSeries(
        LineSeries,
        { color: cssVar("--ma-2"), lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
        pane
      );
      const lineOpts = { color: cssVar("--text-tertiary"), lineWidth: 1 as const, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" };
      rsiSeries.createPriceLine({ ...lineOpts, price: 70 });
      rsiSeries.createPriceLine({ ...lineOpts, price: 30 });
      rsiRef.current = rsiSeries;
      heights.push(INDICATOR_PANE_HEIGHT);
      names.push("RSI");
      pane++;
    }
    // OBV: MACD 바로 위 칸 (14일 평균 + 9일 시그널, 반대되는 색)
    if (hasObv) {
      const oc = obvColors();
      obvLineRef.current = chart.addSeries(
        LineSeries,
        { color: oc.line, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "volume" } },
        pane
      );
      obvSignalRef.current = chart.addSeries(
        LineSeries,
        { color: oc.signal, lineWidth: 1, priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "volume" } },
        pane
      );
      obvMarkersRef.current = createSeriesMarkers(obvLineRef.current, [], { autoScale: false }) as ISeriesMarkersPluginApi<UTCTimestamp>;
      heights.push(INDICATOR_PANE_HEIGHT);
      names.push("OBV");
      pane++;
    }
    if (hasMacd) {
      macdHistRef.current = chart.addSeries(
        HistogramSeries,
        { priceFormat: { type: "price", precision: 2, minMove: 0.01 }, priceLineVisible: false, lastValueVisible: false },
        pane
      );
      macdLineRef.current = chart.addSeries(
        LineSeries,
        { color: cssVar("--accent"), lineWidth: 1, priceLineVisible: false, lastValueVisible: false }, // 얇게 (2026-12-18)
        pane
      );
      macdSignalRef.current = chart.addSeries(
        LineSeries,
        { color: cssVar("--ma-1"), lineWidth: 1, priceLineVisible: false, lastValueVisible: false },
        pane
      );
      macdMarkersRef.current = createSeriesMarkers(macdLineRef.current, [], { autoScale: false }) as ISeriesMarkersPluginApi<UTCTimestamp>;
      heights.push(INDICATOR_PANE_HEIGHT);
      names.push("MACD");
      pane++;
    }
    if (hasDisparity) {
      const dispSeries = chart.addSeries(
        LineSeries,
        { color: cssVar("--ma-5"), lineWidth: 2, priceLineVisible: false, lastValueVisible: false },
        pane
      );
      dispSeries.createPriceLine({
        price: 100,
        color: cssVar("--text-tertiary"),
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: false,
        title: "",
      });
      disparityRef.current = dispSeries;
      heights.push(INDICATOR_PANE_HEIGHT);
      names.push("이격도");
    }

    // 칸마다 왼쪽 위에 작은 이름 (2026-12-26 — OBV·MACD가 둘 다 선 두 개라 헷갈림). 선·막대 뒤에 그려 자료를 가리지 않음
    const label = { color: cssVar("--text-secondary"), fontSize: 11, fontFamily: getComputedStyle(document.body).fontFamily };
    chart.panes().forEach((p, i) => {
      if (names[i]) createTextWatermark(p, { horzAlign: "left", vertAlign: "top", lines: [{ text: names[i], ...label }] });
    });

    paneHeightsRef.current = heights;
    chartRef.current = chart;

    if (apiRef) {
      apiRef.current = {
        focusBar: (barIndex: number) => {
          chart.timeScale().setVisibleLogicalRange({ from: barIndex - 40, to: barIndex + 40 });
        },
      };
    }

    // 팬/줌 위치 기록 + 오른쪽 한계 수동 클램프.
    // fixRightEdge는 마지막 캔들에 딱 붙여 마커/텍스트가 잘리므로 사용하지 않는다.
    // 주의: 이벤트 핸들러 안에서 동기 setVisibleLogicalRange를 호출하면 LWC 내부 렌더와
    // 핑퐁 루프에 빠질 수 있어 반드시 지연(deferred) 적용한다.
    // 허용 한도: 마지막 캔들 + MAX_RIGHT_PAD칸 (최신 신호 표기가 잘리지 않을 여백)
    const MAX_RIGHT_PAD = 6;
    let clampScheduled = false;
    let disposed = false;
    chart.timeScale().subscribeSizeChange((width) => {
      const pending = pendingRangeRef.current;
      if (!pending || width <= 0) return;
      pendingRangeRef.current = null;
      setTimeout(() => !disposed && chart.timeScale().setVisibleLogicalRange(pending), 0);
    });
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      if (!range || !rangeReadyRef.current || pendingRangeRef.current) return; // 초기 구간 확정 전에는 기억하지 않음
      if (rangeMemoryRef) {
        rangeMemoryRef.current = { datasetId: datasetIdRef.current, from: range.from, to: range.to };
      }
      const last = lastIndexRef.current;
      if (last < 0 || range.to <= last + MAX_RIGHT_PAD + (hadZoneRef.current ? 6 : 0) || clampScheduled) return;
      clampScheduled = true;
      setTimeout(() => {
        clampScheduled = false;
        if (disposed) return;
        const cur = chart.timeScale().getVisibleLogicalRange();
        const limit = lastIndexRef.current + MAX_RIGHT_PAD + (hadZoneRef.current ? 6 : 0);
        if (cur && cur.to > limit) {
          const width = cur.to - cur.from;
          chart.timeScale().setVisibleLogicalRange({ from: limit - width, to: limit });
        }
      }, 0);
    });

    // 차트를 누른(십자선) 봉 정보 상자: 시·고·저·종·등락, 국내 일봉은 거래대금·시가총액 (2026-12-18 아버지 요청)
    chart.subscribeCrosshairMove((param) => {
      const box = infoRef.current;
      if (!box) return;
      const d = infoDataRef.current;
      const i = param.time != null && param.point ? d.byTime.get(param.time as number) : undefined;
      const c = i != null ? d.candles[i] : undefined;
      if (!c || i == null) {
        box.style.display = "none";
        return;
      }
      const krw = d.currency === "KRW";
      const price = (v: number) => (krw ? Math.round(v).toLocaleString("ko-KR") : v.toFixed(2));
      const t = new Date((c.time + d.gmtoffset) * 1000);
      const intraday = INTERVAL_SPECS[d.interval].timeVisible;
      const date = `${t.getUTCMonth() + 1}/${t.getUTCDate()}${intraday ? ` ${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")}` : `(${WEEK[t.getUTCDay()]})`}`;
      const prev = d.candles[i - 1]?.close;
      const chg = prev ? ((c.close - prev) / prev) * 100 : null;
      const tone = chg == null || chg === 0 ? "" : chg > 0 ? "text-up" : "text-down";
      const line1 = `<b>${date}</b> 시 ${price(c.open)} 고 ${price(c.high)} 저 ${price(c.low)} 종 <b>${price(c.close)}</b>${chg == null ? "" : ` <span class="${tone}">${chg > 0 ? "+" : ""}${chg.toFixed(2)}%</span>`}`;
      let line2 = "";
      if (krw && d.interval === "1d") {
        // 거래대금·시가총액: KRX 마감 자료(정확) / 없으면 '약' (lib/format dayValues — 가격 옆 표시와 같은 계산)
        const v = dayValues(c, d.shares);
        const tv = v.tradeValue && dayValueText(v.tradeValue);
        const cap = v.mktcap && dayValueText(v.mktcap);
        line2 = [tv && `거래대금 <b>${tv}</b>`, cap && `시가총액 <b>${cap}</b>`].filter(Boolean).join(" · ");
      } else if (c.volume) {
        line2 = `거래량 ${Math.round(c.volume).toLocaleString("ko-KR")}`;
      }
      box.innerHTML = line1 + (line2 ? `<br>${line2}` : "");
      // 누른 곳이 왼쪽이면 상자는 오른쪽에 (봉을 가리지 않게)
      const left = param.point!.x < chart.timeScale().width() / 2;
      box.style.left = left ? "" : "14px";
      box.style.right = left ? "56px" : "";
      box.style.display = "block";
    });

    if (process.env.NODE_ENV !== "production") {
      // 개발 편의: 콘솔/자동화에서 차트 인스턴스 접근용
      (window as unknown as Record<string, unknown>).__chart = chart;
    }

    return () => {
      disposed = true;
      chart.remove();
      chartRef.current = null;
      // 새 차트 인스턴스는 초기 구간을 다시 잡아야 한다 (StrictMode 재실행·옵션 변경 재생성)
      datasetKeyRef.current = "";
      rangeReadyRef.current = false;
      pendingRangeRef.current = null;
      candleSeriesRef.current = null;
      volumeSeriesRef.current = null;
      maRefs.current = [];
      zoneRef.current = null;
      hadZoneRef.current = false;
      rsiRef.current = null;
      macdLineRef.current = null;
      macdSignalRef.current = null;
      macdHistRef.current = null;
      macdMarkersRef.current = null;
      obvLineRef.current = null;
      obvSignalRef.current = null;
      obvMarkersRef.current = null;
      bollRefs.current = [];
      disparityRef.current = null;
      // dispose된 차트를 감싼 focusBar 클로저가 남지 않도록
      if (apiRef) apiRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- pane 구성 변경은 부모 key 리마운트로 처리
  }, []);

  // 데이터 반영
  useEffect(() => {
    const chart = chartRef.current;
    const candleSeries = candleSeriesRef.current;
    const volumeSeries = volumeSeriesRef.current;
    if (!chart || !candleSeries || !volumeSeries) return;

    const spec = INTERVAL_SPECS[interval];
    const isKrw = currency === "KRW";
    // 시간축·십자선 한국식 날짜 (시각은 gmtoffset이 이미 반영된 값)
    const tickMarkFormatter = (time: UTCTimestamp, type: TickMarkType) => {
      const d = new Date((time as number) * 1000);
      switch (type) {
        case TickMarkType.Year:
          return `${d.getUTCFullYear()}년`;
        case TickMarkType.Month:
          return `${d.getUTCMonth() + 1}월`;
        case TickMarkType.DayOfMonth:
          return `${d.getUTCDate()}일`;
        default:
          return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
      }
    };
    const crosshairTimeFormatter = (time: UTCTimestamp) => {
      const d = new Date((time as number) * 1000);
      const base = `${String(d.getUTCFullYear()).slice(2)}년 ${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
      if (!spec.timeVisible) return base;
      return `${base} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
    };
    chart.applyOptions({
      timeScale: {
        timeVisible: spec.timeVisible,
        secondsVisible: false,
        borderVisible: false,
        rightOffset: 2,
        tickMarkFormatter,
      },
      localization: {
        priceFormatter: isKrw
          ? (p: number) => (Math.abs(p) >= 1e8 ? eokCount(p) : Math.round(p).toLocaleString("ko-KR"))
          : (p: number) => (Math.abs(p) >= 1e8 ? eokCount(p) : p.toFixed(2)),
        timeFormatter: crosshairTimeFormatter,
      },
    });
    candleSeries.applyOptions({
      priceFormat: isKrw
        ? { type: "price", precision: 0, minMove: 1 }
        : { type: "price", precision: 2, minMove: 0.01 },
    });

    candleSeries.setData(
      candles.map((c) => ({
        time: (c.time + gmtoffset) as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      }))
    );
    lastIndexRef.current = candles.length - 1;
    volumeSeries.setData(
      candles.map((c) => ({
        time: (c.time + gmtoffset) as UTCTimestamp,
        value: c.volume,
        color: c.close >= c.open ? UP_ALPHA : DOWN_ALPHA,
      }))
    );

    // MA 오버레이: 개수/설정이 자유롭게 바뀌므로 전부 제거 후 재생성 (LineSeries 생성은 저렴)
    maRefs.current.forEach((s) => chart.removeSeries(s));
    maRefs.current = maSeries
      .filter((m) => m.config.visible)
      .map((m) => {
        const s = chart.addSeries(
          LineSeries,
          {
            color: resolveMaColor(m.config.color),
            lineWidth: 1, // 얇게 (봉이 잘 보이게)
            lineStyle: LineStyle.Solid, // 이평선은 SMA·EMA 모두 실선 (점선은 볼린저용, 2026-12-20 아버지 요청)
            priceLineVisible: false,
            lastValueVisible: false,
            crosshairMarkerVisible: false,
            // 세로 축은 캔들 기준 — 멀리 떨어진 장기 이평선 때문에 캔들이 눌리지 않게
            autoscaleInfoProvider: () => null,
          },
          0
        );
        s.setData(lineData(candles, m.data, gmtoffset));
        return s;
      });

    infoDataRef.current = {
      candles,
      byTime: new Map(candles.map((c, i) => [c.time + gmtoffset, i])),
      gmtoffset,
      interval,
      currency,
      shares,
    };

    // '볼린저' 선 두 쌍: 위·아래 선만 (가운데 평균선은 이평선과 겹쳐 뺌). 둘 다 점선, 3일·시가 = 흰색 · 20일·종가 = 연두.
    // 켜고 끄는 데 리마운트 없이 다시 그림
    bollRefs.current.forEach((x) => chart.removeSeries(x));
    bollRefs.current = [];
    if (indicators.boll) {
      const { short, long } = indicators.boll;
      const parts: [Series, LineStyle, string][] = [
        [short.upper, LineStyle.Dashed, bollColor("short")],
        [short.lower, LineStyle.Dashed, bollColor("short")],
        [long.upper, LineStyle.Dashed, bollColor("long")],
        [long.lower, LineStyle.Dashed, bollColor("long")],
      ];
      bollRefs.current = parts.map(([data, style, color]) => {
        const line = chart.addSeries(
          LineSeries,
          { color, lineWidth: 1, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null },
          0
        );
        line.setData(lineData(candles, data, gmtoffset));
        return line;
      });
    }

    if (obvLineRef.current && obvSignalRef.current && indicators.obv) {
      obvLineRef.current.setData(lineData(candles, indicators.obv.line, gmtoffset));
      obvSignalRef.current.setData(lineData(candles, indicators.obv.signal, gmtoffset));
      obvMarkersRef.current?.setMarkers(crossMarkers(candles, indicators.obv.line, indicators.obv.signal, gmtoffset));
    }

    if (rsiRef.current && indicators.rsi) {
      rsiRef.current.setData(lineData(candles, indicators.rsi, gmtoffset));
    }
    if (macdLineRef.current && macdSignalRef.current && macdHistRef.current && indicators.macd) {
      macdLineRef.current.setData(lineData(candles, indicators.macd.macdLine, gmtoffset));
      macdSignalRef.current.setData(lineData(candles, indicators.macd.signalLine, gmtoffset));
      macdHistRef.current.setData(
        lineData(candles, indicators.macd.histogram, gmtoffset).map((p) => ({
          ...p,
          color: p.value >= 0 ? UP_ALPHA : DOWN_ALPHA,
        }))
      );
      macdMarkersRef.current?.setMarkers(crossMarkers(candles, indicators.macd.macdLine, indicators.macd.signalLine, gmtoffset));
    }
    if (disparityRef.current && indicators.disparity) {
      disparityRef.current.setData(lineData(candles, indicators.disparity, gmtoffset));
    }

    const signalMarkers = signalsToMarkers(
      signals ?? [],
      gmtoffset,
      {
        gc: cssVar("--signal-gc"),
        dc: cssVar("--signal-dc"),
        muted: cssVar("--text-tertiary"),
      },
      selectedSignal ? signalKey(selectedSignal) : null
    );
    markersRef.current?.setMarkers(signalMarkers);

    // [ML] 마지막 봉 오른쪽 5영업일: 현재가 → '5일 뒤 보통 가격'까지 연한 가로 띠 (상위=빨강 위쪽, 주의=파랑 아래쪽)
    if (zoneRef.current) chart.removeSeries(zoneRef.current);
    zoneRef.current = null;
    const lastCandle = candles[candles.length - 1];
    if (mlHint && lastCandle && interval === "1d") {
      const up = mlHint.dir === 1;
      const zone = chart.addSeries(
        BaselineSeries,
        {
          baseValue: { type: "price", price: lastCandle.close },
          topLineColor: up ? "rgba(240, 68, 82, 0.45)" : "rgba(0,0,0,0)",
          topFillColor1: up ? "rgba(240, 68, 82, 0.14)" : "rgba(0,0,0,0)",
          topFillColor2: up ? "rgba(240, 68, 82, 0.14)" : "rgba(0,0,0,0)",
          bottomLineColor: up ? "rgba(0,0,0,0)" : "rgba(52, 133, 250, 0.45)",
          bottomFillColor1: up ? "rgba(0,0,0,0)" : "rgba(52, 133, 250, 0.14)",
          bottomFillColor2: up ? "rgba(0,0,0,0)" : "rgba(52, 133, 250, 0.14)",
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          priceLineVisible: false,
          lastValueVisible: true,
          crosshairMarkerVisible: false,
          title: "", // 글자 상자는 최근 봉을 가려서 빼고 가격축 숫자만 (설명은 위 카드)
        },
        0
      );
      const times = [lastCandle.time, ...nextBusinessTimes(lastCandle.time, gmtoffset, 5)];
      zone.setData(times.map((t) => ({ time: (t + gmtoffset) as UTCTimestamp, value: mlHint.price })));
      zoneRef.current = zone;
      if (!hadZoneRef.current) {
        // 켤 때 띠가 보이도록 오른쪽 끝을 늘림 (지연 적용 — 같은 틱 렌더와 충돌 방지)
        setTimeout(() => {
          const r = chart.timeScale().getVisibleLogicalRange();
          const n = candleSeries.data().length;
          if (r && r.to < n + 5) chart.timeScale().setVisibleLogicalRange({ from: r.from + (n + 5.5 - r.to), to: n + 5.5 });
        }, 0);
      }
    }
    hadZoneRef.current = !!zoneRef.current;

    // 가격 알림 수평선 (이상=빨강, 이하=파랑 점선)
    levelLinesRef.current.forEach((line) => candleSeries.removePriceLine(line));
    levelLinesRef.current = [];
    const levelDefs = (levels ?? []).map((l) => ({ price: l.price, color: cssVar(l.dir === "above" ? "--up" : "--down"), style: LineStyle.Dashed, title: "알림" }));
    for (const d of levelDefs) {
      levelLinesRef.current.push(
        candleSeries.createPriceLine({
          price: d.price,
          color: d.color,
          lineWidth: 1,
          lineStyle: d.style,
          axisLabelVisible: true,
          title: d.title,
        })
      );
    }

    // pane 높이 배분: setHeight는 첫 레이아웃 전에 호출하면 무시되므로
    // 레이아웃과 무관한 stretch factor로 비율을 지정한다 (컨테이너 총 높이 = 합계라 px와 일치)
    const panes = chart.panes();
    paneHeightsRef.current.forEach((h, i) => {
      if (panes[i]) panes[i].setStretchFactor(h);
    });

    // 초기 표시 구간: 데이터셋(종목/주기)이 바뀐 첫 로드에만 설정 —
    // 설정 변경/백그라운드 재조회로 사용자의 팬/줌 위치를 리셋하지 않는다.
    // 같은 데이터셋의 리마운트(지표 토글/테마 변경)는 부모 메모에서 위치 복원.
    if (datasetKeyRef.current !== datasetId) {
      datasetKeyRef.current = datasetId;
      const saved = rangeMemoryRef?.current;
      // 저장된 위치가 없으면 최근 initialBars개가 화면을 꽉 채우도록 (왼쪽 첫 봉은 온전히, 오른쪽은 빈칸 두 개)
      const range =
        saved && saved.datasetId === datasetId
          ? { from: saved.from, to: saved.to }
          : (() => {
              // 시각이 겹치는 봉은 시리즈에서 합쳐지므로 실제 시리즈 길이 기준
              const n = candleSeries.data().length;
              return { from: Math.max(-0.5, n - initialBars - 0.5), to: n + 1.5 };
            })();
      // 같은 틱의 setData 반영이 구간을 LWC 기본 배율로 되돌리므로 다음 틱에 적용한다
      setTimeout(() => {
        if (chartRef.current !== chart) return; // 그새 언마운트
        pendingRangeRef.current = chart.timeScale().width() > 0 ? null : range;
        rangeReadyRef.current = true;
        chart.timeScale().setVisibleLogicalRange(range);
      }, 0);
    }
  }, [candles, gmtoffset, currency, interval, maSeries, indicators, signals, selectedSignal, levels, datasetId, rangeMemoryRef, initialBars, mlHint, shares]);

  const totalHeight =
    candleHeight +
    VOLUME_PANE_HEIGHT +
    (hasRsi ? INDICATOR_PANE_HEIGHT : 0) +
    (hasMacd ? INDICATOR_PANE_HEIGHT : 0) +
    (hasObv ? INDICATOR_PANE_HEIGHT : 0) +
    (hasDisparity ? INDICATOR_PANE_HEIGHT : 0);

  // 왼쪽 여백: 캔들·선이 화면 끝에 붙어 잘려 보이지 않도록 살짝 띄운다
  return (
    <div className="relative">
      <div ref={containerRef} className="chart-touch ml-3" style={{ height: totalHeight }} />
      {/* 차트를 누른 봉 정보 (십자선 따라 갱신, 숫자만 넣음) */}
      <div
        ref={infoRef}
        aria-live="polite"
        className="tabular pointer-events-none absolute top-1 z-10 hidden max-w-[calc(100%-70px)] rounded-lg bg-surface/90 px-2 py-1 text-[11.5px] leading-snug text-secondary shadow-sm [&_b]:font-semibold [&_b]:text-primary"
        style={{ left: 14 }}
      />
    </div>
  );
}

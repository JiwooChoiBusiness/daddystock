"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import type { Interval, Signal } from "@/lib/types";
import { INTERVAL_ORDER, INTERVAL_SPECS, isInterval } from "@/lib/yahoo/limits";
import { useChartData } from "@/lib/hooks/useChartData";
import { bollinger, disparity, macd, obvLines, rsi, sma, ema } from "@/lib/indicators";
import { dayValues, eokText, formatBarDate, formatChange, formatMarketTime, formatPrice } from "@/lib/format";
import { getKrxName } from "@/lib/krx/search";
import { sigma20 } from "@/lib/ml/band";
import MlChartCard, { mlChartHint, useMlGrade } from "@/components/ml/MlChartCard";
import { addRecentSymbol } from "@/lib/storage/recent";
import { useStorageValue } from "@/lib/hooks/useStorage";
import {
  EMPTY_STORED_SETTINGS,
  SETTINGS_KEY,
  mergeSettings,
  saveSettings,
  type DashSettings,
} from "@/lib/storage/settings";
import {
  computeCrossStats,
  computeMaCrossSignals,
  crossPhraseShort,
  detectOptionsFrom,
  summarizeTrend,
  unitForInterval,
} from "@/lib/signals";
import { signalKey } from "@/components/chart/markers";
import {
  EMPTY_OVERRIDES,
  SIGNAL_OVERRIDES_KEY,
  setGapOverride,
  type SignalOverrides,
} from "@/lib/storage/signalOverrides";
import { useAutoRefresh } from "@/lib/hooks/useAutoRefresh";
import {
  EMPTY_WATCHLIST,
  WATCHLIST_KEY,
  toggleWatchlist,
  type WatchlistItem,
} from "@/lib/storage/watchlist";
import StockChart, {
  type ChartIndicators,
  type RangeMemory,
  type StockChartApi,
} from "@/components/chart/StockChart";
import MaSettingsSheet from "@/components/settings/MaSettingsSheet";
import SignalList from "@/components/signals/SignalList";
import TrendSummaryCard from "@/components/signals/TrendSummaryCard";
import StrategyStatsCard from "@/components/signals/StrategyStatsCard";
import FilterRecommendCard from "@/components/signals/FilterRecommendCard";
import AlertSheet from "@/components/alerts/AlertSheet";
import { useAlerts } from "@/lib/alerts/useAlerts";
import OrderSheet from "@/components/paper/OrderSheet";
import StockInfoTab from "@/components/stock/StockInfoTab";

const INTRADAY_NOTE: Partial<Record<Interval, string>> = {
  "5m": "5분봉은 최근 60일까지 볼 수 있어요 · 이평선 기간은 봉 개수 기준이에요",
  "15m": "15분봉은 최근 60일까지 볼 수 있어요 · 이평선 기간은 봉 개수 기준이에요",
  "60m": "60분봉은 최근 2년까지 볼 수 있어요 · 이평선 기간은 봉 개수 기준이에요",
};

export default function StockPageClient({ symbol }: { symbol: string }) {
  return (
    <Suspense>
      <StockPageInner symbol={symbol} />
    </Suspense>
  );
}

function StockPageInner({ symbol }: { symbol: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const intervalParam = searchParams.get("interval") ?? "1d";
  const interval: Interval = isInterval(intervalParam) ? intervalParam : "1d";

  // 일봉은 헤더(현재가/등락)와 신호 계산의 기준 — 항상 조회
  const daily = useChartData(symbol, "1d");
  const selected = useChartData(interval === "1d" ? null : symbol, interval);
  const chartState = interval === "1d" ? daily : selected;

  const storedSettings = useStorageValue<Partial<DashSettings>>(SETTINGS_KEY, EMPTY_STORED_SETTINGS);
  const settings = useMemo(() => mergeSettings(storedSettings), [storedSettings]);
  const [sheetOpen, setSheetOpen] = useState(false);

  // 저장하면 스토어 구독으로 화면에 반영된다
  const updateSettings = saveSettings;

  // [ML] 국내 종목 일봉에서만: 5거래일 뒤 오를 확률·시장보다 나을 확률·보통 크기 + 등급
  const krxCode = /^([0-9A-Z]{6})\.(KS|KQ)$/.exec(symbol)?.[1] ?? null;
  const mlAvailable = !!krxCode && interval === "1d";
  const mlOn = mlAvailable && settings.mlOverlay;
  // 탭: 차트(기본) / 종목 정보(국내 종목만) — 주소에 남겨 뒤로 가기·새로고침에도 유지
  const tab: "chart" | "info" = krxCode && searchParams.get("tab") === "info" ? "info" : "chart";
  const mlNeeded = mlOn || (tab === "info" && !!krxCode); // 종목 정보 탭엔 ML 카드를 늘 보여줌
  const mlBase = useMemo(() => {
    const c = mlNeeded ? daily.data?.candles : undefined;
    return c && c.length ? { sigma: sigma20(c), close: c[c.length - 1].close } : null;
  }, [mlNeeded, daily.data]);
  const mlGrade = useMlGrade(mlNeeded ? krxCode : null);
  // 차트 표시: 상위면 ▲ + '5일 뒤 오르면 보통' 점선, 주의면 ▼ + '내리면 보통' 점선 (보통이면 없음)
  const mlHint = useMemo(() => (mlOn ? mlChartHint(mlGrade, mlBase) : null), [mlOn, mlGrade, mlBase]);

  const watchlist = useStorageValue<WatchlistItem[]>(WATCHLIST_KEY, EMPTY_WATCHLIST);
  const inWatchlist = watchlist.some((w) => w.symbol === symbol);
  const [toast, setToast] = useState<{ message: string; action?: { label: string; onClick: () => void } } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chartApiRef = useRef<StockChartApi | null>(null);
  const rangeMemoryRef = useRef<RangeMemory | null>(null);

  function showToast(message: string, action?: { label: string; onClick: () => void }) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, action });
    toastTimerRef.current = setTimeout(() => setToast(null), action ? 4000 : 2500);
  }

  // 가격 알림 (국내 종목): 아직 안 닿은 알림은 차트에 선으로, 정할 때 5거래일 안에 닿을 확률 보여 주기용 변동성
  const dailyCandles = daily.data?.candles;
  const sigma = useMemo(() => (dailyCandles ? sigma20(dailyCandles) : null), [dailyCandles]);
  const allAlerts = useAlerts();
  const alertLines = useMemo(() => (allAlerts ?? []).filter((a) => a.symbol === symbol && !a.hitAt).map((a) => ({ price: a.price, dir: a.dir })), [allAlerts, symbol]);
  const [alertOpen, setAlertOpen] = useState(false);
  const [orderSide, setOrderSide] = useState<"buy" | "sell" | null>(null); // 모의 계좌 주문
  const [selectedSignal, setSelectedSignal] = useState<Signal | null>(null);

  // 종목별 이격 필터 오버라이드 — 있으면 전역 설정보다 우선
  const overrides = useStorageValue<SignalOverrides>(SIGNAL_OVERRIDES_KEY, EMPTY_OVERRIDES);
  const overrideGapPct = overrides[symbol]?.minGapPct ?? null;
  const effectiveSignalFilter = useMemo(
    () => ({
      confirmBars: settings.signal.confirmBars,
      minGapPct: overrideGapPct ?? settings.signal.minGapPct,
    }),
    [settings.signal, overrideGapPct]
  );

  // 장중 자동 새로고침 (1분, 탭이 보일 때만)
  useAutoRefresh(
    interval === "1d"
      ? [{ symbol, interval: "1d" as const }]
      : [
          { symbol, interval: "1d" as const },
          { symbol, interval },
        ]
  );

  const [krxName, setKrxName] = useState<string | null>(null);
  useEffect(() => {
    getKrxName(symbol).then(setKrxName);
  }, [symbol]);

  const meta = daily.data?.meta ?? chartState.data?.meta ?? null;
  const displayName = krxName ?? meta?.name ?? symbol;

  useEffect(() => {
    if (meta) addRecentSymbol(symbol, krxName ?? meta.name);
  }, [symbol, krxName, meta]);

  const change = useMemo(() => {
    const candles = daily.data?.candles;
    if (!meta || !candles || candles.length < 2) return null;
    // 마지막 봉은 당일(진행 중일 수 있음) → 직전 봉 종가가 전일 종가
    return formatChange(meta.regularMarketPrice, candles[candles.length - 2].close, meta.currency);
  }, [daily.data, meta]);

  // 가격 옆 오늘(마지막 거래일) 거래대금·시가총액 — 국내 종목만, 보고 있는 주기와 상관없이 일봉 기준 (2026-12-20 아버지 요청)
  const todayValues = useMemo(() => {
    const candles = daily.data?.candles;
    if (!krxCode || !candles?.length) return null;
    const v = dayValues(candles[candles.length - 1], daily.data?.meta.shares);
    return v.tradeValue || v.mktcap ? v : null;
  }, [krxCode, daily.data]);

  // 지표 계산 (표시 중인 주기의 캔들 기준, 전부 순수 함수)
  const candles = chartState.data?.candles;
  const maSeries = useMemo(() => {
    if (!candles) return [];
    const closes = candles.map((c) => c.close);
    return settings.maLines.map((config) => ({
      config,
      data: config.type === "EMA" ? ema(closes, config.period) : sma(closes, config.period),
    }));
  }, [candles, settings.maLines]);

  const indicators = useMemo<ChartIndicators>(() => {
    if (!candles) return {};
    const closes = candles.map((c) => c.close);
    const out: ChartIndicators = {};
    if (settings.indicators.rsi) out.rsi = rsi(closes, 14);
    if (settings.indicators.macd) out.macd = macd(closes);
    // 2026-12-18 추가: 볼린저(가격 칸) · OBV(14일 평균 + 9일 시그널, MACD 위 칸)
    // 2026-12-20 아버지 HTS 설정 그대로: 볼린저(이동평균 3, 승수 3.0, 시가) + 볼린저(이동평균 20, 승수 2.0, 종가)
    // (한때 3일 쪽을 '시가 평균 ±3%'로 바꿨다가 HTS와 같게 되돌림)
    if (settings.indicators.boll) {
      out.boll = { short: bollinger(candles.map((c) => c.open), 3, 3), long: bollinger(closes, 20, 2) };
    }
    if (settings.indicators.obv) out.obv = obvLines(candles, 14, 9);
    if (settings.indicators.disparity) {
      out.disparity = disparity(closes, sma(closes, settings.disparityBase));
    }
    return out;
  }, [candles, settings.indicators, settings.disparityBase]);

  // 크로스 신호: 표시 중인 주기의 캔들 기준 (차트 마커·신호 목록)
  const signals = useMemo<Signal[]>(() => {
    if (!candles) return [];
    const intraday = interval !== "1d" && interval !== "1wk" && interval !== "1mo";
    return computeMaCrossSignals(
      symbol,
      candles,
      settings.maLines,
      detectOptionsFrom(effectiveSignalFilter, intraday)
    );
  }, [candles, symbol, settings.maLines, effectiveSignalFilter, interval]);

  // 일봉 신호: 추세 요약·전략 승률의 기준 (주기를 바꿔도 판단 기준 고정)
  const dailySignals = useMemo<Signal[]>(() => {
    const dailyCandles = daily.data?.candles;
    if (!dailyCandles || dailyCandles.length === 0) return [];
    if (interval === "1d") return signals;
    return computeMaCrossSignals(
      symbol,
      dailyCandles,
      settings.maLines,
      detectOptionsFrom(effectiveSignalFilter, false)
    );
  }, [daily.data, interval, signals, symbol, settings.maLines, effectiveSignalFilter]);

  const summary = useMemo(() => {
    const dailyCandles = daily.data?.candles;
    if (!dailyCandles || dailyCandles.length === 0) return null;
    return summarizeTrend(dailyCandles, settings.maLines, dailySignals, settings.disparityBase);
  }, [daily.data, dailySignals, settings.maLines, settings.disparityBase]);

  const strategyStats = useMemo(() => {
    const dailyCandles = daily.data?.candles;
    if (!dailyCandles || dailyCandles.length === 0) return null;
    return computeCrossStats(dailyCandles, dailySignals);
  }, [daily.data, dailySignals]);

  // pane 구성/테마가 바뀌면 차트 리마운트 (색상·pane은 마운트 시점에 결정 — StockChart 주석 참고)
  const paneKey = `${settings.indicators.rsi}-${settings.indicators.obv}-${settings.indicators.macd}-${settings.indicators.disparity}-${settings.theme}`;

  function onToggleWatchlist() {
    const result = toggleWatchlist(symbol, displayName);
    if (result === null) {
      showToast("관심종목은 최대 20개까지 담을 수 있어요");
    } else if (result === true) {
      showToast("관심종목에 담았어요");
    } else {
      // 실수 탭으로 포지션 있는 종목이 홈에서 사라지는 사고 방지 — 되돌리기 제공
      showToast("관심종목에서 뺐어요", {
        label: "되돌리기",
        onClick: () => {
          toggleWatchlist(symbol, displayName);
          setToast(null);
        },
      });
    }
  }

  // 설정 변경 등으로 신호가 재계산되면 선택이 더 이상 존재하지 않을 수 있음
  const activeSelectedSignal = useMemo(() => {
    if (!selectedSignal) return null;
    const key = signalKey(selectedSignal);
    return signals.find((s) => signalKey(s) === key) ?? null;
  }, [selectedSignal, signals]);

  function onSelectSignal(s: Signal) {
    setSelectedSignal(s);
    chartApiRef.current?.focusBar(s.barIndex);
    document.querySelector(".chart-touch")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function setInterval(next: Interval) {
    setSelectedSignal(null); // 주기가 바뀌면 신호 목록 자체가 달라짐
    const params = new URLSearchParams(searchParams.toString());
    if (next === "1d") params.delete("interval");
    else params.set("interval", next);
    router.replace(`/stock/${encodeURIComponent(symbol)}?${params.toString()}`, { scroll: false });
  }

  function setTab(next: "chart" | "info") {
    const params = new URLSearchParams(searchParams.toString());
    if (next === "chart") params.delete("tab");
    else params.set("tab", next);
    router.replace(`/stock/${encodeURIComponent(symbol)}?${params.toString()}`, { scroll: false });
  }

  function toggleIndicator(key: keyof DashSettings["indicators"]) {
    updateSettings({
      ...settings,
      indicators: { ...settings.indicators, [key]: !settings.indicators[key] },
    });
  }

  return (
    <main>
      {/* 스티키 헤더 */}
      {/* sticky 시 헤더 배경이 노치/상태바 영역까지 덮도록 safe-area 만큼 확장 */}
      <header className="sticky top-0 z-30 -mt-[env(safe-area-inset-top)] flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-2 bg-base/95 px-3 pt-[env(safe-area-inset-top)] backdrop-blur-sm">
        <button onClick={() => router.back()} aria-label="뒤로" className="p-2" data-embed-hide>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 5-7 7 7 7" />
          </svg>
        </button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[16px] font-semibold">{displayName}</div>
          <div className="text-[11px] text-tertiary">{symbol}</div>
        </div>
        <button
          onClick={onToggleWatchlist}
          aria-label={inWatchlist ? "관심종목 해제" : "관심종목 등록"}
          className={`p-2 ${inWatchlist ? "text-accent" : "text-tertiary"}`}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill={inWatchlist ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
            <path d="m12 3 2.7 5.8 6.3.7-4.7 4.3 1.3 6.2-5.6-3.2L6.4 20l1.3-6.2L3 9.5l6.3-.7L12 3Z" />
          </svg>
        </button>
      </header>

      {/* 가격 헤더 */}
      <section className="px-5 pt-1">
        {meta ? (
          <>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="tabular text-[30px] font-bold leading-tight">
                  {formatPrice(meta.regularMarketPrice, meta.currency)}
                </div>
                {change && (
                  <div
                    className={`tabular mt-0.5 text-[15px] font-medium ${
                      change.direction === "up" ? "text-up" : change.direction === "down" ? "text-down" : "text-secondary"
                    }`}
                  >
                    {change.text}
                  </div>
                )}
              </div>
              {todayValues && (
                <dl className="tabular shrink-0 pt-1 text-right" aria-label="오늘 거래대금과 시가총액">
                  {(
                    [
                      ["거래대금", todayValues.tradeValue],
                      ["시가총액", todayValues.mktcap],
                    ] as const
                  ).map(([label, v]) =>
                    v ? (
                      <div key={label} className="flex items-baseline justify-end gap-2 leading-[1.6]">
                        <dt className="text-[12px] text-tertiary">{label}</dt>
                        <dd className="text-[15px] font-semibold text-primary">
                          {v.approx && <span className="mr-0.5 text-[12px] font-normal text-tertiary">약</span>}
                          {eokText(v.won)}
                        </dd>
                      </div>
                    ) : null
                  )}
                </dl>
              )}
            </div>
            <div className="mt-1 text-[12px] text-tertiary">
              {formatMarketTime(meta.regularMarketTime, meta.gmtoffset)} 기준 · {meta.exchange}
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-2 py-1">
            <div className="h-9 w-44 animate-pulse rounded-lg bg-surface" />
            <div className="h-5 w-32 animate-pulse rounded-lg bg-surface" />
          </div>
        )}
      </section>

      {/* 가격 알림 · 모의 계좌 주문 (국내 종목만) */}
      {meta && krxCode && (
        <div className="mt-3 flex gap-2 px-5">
          <button onClick={() => setAlertOpen(true)} className="flex h-9 flex-1 items-center justify-center gap-1 rounded-full bg-surface text-[13px] font-semibold text-secondary">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0" />
            </svg>
            가격 알림{alertLines.length ? ` ${alertLines.length}` : ""}
          </button>
          <button onClick={() => setOrderSide("buy")} className="h-9 flex-1 rounded-full bg-up-bg text-[13px] font-semibold text-up">
            가상 매수
          </button>
          <button onClick={() => setOrderSide("sell")} className="h-9 flex-1 rounded-full bg-down-bg text-[13px] font-semibold text-down">
            가상 매도
          </button>
        </div>
      )}

      {/* 탭: 차트 / 종목 정보 (국내 종목만) */}
      {krxCode && (
        <div className="mx-5 mt-4 flex rounded-xl bg-surface p-1" role="tablist">
          {(
            [
              ["chart", "차트"],
              ["info", "종목 정보"],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={`h-9 flex-1 rounded-lg text-[14px] font-semibold ${tab === k ? "bg-base text-primary shadow-sm" : "text-tertiary"}`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {tab === "info" && krxCode && <StockInfoTab code={krxCode} mlCard={<MlChartCard base={mlBase} ml={mlGrade} />} />}

      {tab === "chart" && (
        <>
      {/* 주기 선택 칩 */}
      <nav className="mt-4 flex gap-1.5 overflow-x-auto px-5 [scrollbar-width:none]">
        {INTERVAL_ORDER.map((iv) => (
          <button
            key={iv}
            onClick={() => setInterval(iv)}
            className={`h-9 shrink-0 rounded-full px-4 text-[13px] font-semibold ${
              iv === interval ? "bg-fill text-primary" : "text-secondary"
            }`}
          >
            {INTERVAL_SPECS[iv].label}
          </button>
        ))}
      </nav>
      {INTRADAY_NOTE[interval] && (
        <p className="mt-1.5 px-5 text-[12px] text-tertiary">{INTRADAY_NOTE[interval]}</p>
      )}

      {/* 지표 토글 칩 */}
      <nav className="mt-2 flex gap-1.5 overflow-x-auto px-5 [scrollbar-width:none]">
        <button
          onClick={() => setSheetOpen(true)}
          className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-surface px-3.5 text-[12px] font-semibold text-secondary"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
            <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3" />
            <path d="M1.5 14h5M9.5 8h5M17.5 16h5" />
          </svg>
          이평선
        </button>
        {(
          [
            ["boll", "볼린저"],
            ["rsi", "RSI"],
            ["obv", "OBV"],
            ["macd", "MACD"],
            ["disparity", "이격도"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => toggleIndicator(key)}
            className={`h-8 shrink-0 rounded-full px-3.5 text-[12px] font-semibold ${
              settings.indicators[key] ? "bg-accent-bg text-accent" : "bg-surface text-tertiary"
            }`}
          >
            {label}
          </button>
        ))}
        {mlAvailable && (
          <button
            onClick={() => updateSettings({ ...settings, mlOverlay: !settings.mlOverlay })}
            className={`h-8 shrink-0 rounded-full px-3.5 text-[12px] font-semibold ${
              settings.mlOverlay ? "bg-[rgba(139,92,246,0.15)] text-[#8B5CF6]" : "bg-surface text-tertiary"
            }`}
          >
            ML
          </button>
        )}
      </nav>
      {mlOn && <MlChartCard base={mlBase} ml={mlGrade} />}

      {/* 선택한 신호 안내 배너 (신호 카드 탭 → 차트에서 어떤 신호인지 확실하게) */}
      {activeSelectedSignal && meta && (
        <div
          className={`mx-5 mt-2 flex items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 ${
            activeSelectedSignal.direction === "golden" ? "bg-gc-bg" : "bg-dc-bg"
          }`}
        >
          <div className="min-w-0 text-[13px]">
            <span className={`font-bold ${activeSelectedSignal.direction === "golden" ? "text-gc" : "text-dc"}`}>
              📍 {activeSelectedSignal.direction === "golden" ? "골든크로스" : "데드크로스"}
            </span>{" "}
            <span className="text-secondary">
              {formatBarDate(activeSelectedSignal.time, meta.gmtoffset)} ·{" "}
              {crossPhraseShort(activeSelectedSignal.pair, activeSelectedSignal.direction, unitForInterval(interval))}
              {" — 차트에 크게 표시했어요"}
            </span>
          </div>
          <button
            onClick={() => setSelectedSignal(null)}
            aria-label="선택 해제"
            className="-mr-1 shrink-0 p-2 text-tertiary"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
      )}

      {/* 차트 — 데이터 우선: SWR로 유지 중인 캐시가 있으면 갱신 실패에도 차트를 내리지 않는다 */}
      <section className="mt-2">
        {chartState.data ? (
          <div className="relative">
            <StockChart
              key={paneKey}
              candles={chartState.data.candles}
              gmtoffset={chartState.data.meta.gmtoffset}
              currency={chartState.data.meta.currency}
              interval={interval}
              maSeries={maSeries}
              indicators={indicators}
              signals={signals}
              selectedSignal={activeSelectedSignal}
              levels={alertLines}
              apiRef={chartApiRef}
              datasetId={`${symbol}|${interval}`}
              rangeMemoryRef={rangeMemoryRef}
              candleHeight={300}
              initialBars={settings.chartBars}
              mlHint={mlHint}
              shares={chartState.data.meta.shares}
            />
            {chartState.loading && (
              <div className="absolute inset-x-0 top-0 h-0.5 animate-pulse bg-accent" />
            )}
            {chartState.error && !chartState.loading && (
              <div className="mx-5 mt-2 flex items-center justify-between rounded-xl bg-surface px-4 py-2.5 text-[12px] text-secondary">
                <span>최신 데이터를 불러오지 못했어요</span>
                <button onClick={chartState.refetch} className="font-semibold text-accent">
                  다시 시도
                </button>
              </div>
            )}
          </div>
        ) : chartState.error ? (
          <div className="mx-5 flex h-[380px] flex-col items-center justify-center gap-3 rounded-2xl bg-surface">
            <p className="text-[14px] text-secondary">{chartState.error}</p>
            <button
              onClick={chartState.refetch}
              className="h-10 rounded-xl bg-accent px-5 text-[14px] font-semibold text-white"
            >
              다시 시도
            </button>
          </div>
        ) : (
          <div className="mx-5 h-[380px] animate-pulse rounded-2xl bg-surface" />
        )}
      </section>

      {/* 추세 요약 (일봉 기준) */}
      {summary && (
        <section className="mt-5">
          <TrendSummaryCard summary={summary} />
        </section>
      )}

      {/* 신호 기록 */}
      <section className="mt-6 pb-6">
        <h2 className="px-5 text-[15px] font-bold">신호 기록</h2>
        {strategyStats && <StrategyStatsCard stats={strategyStats} />}
        {daily.data && daily.data.candles.length > 0 && (
          <FilterRecommendCard
            symbol={symbol}
            dailyCandles={daily.data.candles}
            maLines={settings.maLines}
            confirmBars={settings.signal.confirmBars}
            globalGapPct={settings.signal.minGapPct}
            overrideGapPct={overrideGapPct}
            onApply={(gap) => {
              setGapOverride(symbol, gap);
              showToast(
                gap == null
                  ? "전체 기본 필터로 되돌렸어요"
                  : `이 종목에 ${gap.toFixed(2)}% 필터를 적용했어요`
              );
            }}
          />
        )}
        {meta && (
          <SignalList
            signals={signals}
            currentPrice={meta.regularMarketPrice}
            currency={meta.currency}
            gmtoffset={meta.gmtoffset}
            unit={unitForInterval(interval)}
            selected={activeSelectedSignal}
            onSelect={onSelectSignal}
          />
        )}
      </section>
        </>
      )}

      {toast && (
        <div className="fixed inset-x-0 bottom-[calc(5rem+var(--guest-h,0px))] z-50 flex justify-center px-5">
          <div className="flex items-center gap-3 rounded-xl bg-elevated px-4 py-3 text-[13px] shadow-lg">
            {toast.message}
            {toast.action && (
              <button onClick={toast.action.onClick} className="font-bold text-accent">
                {toast.action.label}
              </button>
            )}
          </div>
        </div>
      )}

      <MaSettingsSheet
        open={sheetOpen}
        onClose={() => setSheetOpen(false)}
        lines={settings.maLines}
        onChange={(maLines) => updateSettings({ ...settings, maLines })}
      />
      {meta && krxCode && (
        <AlertSheet open={alertOpen} onClose={() => setAlertOpen(false)} symbol={symbol} name={displayName} price={meta.regularMarketPrice} sigma={sigma} />
      )}
      {meta && krxCode && (
        <OrderSheet open={!!orderSide} onClose={() => setOrderSide(null)} side={orderSide ?? "buy"} code={krxCode} name={displayName} price={meta.regularMarketPrice} />
      )}
    </main>
  );
}

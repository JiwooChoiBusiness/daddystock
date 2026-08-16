export interface Candle {
  time: number; // Unix epoch (초), 거래소 시차 미적용 원본
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export type Interval = "1d" | "1wk" | "1mo" | "5m" | "15m" | "60m";

export interface ChartMeta {
  symbol: string;
  name: string;
  currency: string; // "KRW" | "USD" | ...
  exchange: string; // fullExchangeName
  gmtoffset: number; // 거래소 UTC 오프셋(초) — 차트 표시용 시프트
  regularMarketPrice: number;
  regularMarketTime: number; // epoch 초
}

export interface ChartResponse {
  meta: ChartMeta;
  candles: Candle[];
}

export interface SearchResult {
  symbol: string;
  name: string;
  exchange: string; // 표시용 배지: KOSPI, KOSDAQ, NASDAQ, NYSE ...
  type: "EQUITY" | "ETF";
}

/** 지표 시리즈: 입력 캔들과 같은 길이, 워밍업 구간은 null */
export type Series = (number | null)[];

export type MaType = "SMA" | "EMA";

export interface MaConfig {
  id: string;
  period: number;
  type: MaType;
  color: string;
  visible: boolean;
}

export type SignalDirection = "golden" | "dead";

export interface Signal {
  symbol: string;
  type: "ma-cross";
  direction: SignalDirection;
  pair: { fastLabel: string; slowLabel: string }; // "MA5", "MA20"
  barIndex: number;
  time: number; // 교차 봉 epoch 초 (원본, 시프트 미적용)
  price: number; // 교차 봉 close
  pending?: boolean; // 진행 중 봉에서 발생 (미확정)
}

export interface ApiError {
  error: { code: string; message: string };
}

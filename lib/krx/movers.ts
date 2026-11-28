import type { KrxDailyRow, KrxMarket } from "./openapi";

// 연속 상승·하락 종목 선별 + 카카오톡 메시지 생성 (순수 함수 — 테스트 대상)

export interface MoversPrefs {
  enabled: boolean;
  /** N거래일 연속으로 오르거나(전일 대비 +) 내린(전일 대비 -) 종목 */
  streakDays: number;
  markets: { KOSPI: boolean; KOSDAQ: boolean };
}

export const MIN_STREAK = 2;
export const MAX_STREAK = 5;

export const DEFAULT_MOVERS_PREFS: MoversPrefs = {
  enabled: true,
  streakDays: 2,
  markets: { KOSPI: true, KOSDAQ: true },
};

/** 개별주만: 스팩(기업인수목적회사) 제외. ETF·ETN은 애초에 주식 일별매매정보에 없음 */
export function isIndividualStock(row: KrxDailyRow): boolean {
  return !/스팩|SPAC/i.test(row.name);
}

/** 마지막 날 시세 + 연속 기간 누적 등락률 */
export interface StreakRow extends KrxDailyRow {
  streakPct: number;
}

export interface MarketMovers {
  market: KrxMarket;
  up: StreakRow[]; // 누적 등락률 내림차순
  down: StreakRow[]; // 누적 등락률 오름차순 (가장 많이 빠진 것부터)
}

/**
 * days: 거래일별 시세, 오래된 날 → 최근 날 순서. 마지막 streakDays개 날을 본다.
 * 그 모든 날에 등락률이 +면 연속 상승, 모두 -면 연속 하락 (보합 0%는 연속이 끊긴 것으로 봄).
 * 중간에 데이터가 없는 종목(신규상장·거래정지)은 제외.
 */
export function selectMovers(days: KrxDailyRow[][], prefs: MoversPrefs): MarketMovers[] {
  const n = Math.min(Math.max(prefs.streakDays, MIN_STREAK), MAX_STREAK);
  const window = days.slice(-n);
  if (window.length < n) return [];

  const maps = window.map((rows) => new Map(rows.map((r) => [`${r.market}:${r.code}`, r])));
  const latest = window[window.length - 1];

  const out: MarketMovers[] = [];
  for (const market of ["KOSPI", "KOSDAQ"] as const) {
    if (!prefs.markets[market]) continue;
    const up: StreakRow[] = [];
    const down: StreakRow[] = [];
    for (const r of latest) {
      if (r.market !== market || !isIndividualStock(r)) continue;
      const series = maps.map((m) => m.get(`${market}:${r.code}`));
      if (series.some((s) => !s)) continue;
      const pcts = series.map((s) => s!.changePct);
      const streakPct = (pcts.reduce((acc, p) => acc * (1 + p / 100), 1) - 1) * 100;
      if (pcts.every((p) => p > 0)) up.push({ ...r, streakPct });
      else if (pcts.every((p) => p < 0)) down.push({ ...r, streakPct });
    }
    up.sort((a, b) => b.streakPct - a.streakPct);
    down.sort((a, b) => a.streakPct - b.streakPct);
    out.push({ market, up, down });
  }
  return out;
}

const MARKET_LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };

/** "삼성전자 71,900 +1,500 +2.13%" — 종목명 / 현재가(종가) / 등락 / 등락률 (마지막 거래일 기준) */
export function formatMoverLine(r: KrxDailyRow): string {
  const sign = r.change > 0 ? "+" : r.change < 0 ? "-" : "";
  const pctSign = r.changePct > 0 ? "+" : "";
  return `${r.name} ${r.close.toLocaleString("ko-KR")} ${sign}${Math.abs(r.change).toLocaleString("ko-KR")} ${pctSign}${r.changePct.toFixed(2)}%`;
}

/** basDd "YYYYMMDD" → "11/27" */
export function shortDate(basDd: string): string {
  return `${Number(basDd.slice(4, 6))}/${Number(basDd.slice(6, 8))}`;
}

/**
 * 카카오 텍스트 메시지(최대 200자)에 맞춰 요약 생성.
 * 시장별 헤더(연속 상승/하락 개수) + 누적 등락률 큰 순서로 상승·하락을 번갈아 넣다가 200자 직전에 멈춤.
 * 다 못 넣은 종목 수는 "외 N종목"으로 표시 — 전체는 [전체 보기] 버튼의 대시보드 화면에서.
 */
export function buildMoversMessage(basDd: string, movers: MarketMovers[], streakDays: number, limit = 200): string {
  const header = `[${shortDate(basDd)} 국장 ${streakDays}일 연속 상승·하락]`;
  const total = movers.reduce((n, m) => n + m.up.length + m.down.length, 0);
  if (total === 0) return `${header}\n조건에 맞는 종목이 없어요.`;

  const lines: string[] = [header];
  let shown = 0;
  const length = (extra: string[]) => [...lines, ...extra].join("\n").length;
  const footerFor = (remaining: number) => (remaining > 0 ? `외 ${remaining}종목 · 전체 보기` : "");

  for (const m of movers) {
    const marketHeader = `■ ${MARKET_LABEL[m.market]} ▲${m.up.length} ▼${m.down.length}`;
    if (length([marketHeader, footerFor(total - shown)]) > limit) break;
    lines.push(marketHeader);
    const queue: KrxDailyRow[] = [];
    for (let i = 0; i < Math.max(m.up.length, m.down.length); i++) {
      if (m.up[i]) queue.push(m.up[i]);
      if (m.down[i]) queue.push(m.down[i]);
    }
    for (const r of queue) {
      const line = formatMoverLine(r);
      if (length([line, footerFor(total - shown - 1)]) > limit) break;
      lines.push(line);
      shown++;
    }
  }
  const footer = footerFor(total - shown);
  if (footer) lines.push(footer);
  return lines.join("\n");
}

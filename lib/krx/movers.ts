import type { KrxDailyRow, KrxMarket } from "./openapi";

// 전날 급등락 종목 선별 + 카카오톡 메시지 생성 (순수 함수 — 테스트 대상)

export interface MoversPrefs {
  enabled: boolean;
  thresholdPct: number; // 이 % 이상 오르거나 내린 종목 (절댓값)
  markets: { KOSPI: boolean; KOSDAQ: boolean };
}

export const DEFAULT_MOVERS_PREFS: MoversPrefs = {
  enabled: true,
  thresholdPct: 2,
  markets: { KOSPI: true, KOSDAQ: true },
};

/** 개별주만: 스팩(기업인수목적회사) 제외. ETF·ETN은 애초에 주식 일별매매정보에 없음 */
export function isIndividualStock(row: KrxDailyRow): boolean {
  return !/스팩|SPAC/i.test(row.name);
}

export interface MarketMovers {
  market: KrxMarket;
  up: KrxDailyRow[]; // 등락률 내림차순
  down: KrxDailyRow[]; // 등락률 오름차순 (가장 많이 빠진 것부터)
}

export function selectMovers(rows: KrxDailyRow[], prefs: MoversPrefs): MarketMovers[] {
  const out: MarketMovers[] = [];
  for (const market of ["KOSPI", "KOSDAQ"] as const) {
    if (!prefs.markets[market]) continue;
    const pool = rows.filter((r) => r.market === market && isIndividualStock(r));
    out.push({
      market,
      up: pool.filter((r) => r.changePct >= prefs.thresholdPct).sort((a, b) => b.changePct - a.changePct),
      down: pool.filter((r) => r.changePct <= -prefs.thresholdPct).sort((a, b) => a.changePct - b.changePct),
    });
  }
  return out;
}

const MARKET_LABEL: Record<KrxMarket, string> = { KOSPI: "코스피", KOSDAQ: "코스닥" };

/** "삼성전자 71,900 +1,500 +2.13%" — 종목명 / 종가 / 등락 / 등락률 */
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
 * 시장별 헤더(상승/하락 개수) + 등락률 큰 순서로 상승·하락을 번갈아 넣다가 200자를 넘기 직전에 멈춤.
 * 다 못 넣은 종목 수는 "외 N종목"으로 표시 — 전체는 [전체 보기] 버튼의 대시보드 화면에서.
 */
export function buildMoversMessage(basDd: string, movers: MarketMovers[], thresholdPct: number, limit = 200): string {
  const header = `[${shortDate(basDd)} 국장 ±${thresholdPct}% 급등락]`;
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
    // 상승·하락을 번갈아 (큰 것부터) 넣어 한쪽만 채워지는 것을 방지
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

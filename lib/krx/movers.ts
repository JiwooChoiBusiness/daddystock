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
/** '정확히 N일'을 가리려면 N일 앞의 하루가 더 필요 → 화면·알림은 최근 MAX_STREAK+1 거래일을 불러온다 */
export const HISTORY_DAYS = MAX_STREAK + 1;

export const DEFAULT_MOVERS_PREFS: MoversPrefs = {
  enabled: true,
  streakDays: 2,
  markets: { KOSPI: true, KOSDAQ: true },
};

/** 개별주만: 스팩(기업인수목적회사) 제외. ETF·ETN은 애초에 주식 일별매매정보에 없음 */
export function isIndividualStock(row: KrxDailyRow): boolean {
  return !/스팩|SPAC|기업인수목적/i.test(row.name);
}

/** 마지막 날 시세 + 연속 기간 누적 등락률 */
export interface StreakRow extends KrxDailyRow {
  streakPct: number;
  /** 실제로 같은 방향이 이어진 일수 (가진 데이터 범위 안에서, 최소 streakDays) */
  streakLength: number;
}

/** 최근 날부터 거슬러 같은 부호가 몇 일 이어졌는지 */
function countStreak(pcts: (number | undefined)[], sign: 1 | -1): number {
  let n = 0;
  for (let i = pcts.length - 1; i >= 0; i--) {
    const p = pcts[i];
    if (p === undefined || Math.sign(p) !== sign) break;
    n++;
  }
  return n;
}

export interface MarketMovers {
  market: KrxMarket;
  up: StreakRow[]; // 누적 등락률 내림차순
  down: StreakRow[]; // 누적 등락률 오름차순 (가장 많이 빠진 것부터)
}

/**
 * days: 거래일별 시세, 오래된 날 → 최근 날 순서. 정확히 streakDays일 연속 상승(또는 하락)한 종목만.
 * 예: 2일 → 오늘·어제 상승이고 그 전날은 상승이 아님 (3일 이상 이어진 종목은 3일·4일… 쪽에 나옴).
 * 보합 0%는 연속이 끊긴 것으로 봄. 그 전날 데이터가 없으면(가진 데이터가 딱 N일) 확인할 수 없어 포함.
 * 중간에 데이터가 없는 종목(신규상장·거래정지)은 제외.
 */
export function selectMovers(days: KrxDailyRow[][], prefs: MoversPrefs): MarketMovers[] {
  const n = Math.min(Math.max(prefs.streakDays, MIN_STREAK), MAX_STREAK);
  const window = days.slice(-n);
  if (window.length < n) return [];

  const maps = window.map((rows) => new Map(rows.map((r) => [`${r.market}:${r.code}`, r])));
  const allMaps = days.map((rows) => new Map(rows.map((r) => [`${r.market}:${r.code}`, r])));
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
      const history = allMaps.map((m) => m.get(`${market}:${r.code}`)?.changePct);
      if (pcts.every((p) => p > 0)) {
        const streakLength = countStreak(history, 1);
        if (streakLength === n) up.push({ ...r, streakPct, streakLength });
      } else if (pcts.every((p) => p < 0)) {
        const streakLength = countStreak(history, -1);
        if (streakLength === n) down.push({ ...r, streakPct, streakLength });
      }
    }
    // 기본 정렬: 전일(마지막 거래일) 등락률 순 — 같으면 누적 등락률 순
    up.sort((a, b) => b.changePct - a.changePct || b.streakPct - a.streakPct);
    down.sort((a, b) => a.changePct - b.changePct || a.streakPct - b.streakPct);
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

  // 시장별 후보 큐: 상승·하락을 번갈아 (큰 것부터) — 한쪽 방향만 채워지는 것 방지
  const queues = movers.map((m) => {
    const q: KrxDailyRow[] = [];
    for (let i = 0; i < Math.max(m.up.length, m.down.length); i++) {
      if (m.up[i]) q.push(m.up[i]);
      if (m.down[i]) q.push(m.down[i]);
    }
    return q;
  });
  const picked: KrxDailyRow[][] = movers.map(() => []);
  const footerFor = (remaining: number) => (remaining > 0 ? `외 ${remaining}종목 · 전체 보기` : "");
  const render = (sel: KrxDailyRow[][]) => {
    const shown = sel.reduce((n, s) => n + s.length, 0);
    const lines = [header];
    movers.forEach((m, i) => {
      lines.push(`■ ${MARKET_LABEL[m.market]} ▲${m.up.length} ▼${m.down.length}`);
      for (const r of sel[i]) lines.push(formatMoverLine(r));
    });
    const footer = footerFor(total - shown);
    if (footer) lines.push(footer);
    return lines.join("\n");
  };

  // 시장끼리 한 줄씩 번갈아 추가 — 글자 수가 넘치기 직전까지 (코스피가 다 차지하는 것 방지)
  const cursor = movers.map(() => 0);
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (let i = 0; i < movers.length; i++) {
      const next = queues[i][cursor[i]];
      if (!next) continue;
      const trial = picked.map((p, j) => (j === i ? [...p, next] : p));
      if (render(trial).length > limit) {
        cursor[i] = queues[i].length; // 이 시장은 더 못 넣음
        continue;
      }
      picked[i].push(next);
      cursor[i]++;
      progressed = true;
    }
  }
  return render(picked);
}

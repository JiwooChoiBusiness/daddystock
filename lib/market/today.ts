// 홈 '오늘 장' 카드 (순수 함수): 지수, 오른·내린 종목 수(개별주), 외국인·기관 순매수 상위
import type { KrxSnapshot, IndexSnapshot } from "@/lib/krx/snapshot";
import type { FlowSnapshot } from "@/lib/krx/flows";
import { isIndividualStock } from "@/lib/krx/movers";

export interface TodayMarket {
  basDd: string;
  indices: { name: string; close: number; changePct: number }[];
  counts: { up: number; down: number; flat: number };
  foreignTop: { code: string; market: "KOSPI" | "KOSDAQ"; name: string; eok: number }[];
  instTop: { code: string; market: "KOSPI" | "KOSDAQ"; name: string; eok: number }[];
  /** 수급이 저녁 8시(넥스트레이드 마감) 뒤에 받은 확정값인지 */
  flowsFinal: boolean;
}

const squash = (s: string) => s.replace(/\s+/g, "");

export function summarizeToday(prices: KrxSnapshot, flows: FlowSnapshot | null, index: IndexSnapshot | null): TodayMarket {
  const stocks = prices.rows.filter(isIndividualStock);
  const counts = { up: 0, down: 0, flat: 0 };
  for (const r of stocks) {
    if (r.changePct > 0) counts.up++;
    else if (r.changePct < 0) counts.down++;
    else counts.flat++;
  }
  const indices = ["코스피", "코스닥"]
    .map((n) => index?.rows.find((r) => squash(r.name) === n))
    .filter((r): r is NonNullable<typeof r> => !!r)
    .map((r) => ({ name: r.name, close: r.close, changePct: r.changePct }));
  const ok = new Set(stocks.map((r) => `${r.market}:${r.code}`));
  const top = (k: "foreign" | "institution") =>
    (flows?.rows ?? [])
      .filter((r) => ok.has(`${r.market}:${r.code}`) && (r[k]?.[0] ?? 0) > 0)
      .sort((a, b) => (b[k]?.[0] ?? 0) - (a[k]?.[0] ?? 0))
      .slice(0, 3)
      .map((r) => ({ code: r.code, market: r.market, name: r.name, eok: Math.round((r[k]?.[0] ?? 0) / 1e8) }));
  const kstHour = flows ? new Date((flows.savedAt ?? 0) + 9 * 3600_000).getUTCHours() : 0;
  const sameDay = flows ? new Date((flows.savedAt ?? 0) + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "") === flows.basDd : false;
  return {
    basDd: prices.basDd,
    indices,
    counts,
    foreignTop: flows?.basDd === prices.basDd ? top("foreign") : [],
    instTop: flows?.basDd === prices.basDd ? top("institution") : [],
    flowsFinal: !!flows && (!sameDay || kstHour >= 20),
  };
}

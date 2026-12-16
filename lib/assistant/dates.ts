import { countKrxTradingDays } from "@/lib/market/krxCalendar";

const iso = (dd: string) => dd.slice(0, 4) + "-" + dd.slice(4, 6) + "-" + dd.slice(6);

export function completeDates(rows: { basDd: string }[], n: number, end: string) {
  return n > 0 && rows.length === n && rows.at(-1)?.basDd === end &&
    rows.every((r, i) => !i || r.basDd > rows[i - 1].basDd) &&
    countKrxTradingDays(iso(rows[0].basDd), iso(end)) === n;
}

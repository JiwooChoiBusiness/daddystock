import { isIndividualStock } from "@/lib/krx/movers";
import type { FlowSnapshot } from "@/lib/krx/flows";
import type { KrxSnapshot } from "@/lib/krx/snapshot";
import { adjustedCloses } from "./historyConds";

const round = (x: number) => Math.round(x * 100) / 100;
const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;

export function prices(days: KrxSnapshot[], code: string) {
  const rows = days.map(d => d.rows.find(r => r.code === code));
  if (rows.some(r => !r || !(r.close > 0) || !Number.isFinite(r.changePct) || r.changePct <= -100)) return null;
  const returns = rows.slice(1).map(r => r!.changePct);
  const closes = adjustedCloses(rows.map(r => r!.close), rows.map(r => r!.changePct));
  return { returns, closes };
}

export function trend(data: ReturnType<typeof prices>) {
  if (!data) return null;
  const c = data.closes, last = c.at(-1)!;
  return { returnPct: round((last / c[0] - 1) * 100), vsMaPct: round((last / mean(c.slice(1)) - 1) * 100) };
}

export function risk(data: ReturnType<typeof prices>) {
  if (!data) return null;
  const avg = mean(data.returns);
  const variance = data.returns.reduce((s, v) => s + (v - avg) ** 2, 0) / (data.returns.length - 1);
  let peak = 0, mdd = 0;
  for (const close of data.closes) {
    peak = Math.max(peak, close);
    mdd = Math.min(mdd, close / peak - 1);
  }
  return { dailyVolPct: round(Math.sqrt(variance)), maxDrawdownPct: round(mdd * 100) };
}

export function net(days: FlowSnapshot[], code: string) {
  let foreign = 0, institution = 0;
  for (const d of days) {
    const r = d.rows.find(r => r.code === code);
    const f = r?.foreign?.[0], i = r?.institution?.[0];
    if (f == null || i == null || !Number.isFinite(f) || !Number.isFinite(i)) return null;
    foreign += f;
    institution += i;
  }
  return { foreignEok: round(foreign / 1e8), institutionEok: round(institution / 1e8) };
}

export function breadth(day: KrxSnapshot) {
  return (["KOSPI", "KOSDAQ"] as const).map(market => {
    const rows = day.rows.filter(r => r.market === market && isIndividualStock(r) && Number.isFinite(r.changePct));
    const up = rows.filter(r => r.changePct > 0).length;
    return { market, total: rows.length, up, upPct: rows.length ? round(up * 100 / rows.length) : null };
  });
}

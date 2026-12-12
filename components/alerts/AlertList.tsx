"use client";
// 검색 탭 '가격 알림' — 정해 둔 가격 알림을 한곳에: 알림 가격, 지금 가격(실시간), 얼마나 남았는지, 도착한 것. X로 지우기
import Link from "next/link";
import { useChartData } from "@/lib/hooks/useChartData";
import { clearDoneAlerts, removeAlert, useAlerts } from "@/lib/alerts/useAlerts";
import { distancePct, type PriceAlert } from "@/lib/alerts/price";

const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 10) / 10)}%`;
const md = (t: number) => {
  const d = new Date(t + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};

function Row({ a }: { a: PriceAlert }) {
  const { data } = useChartData(a.symbol, "1d");
  const now = data?.meta.regularMarketPrice;
  const left = now ? distancePct(a, now) : null;
  return (
    <li className="flex items-center gap-2 py-3 pl-4 pr-1.5">
      <Link href={`/stock/${a.symbol}`} className="flex min-w-0 flex-1 items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">{a.name}</span>
          <span className="tabular mt-0.5 block text-[12.5px] text-secondary">
            <span className={a.dir === "above" ? "text-up" : "text-down"}>{a.dir === "above" ? "▲" : "▼"}</span> {won(a.price)}원 {a.dir === "above" ? "이상" : "이하"}이 되면
          </span>
        </span>
        <span className="tabular shrink-0 text-right">
          {a.hitAt ? (
            <>
              <span className="block text-[13px] font-bold text-accent">도착</span>
              <span className="block text-[11px] text-tertiary">{md(a.hitAt)}</span>
            </>
          ) : (
            <>
              <span className={`block text-[14px] font-bold ${left == null ? "text-tertiary" : left > 0 ? "text-up" : "text-down"}`}>{left == null ? "…" : `${pct(left)} 남음`}</span>
              <span className="block text-[11px] text-tertiary">{now ? `지금 ${won(now)}` : ""}</span>
            </>
          )}
        </span>
      </Link>
      <button onClick={() => removeAlert(a.id)} aria-label={`${a.name} 알림 지우기`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-tertiary">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </li>
  );
}

export default function AlertList() {
  const items = useAlerts();
  if (!items || items.length === 0) return null; // 정한 게 없으면 칸을 안 보임 (종목 화면 [가격 알림]에서 정함)
  const active = items.filter((a) => !a.hitAt).sort((x, y) => Math.abs(x.price / x.basePrice - 1) - Math.abs(y.price / y.basePrice - 1));
  const done = items.filter((a) => a.hitAt).sort((x, y) => (y.hitAt ?? 0) - (x.hitAt ?? 0));
  return (
    <section className="mt-7">
      <div className="flex items-baseline justify-between">
        <h2 className="text-2xl font-bold">가격 알림</h2>
        <span className="text-[12px] text-tertiary">정한 가격에 닿으면 카톡</span>
      </div>
      <ul className="mt-3 divide-y divide-[var(--border-subtle)] rounded-2xl bg-surface">
        {[...active, ...done].map((a) => (
          <Row key={a.id} a={a} />
        ))}
      </ul>
      {done.length > 1 && (
        <button onClick={() => clearDoneAlerts()} className="mt-2 text-[13px] font-semibold text-tertiary">
          도착한 알림 모두 지우기
        </button>
      )}
    </section>
  );
}

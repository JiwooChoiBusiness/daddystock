"use client";
// 모의 계좌 화면 — 가상 1억으로 사고팔기. 주문은 종목 화면의 [가상 매수]에서, 체결은 다음 개장일 시가, 저녁에 정산
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import BottomSheet from "@/components/ui/BottomSheet";
import OrderSheet from "@/components/paper/OrderSheet";
import type { Account, Holding, SoldItem } from "@/lib/paper/engine";
import { useChartData } from "@/lib/hooks/useChartData";
import HoldingChart, { useHoldingCandles } from "@/components/paper/HoldingChart";
import { ddLabel, orderText, pctText, summary, TRADE_WHY, wonFull, wonShort } from "@/lib/paper/format";

interface Resp {
  account: Account | null;
  free?: number;
  fillDate: string;
}

const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");

/** 내 계좌와 코스피를 같은 출발점(0%)에서 비교하는 선 두 개 */
function EquityChart({ equity }: { equity: Account["equity"] }) {
  if (equity.length < 2) return <p className="py-6 text-center text-[13px] text-tertiary">정산이 이틀 이상 쌓이면 코스피와 비교한 그래프가 나와요</p>;
  const base = equity[0];
  const mine = equity.map((e) => (e[1] / base[1] - 1) * 100);
  const k0 = equity.find((e) => e[2])?.[2] ?? null;
  const kospi = k0 ? equity.map((e) => (e[2] ? (e[2] / k0 - 1) * 100 : null)) : [];
  const all = [...mine, ...kospi.filter((v): v is number => v != null), 0];
  const lo = Math.min(...all);
  const hi = Math.max(...all);
  const pad = Math.max(0.5, (hi - lo) * 0.12);
  const W = 320;
  const H = 120;
  const x = (i: number) => (i / (equity.length - 1)) * W;
  const y = (v: number) => H - ((v - (lo - pad)) / (hi - lo + 2 * pad)) * H;
  const path = (vs: (number | null)[]) =>
    vs
      .map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`))
      .filter(Boolean)
      .map((p, i) => `${i ? "L" : "M"}${p}`)
      .join(" ");
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full" preserveAspectRatio="none" aria-label="자산 곡선">
        <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="var(--chart-grid)" strokeDasharray="3 3" />
        {kospi.length > 0 && <path d={path(kospi)} fill="none" stroke="var(--text-tertiary)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />}
        <path d={path(mine)} fill="none" stroke="var(--accent)" strokeWidth="2.2" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-1 flex justify-between text-[11.5px] text-tertiary">
        <span>{ddLabel(base[0])}</span>
        <span>
          <span className="text-accent">━ 내 계좌 {pctText(mine.at(-1)!)}</span>
          {kospi.length > 0 && kospi.at(-1) != null && <span className="ml-2">━ 코스피 {pctText(kospi.at(-1)!)}</span>}
        </span>
        <span>{ddLabel(equity.at(-1)![0])}</span>
      </div>
    </div>
  );
}

export default function PaperAccount() {
  const [data, setData] = useState<Resp | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<Holding | null>(null);
  const [stops, setStops] = useState<Holding | null>(null);
  const [selling, setSelling] = useState<Holding | null>(null);
  const [tradesShown, setTradesShown] = useState(10);
  const [list, setList] = useState<"hold" | "sold">("hold");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/paper", { cache: "no-store" });
      const b = await r.json();
      if (!r.ok) throw new Error(b.error?.message ?? "불러오지 못했어요");
      setData(b);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, []);
  useEffect(() => {
    let alive = true;
    fetch("/api/paper", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error?.message ?? "불러오지 못했어요");
        return b as Resp;
      })
      .then((b) => alive && setData(b))
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, []);

  const candleMap = useHoldingCandles([...new Set([...(data?.account?.holdings ?? []), ...(data?.account?.sold ?? [])].map((x) => x.code))]); // 보유·판 종목 미니 봉

  async function reset() {
    if (data?.account && !confirm("처음부터 다시 시작할까요? 보유 종목·주문·거래 내역이 모두 지워지고 가상 1억으로 돌아가요.")) return;
    setBusy(true);
    try {
      const r = await fetch("/api/paper", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reset" }) });
      setData(await r.json());
    } finally {
      setBusy(false);
    }
  }
  async function removeSold(code: string) {
    // 바로 목록에서 빼고, 실패하면 다시 불러옴
    setData((d) => (d?.account ? { ...d, account: { ...d.account, sold: (d.account.sold ?? []).filter((x) => x.code !== code) } } : d));
    const r = await fetch(`/api/paper/sold?code=${encodeURIComponent(code)}`, { method: "DELETE" });
    if (!r.ok) await load();
  }
  async function cancel(id: string) {
    const r = await fetch(`/api/paper/order?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    const b = await r.json().catch(() => ({}));
    if (r.ok) await load();
    else setErr(b.error?.message ?? "취소하지 못했어요");
  }

  if (err && !data) return <p className="px-5 pt-10 text-center text-[14px] text-down">{err}</p>;
  if (!data) return <p className="px-5 pt-10 text-center text-[14px] text-tertiary">불러오는 중…</p>;
  const a = data.account;

  if (!a)
    return (
      <div className="px-5 pt-6">
        <div className="rounded-2xl bg-surface p-5">
          <p className="text-[16px] font-bold">가상 1억으로 시작해요</p>
          <ul className="mt-2 space-y-1 text-[14px] text-secondary">
            <li>· 종목 화면의 [가상 매수]로 주문해요</li>
            <li>· 다음 거래일 시가에 사고, 그날 저녁에 실제 시세로 정산해요</li>
            <li>· 자동 손절·익절도 걸 수 있어요 (장중 고가·저가로 판정)</li>
            <li>· 실제 돈은 오가지 않아요</li>
          </ul>
          <button onClick={reset} disabled={busy} className="mt-4 h-12 w-full rounded-xl bg-accent text-[15px] font-bold text-white disabled:opacity-50">
            모의 계좌 시작하기
          </button>
        </div>
      </div>
    );

  const s = summary(a);
  const pending = a.orders.filter((o) => o.status === "pending");
  const finished = a.orders.filter((o) => o.status === "rejected").slice(0, 3);
  return (
    <div className="px-5 pb-28 pt-4">
      {/* 요약 */}
      <section className="rounded-2xl bg-surface p-5">
        <div className="text-[12.5px] text-tertiary">총 평가금액 · {ddLabel(a.settled)} 종가 기준</div>
        <div className="tabular mt-1 text-[28px] font-bold leading-tight">{wonShort(s.total)}</div>
        <div className={`tabular mt-0.5 text-[15px] font-semibold ${tone(s.pnl)}`}>
          {s.pnl >= 0 ? "+" : "−"}
          {wonShort(Math.abs(s.pnl))} ({pctText(s.ret)})
        </div>
        <div className="tabular mt-3 grid grid-cols-2 gap-2 text-[13px]">
          <div className="rounded-xl bg-base p-3">
            <div className="text-tertiary">현금</div>
            <div className="mt-0.5 font-semibold">{wonShort(a.cash)}</div>
            {data.free != null && data.free < a.cash && <div className="text-[11.5px] text-tertiary">주문 가능 {wonShort(data.free)}</div>}
          </div>
          <div className="rounded-xl bg-base p-3">
            <div className="text-tertiary">주식</div>
            <div className="mt-0.5 font-semibold">{wonShort(s.holdings)}</div>
            <div className="text-[11.5px] text-tertiary">{a.holdings.length}종목</div>
          </div>
        </div>
        <div className="mt-4">
          <EquityChart equity={a.equity} />
        </div>
      </section>

      {/* 보유 종목 / 판 종목 */}
      <section className="mt-6">
        <div className="flex rounded-xl bg-surface p-1" role="tablist">
          {(
            [
              ["hold", `보유 종목 ${a.holdings.length}`],
              ["sold", `판 종목 ${(a.sold ?? []).length}`],
            ] as const
          ).map(([k, label]) => (
            <button key={k} role="tab" aria-selected={list === k} onClick={() => setList(k)} className={`h-9 flex-1 rounded-lg text-[14px] font-semibold ${list === k ? "bg-base text-primary shadow-sm" : "text-tertiary"}`}>
              {label}
            </button>
          ))}
        </div>
        {list === "hold" ? (
          a.holdings.length === 0 ? (
            <p className="mt-2 rounded-2xl bg-surface p-4 text-[13.5px] text-secondary">
              아직 없어요. 종목 화면에서 <span className="font-semibold">[가상 매수]</span>를 눌러 보세요.
            </p>
          ) : (
            <ul className="mt-2 divide-y divide-[var(--border-subtle)] rounded-2xl bg-surface">
              {a.holdings.map((h) => {
                const value = h.qty * h.lastClose;
                const pnl = value - h.qty * h.avg;
                const pct = (h.lastClose / h.avg - 1) * 100;
                return (
                  <li key={h.code}>
                    <button onClick={() => setPick(h)} className="flex w-full items-center gap-3 p-4 text-left">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-semibold">{h.name}</span>
                        <span className="tabular mt-0.5 block text-[12px] text-tertiary">
                          {h.qty.toLocaleString("ko-KR")}주 · 평균 {Math.round(h.avg).toLocaleString("ko-KR")} → {h.lastClose.toLocaleString("ko-KR")}
                          {(h.sl || h.tp) && (
                            <span className="ml-1">
                              · {h.sl ? `손절 −${h.sl}%` : ""}
                              {h.sl && h.tp ? " " : ""}
                              {h.tp ? `익절 +${h.tp}%` : ""}
                            </span>
                          )}
                        </span>
                      </span>
                      <HoldingChart bars={candleMap.get(h.code)} at={h.since} line={h.avg} label="산 뒤 흐름" />
                      <span className="tabular shrink-0 text-right">
                        <span className="block text-[14px] font-semibold">{wonShort(value)}</span>
                        <span className={`block text-[12.5px] font-semibold ${tone(pnl)}`}>{pctText(pct)}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )
        ) : (a.sold ?? []).length === 0 ? (
          <p className="mt-2 rounded-2xl bg-surface p-4 text-[13.5px] text-secondary">아직 판 종목이 없어요. 팔고 나면 그 뒤로 얼마나 오르고 내렸는지 여기서 볼 수 있어요.</p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--border-subtle)] rounded-2xl bg-surface">
            {(a.sold ?? []).map((x) => (
              <SoldRow key={x.code} item={x} bars={candleMap.get(x.code)} onRemove={() => removeSold(x.code)} />
            ))}
          </ul>
        )}
      </section>

      {/* 대기 주문 */}
      {(pending.length > 0 || finished.length > 0) && (
        <section className="mt-6">
          <h2 className="text-[15px] font-bold">체결 대기</h2>
          <ul className="mt-2 divide-y divide-[var(--border-subtle)] rounded-2xl bg-surface text-[13.5px]">
            {pending.map((o) => (
              <li key={o.id} className="flex items-center gap-3 p-4">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">
                    <span className={o.side === "buy" ? "text-up" : "text-down"}>{o.side === "buy" ? "사기" : "팔기"}</span> {o.name}
                  </span>
                  <span className="mt-0.5 block text-[12px] text-tertiary">
                    {orderText(o)} · {ddLabel(o.dd)} 시가{o.note ? ` · ${o.note}` : ""}
                  </span>
                </span>
                <button onClick={() => cancel(o.id)} className="h-8 shrink-0 rounded-full bg-base px-3 text-[12.5px] font-semibold text-secondary">
                  취소
                </button>
              </li>
            ))}
            {finished.map((o) => (
              <li key={o.id} className="p-4 text-[12.5px] text-tertiary">
                {o.name} {orderText(o)} — 체결 안 됨: {o.note}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* 거래 내역 */}
      <section className="mt-6">
        <h2 className="text-[15px] font-bold">거래 내역</h2>
        {a.trades.length === 0 ? (
          <p className="mt-2 text-[13px] text-tertiary">아직 체결된 거래가 없어요. 주문은 체결일 저녁에 정산돼요.</p>
        ) : (
          <ul className="mt-2 divide-y divide-[var(--border-subtle)] rounded-2xl bg-surface text-[13.5px]">
            {a.trades.slice(0, tradesShown).map((t) => (
              <li key={t.id} className="flex items-center gap-3 p-4">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">
                    <span className={t.side === "buy" ? "text-up" : "text-down"}>{t.side === "buy" ? "샀어요" : "팔았어요"}</span> {t.name}
                    {TRADE_WHY[t.why] && <span className="ml-1 text-[12px] font-normal text-tertiary">({TRADE_WHY[t.why]})</span>}
                  </span>
                  <span className="tabular mt-0.5 block text-[12px] text-tertiary">
                    {ddLabel(t.dd)} · {t.qty.toLocaleString("ko-KR")}주 × {t.price.toLocaleString("ko-KR")}원
                  </span>
                </span>
                {t.pnl != null && (
                  <span className={`tabular shrink-0 text-right text-[13px] font-semibold ${tone(t.pnl)}`}>
                    {t.pnl >= 0 ? "+" : "−"}
                    {wonShort(Math.abs(t.pnl))}
                    <span className="block text-[11.5px]">{pctText(t.pnlPct ?? 0)}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {a.trades.length > tradesShown && (
          <button onClick={() => setTradesShown((n) => n + 20)} className="mt-2 text-[13px] font-semibold text-accent">
            더 보기
          </button>
        )}
      </section>

      <p className="mt-6 text-[12px] leading-relaxed text-tertiary">
        주문은 다음 거래일 시가에 체결돼요(09시 전에 넣으면 그날). 수수료·세금은 왕복 0.25%로 계산해요. 실제 돈은 오가지 않아요.
      </p>
      <button onClick={reset} disabled={busy} className="mt-3 text-[13px] font-semibold text-tertiary underline">
        처음부터 다시 시작
      </button>

      {/* 보유 종목 눌렀을 때 */}
      <BottomSheet open={!!pick} onClose={() => setPick(null)} title={pick?.name}>
        {pick && (
          <div className="grid gap-2 px-5 pb-2 pt-1">
            <Link href={`/stock/${pick.code}.${pick.market === "KOSDAQ" ? "KQ" : "KS"}`} className="flex h-12 items-center justify-center rounded-xl bg-surface text-[15px] font-semibold">
              종목 화면 보기
            </Link>
            <button
              onClick={() => {
                setStops(pick);
                setPick(null);
              }}
              className="h-12 rounded-xl bg-surface text-[15px] font-semibold"
            >
              자동 손절·익절 정하기
            </button>
            <button
              onClick={() => {
                setSelling(pick);
                setPick(null);
              }}
              className="h-12 rounded-xl bg-down text-[15px] font-bold text-white"
            >
              가상으로 팔기
            </button>
          </div>
        )}
      </BottomSheet>
      <StopsSheet holding={stops} onClose={() => setStops(null)} onSaved={load} />
      {selling && (
        <OrderSheet
          open
          onClose={() => {
            setSelling(null);
            void load();
          }}
          side="sell"
          code={selling.code}
          name={selling.name}
          price={selling.lastClose}
        />
      )}
      {err && <p className="mt-3 text-[13px] text-down">{err}</p>}
    </div>
  );
}

/** 판 종목 한 줄: 마지막으로 판 날·값, 그 뒤 지금 가격까지 몇 % (지금 가격은 종목 화면과 같은 실시간 값) */
function SoldRow({ item, bars, onRemove }: { item: SoldItem; bars: Parameters<typeof HoldingChart>[0]["bars"]; onRemove: () => void }) {
  const symbol = `${item.code}.${item.market === "KOSDAQ" ? "KQ" : "KS"}`;
  const { data } = useChartData(symbol, "1d");
  const now = data?.meta.regularMarketPrice;
  const after = now ? (now / item.price - 1) * 100 : null;
  return (
    <li className="flex items-center gap-2 py-3 pl-4 pr-2">
      <Link href={`/stock/${symbol}`} className="flex min-w-0 flex-1 items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold">{item.name}</span>
          <span className="tabular mt-0.5 block text-[12px] text-tertiary">
            {ddLabel(item.dd)} 팖{TRADE_WHY[item.why] ? `(${TRADE_WHY[item.why]})` : ""} · {item.price.toLocaleString("ko-KR")}원 · 수익 <span className={tone(item.pnl)}>{pctText(item.pnlPct)}</span>
          </span>
        </span>
        <HoldingChart bars={bars} at={item.dd} line={item.price} label="판 뒤 흐름" />
        <span className="tabular shrink-0 text-right">
          <span className="block text-[11px] text-tertiary">판 뒤</span>
          <span className={`block text-[14px] font-bold ${after == null ? "text-tertiary" : tone(after)}`}>{after == null ? "…" : pctText(after)}</span>
          <span className="block text-[11px] text-tertiary">{now ? `지금 ${Math.round(now).toLocaleString("ko-KR")}` : ""}</span>
        </span>
      </Link>
      <button onClick={onRemove} aria-label={`${item.name} 목록에서 지우기`} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-tertiary">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M18 6 6 18" />
        </svg>
      </button>
    </li>
  );
}

function StopsSheet({ holding, onClose, onSaved }: { holding: Holding | null; onClose: () => void; onSaved: () => void }) {
  return (
    <BottomSheet open={!!holding} onClose={onClose} title="자동 손절·익절">
      {holding && <StopsForm key={holding.code} holding={holding} onClose={onClose} onSaved={onSaved} />}
    </BottomSheet>
  );
}

function StopsForm({ holding, onClose, onSaved }: { holding: Holding; onClose: () => void; onSaved: () => void }) {
  const [sl, setSl] = useState(holding.sl ? String(holding.sl) : "");
  const [tp, setTp] = useState(holding.tp ? String(holding.tp) : "");
  const [err, setErr] = useState<string | null>(null);
  const n = (v: string) => (v.trim() && Number(v) > 0 ? Number(v) : null);
  async function save() {
    const r = await fetch("/api/paper/holding", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: holding.code, sl: n(sl), tp: n(tp) }) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) return setErr(b.error?.message ?? "저장하지 못했어요");
    onSaved();
    onClose();
  }
  const slP = n(sl) ? Math.round(holding.avg * (1 - n(sl)! / 100)) : null;
  const tpP = n(tp) ? Math.round(holding.avg * (1 + n(tp)! / 100)) : null;
  return (
    <div className="px-5 pb-2 pt-1 text-[14px]">
      <p className="text-[13px] text-secondary">
        {holding.name} · 평균 단가 {wonFull(holding.avg)}. 저녁 정산 때 그날 장중 고가·저가로 판정해요. 비우면 안 해요.
      </p>
      <label className="mt-3 flex h-11 items-center gap-2 rounded-xl bg-surface px-3">
        <span className="w-14 text-secondary">손절 −</span>
        <input inputMode="decimal" value={sl} onChange={(e) => setSl(e.target.value)} placeholder="예: 5" className="tabular min-w-0 flex-1 bg-transparent outline-none" />
        <span className="text-tertiary">%{slP ? ` (${slP.toLocaleString("ko-KR")}원)` : ""}</span>
      </label>
      <label className="mt-2 flex h-11 items-center gap-2 rounded-xl bg-surface px-3">
        <span className="w-14 text-secondary">익절 +</span>
        <input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} placeholder="예: 10" className="tabular min-w-0 flex-1 bg-transparent outline-none" />
        <span className="text-tertiary">%{tpP ? ` (${tpP.toLocaleString("ko-KR")}원)` : ""}</span>
      </label>
      {err && <p className="mt-2 text-[13px] text-down">{err}</p>}
      <button onClick={save} className="mt-4 h-12 w-full rounded-xl bg-accent text-[15px] font-bold text-white">
        저장
      </button>
    </div>
  );
}

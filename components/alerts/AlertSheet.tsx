"use client";
// 종목 화면 [가격 알림] — 정한 가격에 닿으면 바로 카톡 (장중 5분마다 확인, 저녁에 한 번 더). 지금 가격보다 높으면 '이상', 낮으면 '이하'
import { useState } from "react";
import BottomSheet from "@/components/ui/BottomSheet";
import { addAlert, removeAlert, useAlerts } from "@/lib/alerts/useAlerts";
import { distancePct } from "@/lib/alerts/price";
import { krxTick, touchOdds, type TouchTable } from "@/lib/ml/touch";
import touchJson from "@/lib/ml/touch.json";

interface Props {
  open: boolean;
  onClose: () => void;
  symbol: string;
  name: string;
  price: number; // 지금 가격
  sigma: number | null; // 최근 20일 일간 수익률 표준편차 (닿을 확률용)
}

const CHIPS = [10, 5, 3, -3, -5, -10];
const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const pct = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 10) / 10)}%`;
const md = (t: number) => {
  const d = new Date(t + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
};
/** 호가 단위로 맞춤 */
const tickRound = (v: number) => {
  const t = krxTick(v);
  return Math.round(v / t) * t;
};

export default function AlertSheet(props: Props) {
  return (
    <BottomSheet open={props.open} onClose={props.onClose} title="가격 알림">
      {props.open && <AlertForm key={props.symbol} {...props} />}
    </BottomSheet>
  );
}

function AlertForm({ symbol, name, price, sigma }: Props) {
  const all = useAlerts();
  const mine = (all ?? []).filter((a) => a.symbol === symbol);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const target = Number(text.replace(/[^0-9]/g, ""));
  const valid = target > 0 && target !== Math.round(price);
  const up = target > price;
  const odds = valid && sigma ? touchOdds(touchJson as unknown as TouchTable, price, sigma, up ? target : undefined, up ? undefined : target) : null;
  const touch = odds ? (up ? odds.targetTouch : odds.stopTouch) : undefined;

  async function save() {
    setErr(null);
    setBusy(true);
    try {
      await addAlert({ symbol, name, price: target, basePrice: price });
      setDone(`${won(target)}원 ${up ? "이상이" : "이하가"} 되면 카톡으로 알려드려요`);
      setText("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="px-5 pb-2 pt-1 text-[14px]">
      <div className="flex items-baseline justify-between">
        <span className="font-semibold">{name}</span>
        <span className="tabular text-secondary">지금 {won(price)}원</span>
      </div>
      <label className="mt-3 flex h-12 items-center gap-2 rounded-xl bg-surface px-3">
        <input inputMode="numeric" value={text} onChange={(e) => {
            setText(e.target.value);
            setDone(null);
          }} placeholder="알림 받을 가격" className="tabular min-w-0 flex-1 bg-transparent text-[16px] outline-none" />
        <span className="text-tertiary">원</span>
      </label>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {CHIPS.map((c) => (
          <button key={c} onClick={() => {
              setText(String(tickRound(price * (1 + c / 100))));
              setDone(null);
            }} className={`h-8 rounded-full px-3 text-[12.5px] font-semibold ${c > 0 ? "bg-up-bg text-up" : "bg-down-bg text-down"}`}>
            {c > 0 ? `+${c}%` : `−${-c}%`}
          </button>
        ))}
      </div>
      <p className="tabular mt-2 min-h-[1.25rem] text-[12.5px] text-secondary">
        {valid ? (
          <>
            지금보다 <span className={up ? "text-up" : "text-down"}>{pct(distancePct({ price: target }, price))}</span> · {won(target)}원 {up ? "이상이" : "이하가"} 되면 알려드려요
            {touch != null && <span className="text-tertiary"> · 최근 흐름으로는 5거래일 안에 닿을 확률 약 {Math.round(touch * 100)}%</span>}
          </>
        ) : target > 0 ? (
          "지금 가격과 다른 가격으로 정해 주세요"
        ) : (
          "가격을 적거나 위 버튼으로 골라 주세요"
        )}
      </p>
      {err && <p className="mt-1 text-[13px] text-down">{err}</p>}
      {done && <p className="mt-1 text-[13px] text-accent">{done}</p>}
      <button onClick={save} disabled={!valid || busy} className="mt-3 h-12 w-full rounded-xl bg-accent text-[15px] font-bold text-white disabled:opacity-40">
        {busy ? "정하는 중…" : "알림 정하기"}
      </button>

      {mine.length > 0 && (
        <div className="mt-5">
          <div className="text-[13px] font-semibold text-secondary">이 종목 알림</div>
          <ul className="mt-1.5 divide-y divide-[var(--border-subtle)] rounded-xl bg-surface">
            {mine.map((a) => (
              <li key={a.id} className="flex items-center gap-2 py-2.5 pl-3 pr-1.5">
                <span className="tabular min-w-0 flex-1 text-[13.5px]">
                  <span className={a.dir === "above" ? "text-up" : "text-down"}>{a.dir === "above" ? "▲" : "▼"}</span> {won(a.price)}원 {a.dir === "above" ? "이상" : "이하"}
                  <span className="ml-1.5 text-[12px] text-tertiary">{a.hitAt ? `도착 ${md(a.hitAt)}` : `지금보다 ${pct(distancePct(a, price))}`}</span>
                </span>
                <button onClick={() => removeAlert(a.id)} aria-label="알림 지우기" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-tertiary">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                    <path d="M6 6l12 12M18 6 6 18" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-4 text-[12px] leading-relaxed text-tertiary">
        장중에 5분마다 확인해서 정한 가격에 닿으면 카톡으로 바로 보내요(몇 분 늦을 수 있어요). 한 번 닿으면 끝나고 &lsquo;도착&rsquo;으로 남아요. 모아 보기는 검색 탭에 있어요.
      </p>
    </div>
  );
}

"use client";
// 종목 화면의 [가상 매수] [가상 매도] — 모의 계좌 주문 넣기. 체결은 다음 개장일 시가(09시 전 주문이면 그날), 저녁에 정산
// 같은 종목·같은 쪽 대기 주문이 이미 있으면 위에 알리고 버튼을 '그래도 하나 더'로 (2026-12-14 아버지가 한화오션을 1분 사이 두 번 주문)
import { useEffect, useState } from "react";
import Link from "next/link";
import BottomSheet from "@/components/ui/BottomSheet";
import { BUY_FEE, type Account } from "@/lib/paper/engine";
import { ddLabel, wonFull, wonShort } from "@/lib/paper/format";

interface Props {
  open: boolean;
  onClose: () => void;
  side: "buy" | "sell";
  code: string;
  name: string;
  price: number; // 지금 가격 (어림용)
  onDone?: (account: Account) => void;
}

interface PaperResp {
  account: Account | null;
  free?: number;
  fillDate: string;
}

const AMOUNTS = [1_000_000, 3_000_000, 5_000_000, 10_000_000];
const SL = [null, 3, 5, 10] as const;
const TP = [null, 5, 10, 20] as const;

export default function OrderSheet(props: Props) {
  return (
    <BottomSheet open={props.open} onClose={props.onClose} title={props.side === "buy" ? "가상 매수" : "가상 매도"}>
      {props.open && <OrderForm key={`${props.side}${props.code}`} {...props} />}
    </BottomSheet>
  );
}

function OrderForm({ side, code, name, price, onClose, onDone }: Props) {
  const [info, setInfo] = useState<PaperResp | null>(null);
  const [mode, setMode] = useState<"amount" | "qty">("amount");
  const [amount, setAmount] = useState(3_000_000);
  const [amountText, setAmountText] = useState("");
  const [qtyText, setQtyText] = useState("");
  const [all, setAll] = useState(true);
  const [sl, setSl] = useState<number | null>(null);
  const [tp, setTp] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/paper", { cache: "no-store" })
      .then((r) => r.json())
      .then((b: PaperResp) => alive && setInfo(b))
      .catch(() => alive && setInfo({ account: null, fillDate: "" }));
    return () => {
      alive = false;
    };
  }, []);

  const held = info?.account?.holdings.find((h) => h.code === code);
  const same = (info?.account?.orders ?? []).filter((o) => o.status === "pending" && o.code === code && o.side === side);
  const free = info?.account ? (info.free ?? info.account.cash) : 100_000_000;
  const typedAmount = Number(amountText.replace(/[^0-9]/g, "")) * 10_000; // 만원 단위
  const useAmount = amountText ? typedAmount : amount;
  const qty = Math.floor(Number(qtyText.replace(/[^0-9]/g, "")));
  const estQty = mode === "amount" ? Math.floor(useAmount / (price * (1 + BUY_FEE))) : qty;
  const fill = info?.fillDate ? ddLabel(info.fillDate) : "";

  async function submit() {
    setErr(null);
    const body =
      side === "buy"
        ? { side, code, ...(mode === "amount" ? { amount: useAmount } : { qty }), ...(sl ? { sl } : {}), ...(tp ? { tp } : {}) }
        : { side, code, ...(all ? { all: true } : { qty }) };
    setBusy(true);
    try {
      const r = await fetch("/api/paper/order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error?.message ?? "주문하지 못했어요");
      setDone(`${fill} 시가에 ${side === "buy" ? "사요" : "팔아요"}. 그날 저녁에 체결돼요.`);
      onDone?.(b.account);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!info) return <p className="px-5 py-6 text-center text-[14px] text-tertiary">불러오는 중…</p>;
  if (done)
    return (
      <div className="px-5 pb-2 pt-1">
        <p className="text-[15px] font-semibold">주문을 넣었어요</p>
        <p className="mt-1 text-[14px] text-secondary">{done}</p>
        <div className="mt-4 flex gap-2">
          <Link href="/paper" className="flex h-11 flex-1 items-center justify-center rounded-xl bg-surface text-[14px] font-semibold">
            모의 계좌 보기
          </Link>
          <button onClick={onClose} className="h-11 flex-1 rounded-xl bg-accent text-[14px] font-semibold text-white">
            닫기
          </button>
        </div>
      </div>
    );

  const chip = (on: boolean) => `h-9 rounded-full px-3.5 text-[13px] font-semibold ${on ? "bg-accent text-white" : "bg-surface text-secondary"}`;
  return (
    <div className="px-5 pb-2 pt-1 text-[14px]">
      <div className="flex items-baseline justify-between">
        <span className="font-semibold">{name}</span>
        <span className="tabular text-secondary">지금 {price.toLocaleString("ko-KR")}원</span>
      </div>
      <p className="mt-1 text-[12.5px] text-tertiary">
        {fill} 시가에 체결돼요 (실제 돈이 아니에요). {info.account ? `주문 가능 ${wonShort(free)}` : "처음 주문하면 가상 1억 계좌가 만들어져요"}
      </p>

      {side === "buy" ? (
        <>
          <div className="mt-4 flex rounded-xl bg-surface p-1">
            {(["amount", "qty"] as const).map((m) => (
              <button key={m} onClick={() => setMode(m)} className={`h-8 flex-1 rounded-lg text-[13px] font-semibold ${mode === m ? "bg-base shadow-sm" : "text-tertiary"}`}>
                {m === "amount" ? "금액으로" : "주수로"}
              </button>
            ))}
          </div>
          {mode === "amount" ? (
            <>
              <div className="mt-3 flex flex-wrap gap-2">
                {AMOUNTS.map((v) => (
                  <button
                    key={v}
                    onClick={() => {
                      setAmount(v);
                      setAmountText("");
                    }}
                    className={chip(!amountText && amount === v)}
                  >
                    {wonShort(v)}
                  </button>
                ))}
              </div>
              <label className="mt-3 flex h-11 items-center gap-2 rounded-xl bg-surface px-3">
                <input inputMode="numeric" value={amountText} onChange={(e) => setAmountText(e.target.value)} placeholder="직접 입력" className="tabular min-w-0 flex-1 bg-transparent outline-none" />
                <span className="text-tertiary">만원</span>
              </label>
            </>
          ) : (
            <label className="mt-3 flex h-11 items-center gap-2 rounded-xl bg-surface px-3">
              <input inputMode="numeric" value={qtyText} onChange={(e) => setQtyText(e.target.value)} placeholder="몇 주" className="tabular min-w-0 flex-1 bg-transparent outline-none" />
              <span className="text-tertiary">주</span>
            </label>
          )}
          <p className="tabular mt-2 text-[12.5px] text-secondary">
            {estQty > 0 ? `약 ${estQty.toLocaleString("ko-KR")}주 · ${wonFull(estQty * price)} (지금 가격 기준, 시가에 따라 달라져요)` : "1주 값보다 커야 해요"}
          </p>

          <div className="mt-4 text-[13px] font-semibold text-secondary">자동 손절 (산 값보다 떨어지면 팔기)</div>
          <div className="mt-1.5 flex gap-2">
            {SL.map((v) => (
              <button key={String(v)} onClick={() => setSl(v)} className={chip(sl === v)}>
                {v ? `−${v}%` : "안 함"}
              </button>
            ))}
          </div>
          <div className="mt-3 text-[13px] font-semibold text-secondary">자동 익절 (오르면 팔기)</div>
          <div className="mt-1.5 flex gap-2">
            {TP.map((v) => (
              <button key={String(v)} onClick={() => setTp(v)} className={chip(tp === v)}>
                {v ? `+${v}%` : "안 함"}
              </button>
            ))}
          </div>
        </>
      ) : held ? (
        <>
          <p className="tabular mt-4 text-[13px] text-secondary">
            갖고 있는 주식 {held.qty.toLocaleString("ko-KR")}주 · 평균 {Math.round(held.avg).toLocaleString("ko-KR")}원
          </p>
          <div className="mt-2 flex gap-2">
            <button onClick={() => setAll(true)} className={chip(all)}>
              전부
            </button>
            <button onClick={() => setAll(false)} className={chip(!all)}>
              일부
            </button>
          </div>
          {!all && (
            <label className="mt-3 flex h-11 items-center gap-2 rounded-xl bg-surface px-3">
              <input inputMode="numeric" value={qtyText} onChange={(e) => setQtyText(e.target.value)} placeholder={`최대 ${held.qty}`} className="tabular min-w-0 flex-1 bg-transparent outline-none" />
              <span className="text-tertiary">주</span>
            </label>
          )}
        </>
      ) : (
        <p className="mt-4 text-secondary">모의 계좌에 이 종목이 없어요.</p>
      )}

      {same.length > 0 && (
        <div className="mt-4 rounded-xl bg-accent-bg px-3.5 py-3 text-[13px]">
          <p className="font-semibold text-primary">이미 {side === "buy" ? "사기" : "팔기"} 주문이 있어요</p>
          <ul className="tabular mt-1 space-y-0.5 text-secondary">
            {same.map((o) => (
              <li key={o.id}>
                · {o.qty ? `${o.qty.toLocaleString("ko-KR")}주` : o.amount ? wonShort(o.amount) : "전부"} — {ddLabel(o.dd)} 시가
              </li>
            ))}
          </ul>
          <p className="mt-1 text-tertiary">
            또 넣으면 따로 하나 더 체결돼요. 바꾸려면{" "}
            <Link href="/paper" className="font-semibold text-accent">
              모의 계좌
            </Link>
            에서 취소해 주세요.
          </p>
        </div>
      )}
      {err && <p className="mt-3 text-[13px] text-down">{err}</p>}
      {(side === "buy" || held) && (
        <button
          onClick={submit}
          disabled={busy || (side === "buy" ? estQty < 1 : !all && !(qty > 0))}
          className={`mt-5 h-12 w-full rounded-xl text-[15px] font-bold text-white disabled:opacity-40 ${side === "buy" ? "bg-up" : "bg-down"}`}
        >
          {busy ? "주문 넣는 중…" : same.length > 0 ? (side === "buy" ? "그래도 하나 더 사기" : "그래도 하나 더 팔기") : side === "buy" ? "가상으로 사기" : "가상으로 팔기"}
        </button>
      )}
    </div>
  );
}

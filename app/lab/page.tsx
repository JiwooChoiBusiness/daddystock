"use client";
// 실험실 — 내 전략 목록. 전략은 대화로 만들고, 종목에 입혀 보거나 여러 종목에 한꺼번에 돌림
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { describeSrc } from "@/lib/lab/formula";
import type { LabIndexItem } from "@/lib/lab/store";
import StockPicker, { type PickedStock } from "@/components/lab/StockPicker";

const sign = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("ko-KR", { maximumFractionDigits: 1 })}%`;
const tone = (v: number) => (v > 0 ? "text-up" : v < 0 ? "text-down" : "text-secondary");
const day = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()}`;
};

export default function LabListPage() {
  const router = useRouter();
  const [items, setItems] = useState<LabIndexItem[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [needLogin, setNeedLogin] = useState(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/lab", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!alive) return;
        if (!r.ok) {
          if (r.status === 401) setNeedLogin(true);
          setErr(b.error?.message ?? "목록을 불러오지 못했어요");
          setItems([]);
        } else setItems(b.items);
      })
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, []);

  const [picking, setPicking] = useState(false);
  const busy = useRef(false); // 두 번 눌러도 하나만
  const create = () => setPicking(true);
  async function createWith(p: PickedStock) {
    if (busy.current) return;
    busy.current = true;
    setCreating(true);
    const r = await fetch("/api/lab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: p.code }) });
    const b = await r.json().catch(() => ({}));
    if (r.ok) router.push(`/lab/${b.id}`);
    else {
      setErr(b.error?.message ?? "만들지 못했어요");
      setCreating(false);
      busy.current = false;
    }
  }

  async function remove(x: LabIndexItem) {
    if (!confirm(`'${x.title}' 전략을 지울까요? 대화·기록도 같이 지워져요.`)) return;
    await fetch(`/api/lab/${x.id}`, { method: "DELETE" });
    setItems((l) => (l ?? []).filter((y) => y.id !== x.id));
  }

  return (
    <main className="px-5 pb-6 pt-6">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">실험실</h1>
          <p className="mt-1 text-[13px] text-secondary">말로 전략을 만들고, 그대로 샀다면 어땠을지 지난 데이터로 확인해요.</p>
        </div>
        <button onClick={create} disabled={creating} className="h-10 shrink-0 rounded-xl bg-accent px-4 text-[14px] font-semibold text-white disabled:opacity-50">
          {creating ? "만드는 중…" : "새 전략"}
        </button>
      </div>
      {needLogin ? (
        <Link href="/login?next=%2Flab" className="mt-4 flex h-12 items-center justify-center rounded-2xl bg-surface text-[15px] font-semibold">
          로그인하고 실험실 쓰기
        </Link>
      ) : (
        err && <p className="mt-3 text-[13px] text-down">{err}</p>
      )}
      {needLogin ? null : !items ? (
        <div className="mt-5 h-28 animate-pulse rounded-2xl bg-surface" />
      ) : items.length === 0 ? (
        <div className="mt-6 rounded-2xl bg-surface p-5">
          <p className="text-[16px] font-bold">이렇게 써요</p>
          <ol className="mt-2 space-y-1.5 text-[13.5px] leading-relaxed text-secondary">
            <li>1. [새 전략]을 누르고 종목을 고른 뒤, “5일선이 20일선을 뚫으면 사고, 다시 내려가면 팔아”처럼 적어요.</li>
            <li>2. 차트에 산 날▲·판 날▼이 찍히고, 그냥 들고 있었을 때와 비교해 줘요.</li>
            <li>3. “손절 -5%도 넣어줘”처럼 이어서 고치면 v2, v3로 저장돼요.</li>
            <li>4. [종목 바꾸기]로 다른 종목에 입혀 보고, [여러 종목에 써 보기]로 수백 종목에 똑같이 써 봐서 정말 통하는 전략인지 확인해요.</li>
          </ol>
          <button onClick={create} disabled={creating} className="mt-4 h-12 w-full rounded-2xl bg-accent text-[15px] font-semibold text-white disabled:opacity-50">
            첫 전략 만들기
          </button>
        </div>
      ) : (
        <ul className="mt-5 space-y-2">
          {items.map((x) => (
            <li key={x.id} className="relative rounded-2xl bg-surface p-4">
              <Link href={`/lab/${x.id}`} className="block pr-8">
                <div className="flex items-baseline gap-2">
                  <span className="truncate text-[16px] font-bold">{x.title}</span>
                  {x.n > 0 && <span className="shrink-0 text-[12px] font-semibold text-accent">v{x.n}</span>}
                </div>
                {x.rule ? (
                  <div className="mt-1 space-y-0.5 text-[12.5px] leading-snug text-secondary">
                    <div className="line-clamp-2">
                      <span className="font-semibold text-up">살 때</span> {describeSrc(x.rule.buy).join(" · ")}
                    </div>
                    <div className="line-clamp-2">
                      <span className="font-semibold text-down">팔 때</span>{" "}
                      {[x.rule.sell ? describeSrc(x.rule.sell, true).join(" · ") : "", x.rule.stopLossPct ? `손절 −${x.rule.stopLossPct}%` : "", x.rule.takeProfitPct ? `익절 +${x.rule.takeProfitPct}%` : "", x.rule.maxHoldDays ? `${x.rule.maxHoldDays}일 보유` : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>
                ) : (
                  <div className="mt-1 text-[12.5px] text-tertiary">아직 전략을 안 정했어요</div>
                )}
                {x.last && (
                  <div className="tabular mt-1.5 text-[12.5px]">
                    {x.last.name}: 전략 <b className={tone(x.last.totalRet)}>{sign(x.last.totalRet)}</b> <span className="text-tertiary">/ 보유 {sign(x.last.holdRet)} · {x.last.trades}번 거래</span>
                  </div>
                )}
                <div className="mt-1 text-[11.5px] text-tertiary">
                  {x.tried ? `${x.tried}종목에 입혀 봄 · ` : ""}
                  {x.runs ? `여러 종목 ${x.runs}번 · ` : ""}
                  {day(x.updated)}
                </div>
              </Link>
              <button onClick={() => remove(x)} className="absolute right-3 top-3 rounded-lg px-2 py-1 text-[12px] text-tertiary" aria-label={`${x.title} 지우기`}>
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <StockPicker
        open={picking}
        onClose={() => setPicking(false)}
        onPick={createWith}
        tried={items ? [...new Map(items.map((x) => [x.code, { code: x.code, name: x.name }])).values()] : []}
        title="어떤 종목으로 시작할까요?"
      />
    </main>
  );
}

"use client";
// 종목 고르기 (아래에서 올라오는 창): 이름·코드 검색 + 관심 종목·입혀 본 종목 바로가기. multi 면 여러 개 고르기
import { useEffect, useRef, useState } from "react";
import { useStorageValue } from "@/lib/hooks/useStorage";
import { EMPTY_WATCHLIST, WATCHLIST_KEY, type WatchlistItem } from "@/lib/storage/watchlist";
import { EMPTY_RECENT, RECENT_KEY, type RecentData } from "@/lib/storage/recent";

export interface PickedStock {
  code: string;
  name: string;
  market?: "KOSPI" | "KOSDAQ";
}

const POPULAR: PickedStock[] = [
  { code: "005930", name: "삼성전자" },
  { code: "000660", name: "SK하이닉스" },
  { code: "005380", name: "현대차" },
  { code: "035420", name: "NAVER" },
  { code: "035720", name: "카카오" },
  { code: "373220", name: "LG에너지솔루션" },
];

export const watchCodes = (w: WatchlistItem[]): PickedStock[] =>
  w.filter((x) => /^[0-9A-Z]{6}\.(KS|KQ)$/.test(x.symbol)).map((x) => ({ code: x.symbol.slice(0, 6), name: x.name, market: x.symbol.endsWith(".KQ") ? "KOSDAQ" : "KOSPI" }));

function Chip({ s, on, onClick }: { s: PickedStock; on?: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={`h-9 rounded-full px-3.5 text-[13.5px] font-semibold ${on ? "bg-accent text-white" : "bg-surface"}`}>
      {s.name}
    </button>
  );
}

export default function StockPicker({
  open,
  onClose,
  onPick,
  tried = [],
  multi,
  selected = [],
  title = "종목 고르기",
}: {
  open: boolean;
  onClose: () => void;
  onPick: (s: PickedStock) => void;
  tried?: PickedStock[];
  multi?: boolean;
  selected?: string[];
  title?: string;
}) {
  const [q, setQ] = useState("");
  const [items, setItems] = useState<PickedStock[]>([]);
  const watch = watchCodes(useStorageValue<WatchlistItem[]>(WATCHLIST_KEY, EMPTY_WATCHLIST));
  const recent = watchCodes(useStorageValue<RecentData>(RECENT_KEY, EMPTY_RECENT).symbols.map((r) => ({ symbol: r.symbol, name: r.name, addedAt: 0 })));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const s = q.trim();
    if (!s) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/lab/stocks?q=${encodeURIComponent(s)}`, { signal: ctl.signal, cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .then((b: { items: PickedStock[] }) => setItems(b.items))
        .catch(() => {});
    }, 200);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q]);

  if (!open) return null;
  const sel = new Set(selected);
  const pick = (s: PickedStock) => {
    onPick(s);
    if (!multi) {
      setQ("");
      onClose();
    }
  };
  // 위 묶음에 이미 나온 종목은 아래 묶음에서 뺌
  const seen = new Set<string>();
  const uniq = (xs: PickedStock[]) => xs.filter((x) => !seen.has(x.code) && (seen.add(x.code), true));
  const groups: [string, PickedStock[]][] = [
    ["관심 종목", uniq(watch)],
    ["최근 본 종목", uniq(recent).slice(0, 8)],
    ["입혀 본 종목", uniq(tried)],
    ["많이 보는 종목", uniq(POPULAR)],
  ];

  return (
    <>
      <div className="fixed inset-0 z-[80] bg-black/45" onClick={onClose} />
      <div className="fixed inset-x-0 bottom-0 z-[81] mx-auto flex max-h-[80dvh] max-w-2xl flex-col rounded-t-2xl bg-elevated pb-[calc(0.75rem+env(safe-area-inset-bottom))] shadow-2xl">
        <div className="flex items-center justify-between px-5 pb-2 pt-4">
          <h2 className="text-[17px] font-bold">{title}</h2>
          <button onClick={onClose} className="h-9 rounded-xl bg-surface px-3 text-[13px] font-semibold">
            {multi ? `다 골랐어요 (${selected.length})` : "닫기"}
          </button>
        </div>
        <div className="px-5">
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="종목 이름이나 코드"
            className="h-11 w-full rounded-xl bg-base px-3.5 text-[15px] outline-none placeholder:text-tertiary"
          />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3">
          {q.trim() ? (
            items.length ? (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {items.map((s) => (
                  <li key={s.code}>
                    <button onClick={() => pick(s)} className="flex w-full items-center justify-between py-3 text-left">
                      <span>
                        <span className="text-[15px] font-semibold">{s.name}</span>
                        <span className="ml-2 text-[12px] text-tertiary">
                          {s.code} · {s.market === "KOSDAQ" ? "코스닥" : "코스피"}
                        </span>
                      </span>
                      {multi && <span className={`text-[13px] font-semibold ${sel.has(s.code) ? "text-accent" : "text-tertiary"}`}>{sel.has(s.code) ? "골랐음" : "고르기"}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-6 text-center text-[13px] text-tertiary">찾는 중이거나 맞는 종목이 없어요</p>
            )
          ) : (
            groups
              .filter(([, xs]) => xs.length)
              .map(([label, xs]) => (
                <div key={label} className="mb-4">
                  <div className="mb-2 text-[12.5px] font-semibold text-secondary">{label}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {xs.map((s) => (
                      <Chip key={s.code} s={s} on={sel.has(s.code)} onClick={() => pick(s)} />
                    ))}
                  </div>
                </div>
              ))
          )}
        </div>
      </div>
    </>
  );
}

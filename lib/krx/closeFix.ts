// 저녁 수집분 종가 바로잡기 (서버 전용).
// KRX 정보데이터시스템의 '종가'는 장 마감 후 저녁 동안 넥스트레이드(NXT) 거래가 섞인 현재가처럼 계속 바뀐다
// (2026-12-07 확인: 18시대 187,900 → 19:56 186,400, 정규장 종가는 185,500). 시가·고가·저가는 맞음.
// 야후 일봉 종가는 KRX 공식 API(다음 날 08시 공개)와 일치해서(12/3·12/4 대조), 저녁에는 야후 종가로 덮어쓴다.
import type { KrxDailyRow } from "./openapi";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const HOSTS = ["query1.finance.yahoo.com", "query2.finance.yahoo.com"];
const BATCH = 20; // 야후 spark는 한 번에 20종목까지
const CONCURRENCY = 6;

const yahooSymbol = (r: Pick<KrxDailyRow, "code" | "market">) => `${r.code}.${r.market === "KOSPI" ? "KS" : "KQ"}`;

interface SparkItem {
  symbol?: string;
  timestamp?: number[];
  close?: (number | null)[];
}

/** spark 응답 → 종목코드별 그날 정규장 종가 (basDd 날짜·15:30 이후 체결만) */
export function parseSpark(body: unknown, basDd: string): Map<string, number> {
  const out = new Map<string, number>();
  if (!body || typeof body !== "object") return out;
  for (const item of Object.values(body as Record<string, SparkItem>)) {
    const sym = item?.symbol;
    const t = item?.timestamp?.at(-1);
    const c = item?.close?.at(-1);
    if (!sym || !t || !c || !(c > 0)) continue;
    const kst = new Date((t + 9 * 3600) * 1000).toISOString(); // YYYY-MM-DDTHH:MM
    if (kst.slice(0, 10).replace(/-/g, "") !== basDd) continue; // 다른 날 값(야후 지연)
    if (kst.slice(11, 16) < "15:30") continue; // 장중 값
    out.set(sym.slice(0, 6), Math.round(c));
  }
  return out;
}

async function fetchSpark(symbols: string[]): Promise<unknown> {
  const qs = `symbols=${symbols.join(",")}&range=1d&interval=1d`;
  for (const host of HOSTS) {
    try {
      const res = await fetch(`https://${host}/v8/finance/spark?${qs}`, { headers: { "User-Agent": UA, Accept: "application/json" }, signal: AbortSignal.timeout(8000), cache: "no-store" });
      if (res.ok) return await res.json();
    } catch {
      // 다음 호스트
    }
  }
  return null;
}

/** 야후에서 그날 정규장 종가 받기 (못 받은 종목은 빠짐) */
export async function yahooCloses(rows: Pick<KrxDailyRow, "code" | "market">[], basDd: string): Promise<Map<string, number>> {
  const symbols = rows.map(yahooSymbol);
  const batches: string[][] = [];
  for (let i = 0; i < symbols.length; i += BATCH) batches.push(symbols.slice(i, i + BATCH));
  const out = new Map<string, number>();
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < batches.length) {
        const b = batches[next++];
        for (const [k, v] of parseSpark(await fetchSpark(b), basDd)) out.set(k, v);
      }
    })
  );
  return out;
}

/** 종가가 다른 종목만 고치고 대비·등락률을 전일 종가 기준으로 다시 계산 */
export function applyCloses(rows: KrxDailyRow[], closes: Map<string, number>): { rows: KrxDailyRow[]; fixed: number } {
  let fixed = 0;
  const next = rows.map((r) => {
    const y = closes.get(r.code);
    if (!y || y === r.close) return r;
    const prev = r.close - r.change; // 전일 종가 (정보데이터시스템 대비는 전일 정규장 종가 기준)
    if (!(prev > 0)) return r;
    // 야후 값이 고가·저가 범위를 벗어나면 믿지 않음
    if (r.high && r.low && r.high > 0 && r.low > 0 && (y > r.high || y < r.low)) return r;
    fixed++;
    const change = y - prev;
    return { ...r, close: y, change, changePct: Math.round((change / prev) * 10000) / 100 };
  });
  return { rows: next, fixed };
}

/** 저녁 수집분을 야후 정규장 종가로 바로잡기 (실패해도 원래 값 그대로) */
export async function fixEveningCloses(rows: KrxDailyRow[], basDd: string): Promise<{ rows: KrxDailyRow[]; checked: number; fixed: number }> {
  try {
    const closes = await yahooCloses(rows, basDd);
    const { rows: fixedRows, fixed } = applyCloses(rows, closes);
    return { rows: fixedRows, checked: closes.size, fixed };
  } catch (e) {
    console.error("[closeFix]", e);
    return { rows, checked: 0, fixed: 0 };
  }
}

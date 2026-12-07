// 종목 공시 목록 (네이버 증권 모바일의 공개 JSON — 비공식 경로라 바뀌면 여기만 고치면 됨).
// DART(opendart.fss.or.kr)는 해외 서버(우리 Vercel 함수)의 접속을 받지 않아 이쪽을 쓴다. 키 불필요.
const UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36";
const BASE = "https://m.stock.naver.com";

export interface Disclosure {
  date: string; // YYYY-MM-DD (한국 시간)
  title: string;
  filer: string;
  url: string;
}

interface NaverDisclosure {
  itemCode?: string;
  disclosureId?: number | string;
  title?: string;
  datetime?: string; // "2026-12-07T15:42:52" (한국 시간)
  author?: string;
}

/** 네이버 응답 한 줄 → 공시 (형식이 다르면 버림) */
export function toDisclosure(code: string, d: NaverDisclosure): Disclosure | null {
  const date = typeof d.datetime === "string" && /^\d{4}-\d{2}-\d{2}/.test(d.datetime) ? d.datetime.slice(0, 10) : null;
  const title = typeof d.title === "string" ? d.title.trim() : "";
  if (!date || !title) return null;
  return {
    date,
    title,
    filer: typeof d.author === "string" ? d.author : "",
    url: d.disclosureId != null ? `${BASE}/domestic/stock/${code}/disclosure/${d.disclosureId}` : `${BASE}/domestic/stock/${code}/disclosure`,
  };
}

/** 종목의 최근 n일 공시 (최근 → 예전). 한 쪽 50건, 최대 3쪽 */
export async function recentDisclosures(stockCode: string, days: number): Promise<Disclosure[]> {
  if (!/^[0-9A-Z]{6}$/.test(stockCode)) return [];
  const cutoff = new Date(Date.now() + 9 * 3600_000 - days * 86400_000).toISOString().slice(0, 10);
  const out: Disclosure[] = [];
  for (let page = 1; page <= 3; page++) {
    const res = await fetch(`${BASE}/api/stock/${stockCode}/disclosure?pageSize=50&page=${page}`, {
      headers: { "User-Agent": UA, Accept: "application/json", Referer: `${BASE}/` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`네이버 공시 ${res.status}`);
    const body = (await res.json()) as unknown;
    if (!Array.isArray(body)) throw new Error("네이버 공시 형식이 바뀜");
    const rows = body.map((d) => toDisclosure(stockCode, d as NaverDisclosure)).filter((d): d is Disclosure => !!d);
    out.push(...rows.filter((d) => d.date >= cutoff));
    if (body.length < 50 || rows.some((d) => d.date < cutoff)) break;
  }
  return out;
}

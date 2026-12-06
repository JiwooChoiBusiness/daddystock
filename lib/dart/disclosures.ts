// 금융감독원 DART 공시 (서버 전용) — 환경변수 DART_API_KEY (opendart.fss.or.kr에서 무료 발급)가 있어야 동작.
// 종목코드 → DART 고유번호(corp_code) 표는 DART가 주는 ZIP(CORPCODE.xml)을 받아 풀어서 저장소에 7일 캐시.
import { inflateRawSync } from "node:zlib";
import { getText, putText, storeEnabled } from "@/lib/server/objectStore";

const API = "https://opendart.fss.or.kr/api";
export const dartConfigured = () => !!process.env.DART_API_KEY;

/** ZIP 안 첫 파일 내용 (중앙 디렉터리 기준 — 데이터 설명자가 있어도 크기를 정확히 앎) */
export function unzipFirst(buf: Buffer): Buffer {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("ZIP 끝 정보를 찾지 못함");
  const cd = buf.readUInt32LE(eocd + 16);
  if (buf.readUInt32LE(cd) !== 0x02014b50) throw new Error("ZIP 목록이 이상함");
  const method = buf.readUInt16LE(cd + 10);
  const compSize = buf.readUInt32LE(cd + 20);
  const local = buf.readUInt32LE(cd + 42);
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const data = buf.subarray(start, start + compSize);
  if (method === 0) return Buffer.from(data);
  if (method === 8) return inflateRawSync(data);
  throw new Error(`지원 안 하는 압축 방식 ${method}`);
}

/** CORPCODE.xml → { 종목코드: 고유번호 } (상장사만) */
export function parseCorpCodes(xml: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const chunk of xml.split("<list>").slice(1)) {
    const corp = /<corp_code>\s*(\d{8})\s*<\/corp_code>/.exec(chunk)?.[1];
    const stock = /<stock_code>\s*([0-9A-Z]{6})\s*<\/stock_code>/.exec(chunk)?.[1];
    if (corp && stock) out[stock] = corp;
  }
  return out;
}

let memo: { at: number; map: Record<string, string> } | null = null;
const KEY = "dart/corpcodes.json";

async function corpCodes(): Promise<Record<string, string>> {
  if (memo && Date.now() - memo.at < 86400_000) return memo.map;
  if (storeEnabled()) {
    const t = await getText(KEY);
    if (t) {
      const saved = JSON.parse(t) as { at: number; map: Record<string, string> };
      if (Date.now() - saved.at < 7 * 86400_000) {
        memo = saved;
        return saved.map;
      }
    }
  }
  const res = await fetch(`${API}/corpCode.xml?crtfc_key=${encodeURIComponent(process.env.DART_API_KEY!)}`, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`DART 고유번호 표 ${res.status}`);
  const map = parseCorpCodes(unzipFirst(Buffer.from(await res.arrayBuffer())).toString("utf8"));
  memo = { at: Date.now(), map };
  if (storeEnabled()) await putText(KEY, JSON.stringify(memo));
  return map;
}

export interface Disclosure {
  date: string; // YYYY-MM-DD
  title: string;
  filer: string;
  url: string;
}

/** 종목의 최근 n일 공시 (최근 → 예전) */
export async function recentDisclosures(stockCode: string, days: number): Promise<Disclosure[]> {
  const corp = (await corpCodes())[stockCode];
  if (!corp) return [];
  const kst = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
  const end = kst(Date.now());
  const bgn = kst(Date.now() - days * 86400_000);
  const url = `${API}/list.json?crtfc_key=${encodeURIComponent(process.env.DART_API_KEY!)}&corp_code=${corp}&bgn_de=${bgn}&end_de=${end}&page_count=50`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  const body = (await res.json()) as { status?: string; message?: string; list?: { rcept_dt: string; report_nm: string; flr_nm: string; rcept_no: string }[] };
  if (body.status === "013") return []; // 조회된 데이터 없음
  if (body.status !== "000") throw new Error(`DART ${body.status} ${body.message ?? ""}`);
  return (body.list ?? []).map((d) => ({
    date: `${d.rcept_dt.slice(0, 4)}-${d.rcept_dt.slice(4, 6)}-${d.rcept_dt.slice(6, 8)}`,
    title: d.report_nm.trim(),
    filer: d.flr_nm,
    url: `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${d.rcept_no}`,
  }));
}

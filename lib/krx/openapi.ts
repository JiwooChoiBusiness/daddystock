// KRX Data Marketplace OPEN API (서버 전용)
// 주식 일별매매정보: 코스피 stk_bydd_trd / 코스닥 ksq_bydd_trd
// 주의: D일 데이터는 D+1 영업일 오전 8시에 공개 — 그 전에 조회하면 빈 배열.
// 응답 필드 형식은 키 승인 후 실제 응답으로 재확인 필요 (숫자에 콤마가 섞여도 처리).

export type KrxMarket = "KOSPI" | "KOSDAQ";

export interface KrxDailyRow {
  market: KrxMarket;
  code: string; // 단축코드 6자리 (ISU_CD)
  name: string; // ISU_NM
  close: number; // TDD_CLSPRC 종가
  change: number; // CMPPREVDD_PRC 대비
  changePct: number; // FLUC_RT 등락률(%)
  sector: string; // SECT_TP_NM (코스닥 소속부 등)
  tradeValue?: number; // ACC_TRDVAL 거래대금(원) — 이전 스냅샷엔 없을 수 있음
  // 봉 패턴용 (2026-11-30부터 저장 — 이전 스냅샷엔 없을 수 있음). 거래정지일은 0
  open?: number; // TDD_OPNPRC 시가
  high?: number; // TDD_HGPRC 고가
  low?: number; // TDD_LWPRC 저가
  volume?: number; // ACC_TRDVOL 거래량 (2026-12-01부터 저장)
  mktcap?: number; // MKTCAP 시가총액(원) — ML 피처용 (2026-12-02부터 저장)
}

const BASE = "https://data-dbg.krx.co.kr/svc/apis/sto";
const ENDPOINT: Record<KrxMarket, string> = { KOSPI: "stk_bydd_trd", KOSDAQ: "ksq_bydd_trd" };

export function krxConfigured(): boolean {
  return !!process.env.KRX_API_KEY;
}

const num = (v: unknown): number => {
  const n = Number(String(v ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : NaN;
};

export class KrxApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
  }
}

/** basDd: "YYYYMMDD". 공개 전이거나 휴장일이면 빈 배열 */
export async function fetchKrxDaily(market: KrxMarket, basDd: string): Promise<KrxDailyRow[]> {
  const res = await fetch(`${BASE}/${ENDPOINT[market]}?basDd=${basDd}`, {
    headers: { AUTH_KEY: process.env.KRX_API_KEY!, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
    cache: "no-store",
  });
  if (res.status === 401 || res.status === 403) {
    throw new KrxApiError(res.status, "KRX 인증 실패 — 인증키 또는 API 활용 승인 확인");
  }
  if (!res.ok) throw new KrxApiError(res.status, `KRX ${res.status}`);
  const body = (await res.json()) as { OutBlock_1?: Record<string, unknown>[] };
  const rows = body.OutBlock_1 ?? [];
  return rows
    .map((r) => ({
      market,
      code: String(r.ISU_CD ?? "").trim(),
      name: String(r.ISU_NM ?? "").trim(),
      close: num(r.TDD_CLSPRC),
      change: num(r.CMPPREVDD_PRC),
      changePct: num(r.FLUC_RT),
      sector: String(r.SECT_TP_NM ?? "").trim(),
      tradeValue: num(r.ACC_TRDVAL),
      open: num(r.TDD_OPNPRC),
      high: num(r.TDD_HGPRC),
      low: num(r.TDD_LWPRC),
      volume: num(r.ACC_TRDVOL),
      mktcap: num(r.MKTCAP),
    }))
    .filter((r) => /^[0-9A-Z]{6}$/.test(r.code) && r.name && Number.isFinite(r.close) && Number.isFinite(r.changePct));
}

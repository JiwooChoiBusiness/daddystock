// 지난 거래일의 확정 시세 (서버 전용)
// 1) KRX 공식 Open API  2) 안 되면 로그인 없는 통계 화면(dataPortal)
// 공식 Open API는 2027-01-29에 끝난다(KRX 공지 2026-12-14). 통계 화면의 지난 날짜 값은 공식값과 같다
// (2026-12-18·22·23 코스피·코스닥 전 종목의 시가·고가·저가·종가·대비·등락·거래량·거래대금·시가총액 대조, 다른 값 0개).
import { kstDateString } from "@/lib/market/krxCalendar";
import { KrxPortalSession } from "./dataPortal";
import { fetchKrxDaily, krxConfigured, type KrxDailyRow } from "./openapi";

export interface OfficialDay {
  rows: KrxDailyRow[];
  source: "openapi" | "portal";
}

/**
 * basDd: "YYYYMMDD". 오늘(아직 확정 전)·휴장일·공개 전이면 빈 배열.
 * patient: 공식 API가 '아직 공개 전'(빈 응답)이면 화면으로 넘어가지 않고 기다린다 (재시도가 뒤에 있을 때)
 */
export async function fetchOfficialDay(basDd: string, { patient = false } = {}): Promise<OfficialDay> {
  if (basDd >= kstDateString().replace(/-/g, "")) return { rows: [], source: "openapi" };
  if (krxConfigured()) {
    try {
      const rows = (await Promise.all([fetchKrxDaily("KOSPI", basDd), fetchKrxDaily("KOSDAQ", basDd)])).flat();
      if (rows.length > 0 || patient) return { rows, source: "openapi" };
    } catch (e) {
      console.warn("[official] Open API 실패 → 통계 화면", basDd, (e as Error).message);
    }
  }
  const session = await KrxPortalSession.open();
  return { rows: await session.dailyPrices(basDd), source: "portal" };
}

export interface PriceDiff {
  compared: number;
  closeDiff: number;
  volumeDiff: number;
  samples: string[];
}

export function diffPrices(old: KrxDailyRow[], next: KrxDailyRow[]): PriceDiff {
  const byCode = new Map(old.map((r) => [r.code, r]));
  const out: PriceDiff = { compared: 0, closeDiff: 0, volumeDiff: 0, samples: [] };
  for (const r of next) {
    const o = byCode.get(r.code);
    if (!o) continue;
    out.compared++;
    if (o.close !== r.close) {
      out.closeDiff++;
      if (out.samples.length < 5) out.samples.push(`${r.name} ${o.close}→${r.close}`);
    }
    if ((o.volume ?? 0) !== (r.volume ?? 0)) out.volumeDiff++;
  }
  return out;
}

/**
 * 통계 화면 값으로 덮어써도 되는지. 저녁엔 화면 '종가'에 넥스트레이드 거래가 섞이는데(closeFix 참고), 아침에 아직 안 풀렸으면
 * 야후로 바로잡아 둔 종가와 많이 다르다 → 5% 넘게 다르면 덮어쓰지 않는다 (보통은 1% 안팎).
 */
export const portalSettled = (d: PriceDiff) => d.closeDiff <= d.compared * 0.05;

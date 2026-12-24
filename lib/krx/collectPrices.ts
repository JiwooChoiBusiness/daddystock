// KRX 일별 시세 스냅샷 수집 (서버 전용) — 아침 배치와 수동 갱신(/api/cron/prices)이 공유
import { previousKrxTradingDays } from "@/lib/market/krxCalendar";
import { fetchOfficialDay } from "./official";
import { loadSnapshot, saveSnapshot, type KrxSnapshot } from "./snapshot";

export class NotReady extends Error {}

/** 시가가 없는 예전 형식 스냅샷 (봉 패턴 계산 불가) */
const isLegacy = (s: KrxSnapshot) => s.rows.length > 0 && s.rows.every((r) => r.open == null);

/** 저장된 스냅샷 우선 (예전 형식이거나 refresh면 다시 받음), 없으면 KRX에서 받아 저장. 휴장일 등으로 비어 있으면 null */
async function getDay(basDd: string, persist: boolean, refresh: boolean): Promise<KrxSnapshot | null> {
  const cached = await loadSnapshot(basDd);
  if (cached && !refresh && !isLegacy(cached) && cached.source !== "portal") return cached;
  const { rows, source } = await fetchOfficialDay(basDd, { patient: !!cached });
  if (rows.length === 0) return cached ?? null;
  if (source === "portal" && cached?.final && !isLegacy(cached)) return cached; // 이미 확정된 값이 있으면 화면 값으로 바꾸지 않음
  const snap: KrxSnapshot = { basDd, rows, savedAt: Date.now(), source, final: true };
  if (persist) await saveSnapshot(snap);
  return snap;
}

/** 최근 거래일부터 거슬러 올라가며 데이터가 있는 날 need개 수집 (오래된 → 최근). 가장 최근 날이 비었으면 NotReady */
export async function collectDays(need: number, persist: boolean, refresh = false): Promise<KrxSnapshot[]> {
  const candidates = previousKrxTradingDays(need + 4).map((d) => d.replace(/-/g, "")).reverse();
  const out: KrxSnapshot[] = [];
  for (const [i, dd] of candidates.entries()) {
    const snap = await getDay(dd, persist, refresh);
    if (!snap) {
      if (i === 0) throw new NotReady(); // 가장 최근 거래일이 비었으면 아직 공개 전
      continue; // 휴장일 목록에 없던 휴장일 등
    }
    out.unshift(snap);
    if (out.length >= need) break;
  }
  return out;
}

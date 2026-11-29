// 투자자별 순매수 스냅샷 수집 (서버 전용) — 아침 배치와 수동 백필(/api/cron/flows)이 공유
import { KrxPortalSession } from "./dataPortal";
import { loadFlowSnapshot, saveFlowSnapshot } from "./snapshot";

export interface CollectFlowsResult {
  saved: string[];
  cached: string[];
  empty: string[];
}

/** basDds 중 저장 안 된 날만 KRX에서 받아 저장. 로그인은 필요할 때 한 번만 */
export async function collectFlows(basDds: string[], persist: boolean): Promise<CollectFlowsResult> {
  const out: CollectFlowsResult = { saved: [], cached: [], empty: [] };
  let session: KrxPortalSession | null = null;
  for (const basDd of basDds) {
    if (await loadFlowSnapshot(basDd)) {
      out.cached.push(basDd);
      continue;
    }
    session ??= await KrxPortalSession.login();
    const rows = await session.dailyFlows(basDd);
    if (rows.length === 0) {
      out.empty.push(basDd);
      continue;
    }
    if (persist) await saveFlowSnapshot({ basDd, rows, savedAt: Date.now() });
    out.saved.push(basDd);
  }
  return out;
}

// KRX 일별 스냅샷 저장 (서버 전용) — 연속 상승·하락 / 연속 순매수·순매도 화면이 읽는다.
// 공개 시장 데이터라 암호화 불필요. 프로덕션: Vercel Blob / 로컬: 파일.
import { list } from "@vercel/blob";
import { blobEnabled, getPrivateText, putPrivateText } from "@/lib/server/blobText";
import type { KrxDailyRow } from "./openapi";
import type { FlowSnapshot } from "./flows";

export interface KrxSnapshot {
  basDd: string; // "YYYYMMDD"
  rows: KrxDailyRow[];
  savedAt: number;
  /** openapi: 공식 API(다음 날 08:00) / portal: 정보데이터시스템 당일 마감 직후 — 다음 날 아침 공식 데이터로 교체 */
  source?: "openapi" | "portal";
}

/** 날짜별 JSON 저장소 (prefix/YYYYMMDD.json) */
function dailyStore<T extends { basDd: string }>(prefix: string, devDir: string) {
  async function devFs() {
    const fs = await import("node:fs/promises");
    await fs.mkdir(devDir, { recursive: true });
    return fs;
  }

  async function save(snapshot: T): Promise<void> {
    const body = JSON.stringify(snapshot);
    if (blobEnabled()) {
      await putPrivateText(`${prefix}${snapshot.basDd}.json`, body);
    } else {
      const fs = await devFs();
      await fs.writeFile(`${devDir}/${snapshot.basDd}.json`, body, "utf8");
    }
  }

  /** basDd 없으면 가장 최근 스냅샷 */
  async function load(basDd?: string): Promise<T | null> {
    if (basDd && !/^\d{8}$/.test(basDd)) return null;
    try {
      if (blobEnabled()) {
        const { blobs } = await list({ prefix: basDd ? `${prefix}${basDd}.json` : prefix });
        const target = blobs.sort((a, b) => b.pathname.localeCompare(a.pathname))[0];
        if (!target) return null;
        const text = await getPrivateText(target.pathname);
        return text ? (JSON.parse(text) as T) : null;
      }
      const fs = await devFs();
      const files = (await fs.readdir(devDir)).filter((f) => /^\d{8}\.json$/.test(f)).sort().reverse();
      const file = basDd ? `${basDd}.json` : files[0];
      if (!file || !files.includes(file)) return null;
      return JSON.parse(await fs.readFile(`${devDir}/${file}`, "utf8")) as T;
    } catch {
      return null;
    }
  }

  /** endDd(포함) 이하의 최근 스냅샷 n개, 오래된 날 → 최근 날 순서. endDd 없으면 최신 기준 */
  async function loadRecent(n: number, endDd?: string): Promise<T[]> {
    if (endDd && !/^\d{8}$/.test(endDd)) return [];
    try {
      let dates: string[];
      if (blobEnabled()) {
        const { blobs } = await list({ prefix });
        dates = blobs.map((b) => b.pathname.slice(prefix.length, prefix.length + 8));
      } else {
        const fs = await devFs();
        dates = (await fs.readdir(devDir)).map((f) => f.slice(0, 8));
      }
      const picked = dates
        .filter((d) => /^\d{8}$/.test(d) && (!endDd || d <= endDd))
        .sort()
        .slice(-n);
      const snaps = await Promise.all(picked.map((d) => load(d)));
      return snaps.filter((s): s is Awaited<T> => !!s) as T[];
    } catch {
      return [];
    }
  }

  return { save, load, loadRecent };
}

const priceStore = dailyStore<KrxSnapshot>("krx-daily/", ".krx-store");
export const saveSnapshot = priceStore.save;
export const loadSnapshot = priceStore.load;
export const loadRecentSnapshots = priceStore.loadRecent;

const flowStore = dailyStore<FlowSnapshot>("krx-flows/", ".krx-flows-store");
export const saveFlowSnapshot = flowStore.save;
export const loadFlowSnapshot = flowStore.load;
export const loadRecentFlowSnapshots = flowStore.loadRecent;

/** ML 일일 점수 (등급 + 그림자 운영용 원확률) */
export interface MlScoreSnapshot {
  basDd: string;
  version: string;
  savedAt: number;
  /** 거래대금 10억+ 종목만. p = 원확률(화면 미노출, 보정 검증용), g = 1 상위10% / -1 하위10%(주의) / 0 */
  rows: { code: string; market: "KOSPI" | "KOSDAQ"; p: number; g: 1 | -1 | 0 }[];
}
const mlStore = dailyStore<MlScoreSnapshot>("ml-scores/", ".ml-store");
export const saveMlScores = mlStore.save;
export const loadMlScores = mlStore.load;

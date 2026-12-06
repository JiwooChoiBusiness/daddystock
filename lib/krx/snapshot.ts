// KRX 일별 스냅샷 저장 (서버 전용) — 연속 상승·하락 / 연속 순매수·순매도 화면이 읽는다.
// 공개 시장 데이터라 암호화 불필요. 프로덕션: Upstash Redis (lib/server/objectStore) / 로컬: 파일.
import { deleteKeys, getMany, getText, listKeys, putText, storeEnabled } from "@/lib/server/objectStore";
import type { KrxDailyRow } from "./openapi";
import type { FlowSnapshot } from "./flows";

export interface KrxSnapshot {
  basDd: string; // "YYYYMMDD"
  rows: KrxDailyRow[];
  savedAt: number;
  /** openapi: 공식 API(다음 영업일 08:00) / portal: 정보데이터시스템 당일 수집 */
  source?: "openapi" | "portal";
  /**
   * portal 수집분이 확정값인지. 정보데이터시스템은 16:00~18:00 시간외 단일가 동안 당일 '종가'를 계속 바꿔 보여주다가
   * 18시 이후에 정규장 종가로 확정한다 (2026-12-04 삼성전자: 16시대 190,100 → 확정 188,800). 18:10 이후 수집분만 true.
   * 저녁 수집은 18:10 이후라 보통 true. false면 19시대 재시도·22시대 점검에서 다시 받아 덮어쓴다.
   */
  final?: boolean;
}

/** 날짜별 JSON 저장소 (prefix/YYYYMMDD.json). keep: 최근 몇 개만 남기고 오래된 날은 지움 (저장소 용량) */
function dailyStore<T extends { basDd: string }>(prefix: string, devDir: string, keep: number) {
  async function devFs() {
    const fs = await import("node:fs/promises");
    await fs.mkdir(devDir, { recursive: true });
    return fs;
  }
  const keyOf = (basDd: string) => `${prefix}${basDd}.json`;
  const dateOf = (key: string) => key.slice(prefix.length, prefix.length + 8);

  async function save(snapshot: T): Promise<void> {
    const body = JSON.stringify(snapshot);
    if (storeEnabled()) {
      await putText(keyOf(snapshot.basDd), body);
      const keys = (await listKeys(prefix)).sort();
      if (keys.length > keep) await deleteKeys(keys.slice(0, keys.length - keep));
    } else {
      const fs = await devFs();
      await fs.writeFile(`${devDir}/${snapshot.basDd}.json`, body, "utf8");
    }
  }

  async function dates(): Promise<string[]> {
    if (storeEnabled()) return (await listKeys(prefix)).map(dateOf).filter((d) => /^\d{8}$/.test(d)).sort();
    const fs = await devFs();
    return (await fs.readdir(devDir)).map((f) => f.slice(0, 8)).filter((d) => /^\d{8}$/.test(d)).sort();
  }

  async function read(basDd: string): Promise<T | null> {
    if (storeEnabled()) {
      const text = await getText(keyOf(basDd));
      return text ? (JSON.parse(text) as T) : null;
    }
    const fs = await devFs();
    const text = await fs.readFile(`${devDir}/${basDd}.json`, "utf8").catch(() => null);
    return text ? (JSON.parse(text) as T) : null;
  }

  /** basDd 없으면 가장 최근 스냅샷 */
  async function load(basDd?: string): Promise<T | null> {
    if (basDd && !/^\d{8}$/.test(basDd)) return null;
    try {
      const d = basDd ?? (await dates()).at(-1);
      return d ? await read(d) : null;
    } catch (e) {
      console.error(`[store] load ${prefix}${basDd ?? "latest"}`, e);
      return null;
    }
  }

  /** endDd(포함) 이하의 최근 스냅샷 n개, 오래된 날 → 최근 날 순서. endDd 없으면 최신 기준 */
  async function loadRecent(n: number, endDd?: string): Promise<T[]> {
    if (endDd && !/^\d{8}$/.test(endDd)) return [];
    try {
      const picked = (await dates()).filter((d) => !endDd || d <= endDd).slice(-n);
      if (storeEnabled()) {
        const texts = await getMany(picked.map(keyOf));
        return texts.filter((t): t is string => !!t).map((t) => JSON.parse(t) as T);
      }
      const snaps = await Promise.all(picked.map((d) => read(d)));
      return snaps.filter((s): s is Awaited<T> => !!s) as T[];
    } catch (e) {
      console.error(`[store] loadRecent ${prefix}`, e);
      return [];
    }
  }

  return { save, load, loadRecent };
}

const priceStore = dailyStore<KrxSnapshot>("krx-daily/", ".krx-store", 160);
export const saveSnapshot = priceStore.save;
export const loadSnapshot = priceStore.load;
export const loadRecentSnapshots = priceStore.loadRecent;

const flowStore = dailyStore<FlowSnapshot>("krx-flows/", ".krx-flows-store", 60);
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
const mlStore = dailyStore<MlScoreSnapshot>("ml-scores/", ".ml-store", 400);
export const saveMlScores = mlStore.save;
export const loadMlScores = mlStore.load;

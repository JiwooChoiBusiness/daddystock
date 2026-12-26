// KRX 일별 스냅샷 저장 (서버 전용) — 연속 상승·하락 / 연속 순매수·순매도 화면이 읽는다.
// 공개 시장 데이터라 암호화 불필요. 프로덕션: Upstash Redis (lib/server/objectStore) / 로컬: 파일.
import { deleteKeys, getManyCached, getText, getTextCached, listKeys, putText, replaceTextIfUnchanged, storeEnabled } from "@/lib/server/objectStore";
import { beforeEntry } from "@/lib/ml/trading";
import type { MarketRegime } from "@/lib/ml/regime";
import type { AuditDay, Operation } from "@/lib/ml/operations";
import type { Picks } from "@/lib/ml/challengers";
import type { KrxDailyRow } from "./openapi";
import type { FlowSnapshot } from "./flows";
import type { TurnSnapshot } from "./turns";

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

  async function save(snapshot: T, merge?: (old: T | null, next: T) => T): Promise<void> {
    const body = (old: string | null) => JSON.stringify(merge ? merge(old ? JSON.parse(old) as T : null, snapshot) : snapshot);
    if (storeEnabled()) {
      const key = keyOf(snapshot.basDd);
      if (merge) {
        for (let i = 0; ; i++) {
          const old = await getText(key);
          if (await replaceTextIfUnchanged(key, old, body(old))) break;
          if (i >= 3) throw new Error("Concurrent snapshot update");
        }
      } else await putText(key, body(null));
      const keys = (await listKeys(prefix)).sort();
      if (keys.length > keep) await deleteKeys(keys.slice(0, keys.length - keep));
    } else {
      const fs = await devFs();
      const file = `${devDir}/${snapshot.basDd}.json`;
      if (!merge) return fs.writeFile(file, body(null), "utf8");
      const lock = await fs.open(file + ".lock", "wx");
      try {
        const old = await fs.readFile(file, "utf8").catch((e: NodeJS.ErrnoException) => {
          if (e.code === "ENOENT") return null;
          throw e;
        });
        await fs.writeFile(file + ".tmp", body(old), "utf8");
        await fs.rename(file + ".tmp", file);
      } finally {
        await lock.close();
        await fs.unlink(file + ".lock");
      }
    }
  }

  async function dates(): Promise<string[]> {
    if (storeEnabled()) return (await listKeys(prefix)).map(dateOf).filter((d) => /^\d{8}$/.test(d)).sort();
    const fs = await devFs();
    return (await fs.readdir(devDir)).filter(f => /^\d{8}\.json$/.test(f)).map(f => f.slice(0, 8)).sort();
  }

  async function read(basDd: string): Promise<T | null> {
    if (storeEnabled()) {
      // 날짜별 큰 자료는 메모리 캐시를 거침 (바뀐 날만 다시 받음 - lib/server/objectStore)
      const text = await getTextCached(keyOf(basDd));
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
        const texts = await getManyCached(picked.map(keyOf));
        return texts.filter((t): t is string => !!t).map((t) => JSON.parse(t) as T);
      }
      const snaps = await Promise.all(picked.map((d) => read(d)));
      return snaps.filter((s): s is Awaited<T> => !!s) as T[];
    } catch (e) {
      console.error(`[store] loadRecent ${prefix}`, e);
      return [];
    }
  }

  return { save, load, loadRecent, dates };
}

// 260거래일(약 1년) — 52주 신고가·1년 수익률·기간 누적 수급용
const priceStore = dailyStore<KrxSnapshot>("krx-daily/", ".krx-store", 260);
export const priceDates = priceStore.dates;
export const saveSnapshot = priceStore.save;
export const loadSnapshot = priceStore.load;
export const loadRecentSnapshots = priceStore.loadRecent;

const flowStore = dailyStore<FlowSnapshot>("krx-flows/", ".krx-flows-store", 260);
export const flowDates = flowStore.dates;
export const saveFlowSnapshot = flowStore.save;
export const loadFlowSnapshot = flowStore.load;
export const loadRecentFlowSnapshots = flowStore.loadRecent;

export interface ShadowRun {
  version: string;
  labelsThrough: string;
  status: "ok" | "overlap" | "failed";
  ms: number;
}

/** ML 일일 점수 (등급 + 그림자 운영용 원확률) */
export interface MlScoreSnapshot {
  basDd: string;
  version: string;
  savedAt: number;
  operation?: Operation;
  challengers?: Picks;
  inputs?: {
    end: string;
    priceFrom: string;
    flowFrom: string;
    priceSavedAt: number;
    flowSavedAt: number;
    source?: KrxSnapshot["source"];
    labelsThrough: string;
    ml2Version?: string;
    regime?: MarketRegime;
    treeFlowFrom?: string;
    ml3?: ShadowRun;
    ml4?: ShadowRun;
  };
  /** 거래대금 10억+ 종목만. p = 원확률(화면 미노출, 보정 검증용), g = 1 상위10% / -1 하위10%(주의) / 0 */
  rows: {
    code: string;
    market: "KOSPI" | "KOSDAQ";
    p: number;
    g: 1 | -1 | 0;
    /** 저장용 반올림 전 원점수 기준의 확정 순위 */
    rank?: number;
    rank2?: number;
    rankEns?: number;
    /** ML3 순위, ML4 상위·하위 독립 순위. 각 명단에서 1이 가장 높다. */
    rank3?: number;
    rank4?: number;
    risk4?: number;
    /** 가장 큰 기여 주제의 부호 있는 1부터 시작하는 번호. 0은 설명 없음. */
    c3?: number;
    c4?: number;
    c4Risk?: number;
    /** 설명용 (2026-12-08부터): 주제별 기여 합 (lib/ml/explain.ts THEMES 순서) */
    c?: number[];
    /** 설명용 수치 (FACT_KEYS 순서) */
    f?: (number | null)[];
    /** 그림자 운영 (2026-12-08부터, 화면 미노출): ML2(어텐션) 점수 */
    p2?: number;
    /** 그림자 운영: ML1·ML2 그날 순위 평균 (0~1) */
    e?: number;
  }[];
}
type Published = MlScoreSnapshot & { first?: MlScoreSnapshot };
const mlStore = dailyStore<Published>("ml-scores/", ".ml-store", 400);
const replayStore = dailyStore<MlScoreSnapshot>("ml-replay/", ".ml-store/replay", 400);

/** 첫 공개본과 개장 전 마지막 정정본을 한 키에 보존한다. */
export function mergePublication(old: Published | null, next: MlScoreSnapshot): Published {
  if (!old) return next;
  if (old.savedAt >= next.savedAt) return old;
  return { ...next, first: old.first ?? old };
}

export async function saveMlScores(snap: MlScoreSnapshot) {
  if (!beforeEntry(snap.basDd, snap.savedAt)) {
    await replayStore.save(snap);
    return "replay";
  }
  await mlStore.save(snap, mergePublication);
  return "published";
}
export async function loadMlScores(dd?: string, first = false): Promise<MlScoreSnapshot | null> {
  const saved = await mlStore.load(dd);
  if (!saved) return null;
  const { first: original, ...current } = saved;
  return first && original ? original : current;
}
export const mlDates = mlStore.dates;

// 공개 원본과 별도로 실전 정답이 확정된 날의 소형 집계만 보관한다.
const auditStore = dailyStore<AuditDay>("ml-audit/", ".ml-store/audit", 400);
export const loadMlAudits = auditStore.loadRecent;
export const saveMlAudit = (day: AuditDay) => auditStore.save(day, (old, next) =>
  old && old.sourceAt > next.sourceAt ? old : next);

/** ML1 최근 성적 (매일 ML 크론이 계산) — 종목 [ML] 카드의 '최근 성적' 한 줄 */
export interface MlRecent {
  scoringVersion?: number;
  from: string; // 첫 예측일 YYYYMMDD
  to: string; // 마지막 예측일
  days: number;
  top: number; // 상위 10%의 5일 평균 초과수익 (그날 대상 평균 대비)
  bottom: number; // 하위 10%
  topHit: number; // 상위 10% 중 중간 종목보다 나은 비율
  savedAt: number;
}
const ML_RECENT_KEY = "ml/recent.json";
export async function saveMlRecent(r: MlRecent): Promise<void> {
  if (storeEnabled()) return putText(ML_RECENT_KEY, JSON.stringify(r));
  const fs = await import("node:fs/promises");
  await fs.mkdir(".ml-store", { recursive: true });
  await fs.writeFile(".ml-store/recent.json", JSON.stringify(r), "utf8");
}
export async function loadMlRecent(): Promise<MlRecent | null> {
  const t = storeEnabled() ? await getText(ML_RECENT_KEY) : await (await import("node:fs/promises")).readFile(".ml-store/recent.json", "utf8").catch(() => null);
  return t ? (JSON.parse(t) as MlRecent) : null;
}

/** 지수 일별 (정보데이터시스템 전체지수 시세) — 코스피·코스닥·코스피200·업종 지수 등 */
export interface IndexRow {
  family: "KOSPI" | "KOSDAQ";
  name: string;
  close: number;
  change: number;
  changePct: number;
  open: number;
  high: number;
  low: number;
  tradeValue: number;
  mktcap: number;
}
export interface IndexSnapshot {
  basDd: string;
  savedAt: number;
  rows: IndexRow[];
}
const indexStore = dailyStore<IndexSnapshot>("krx-index/", ".krx-index-store", 260);
export const saveIndexSnapshot = indexStore.save;
export const loadIndexSnapshot = indexStore.load;
export const loadRecentIndexSnapshots = indexStore.loadRecent;
export const indexDates = indexStore.dates;

/** 매일 계산해 두는 종목별 지표 (lib/krx/derived.ts) — AI가 260일치를 매번 읽지 않게 */
export interface DerivedRow {
  market: "KOSPI" | "KOSDAQ";
  code: string;
  ma20?: number;
  ma60?: number;
  ma120?: number;
  rsi14?: number;
  hi52?: number; // 52주(최대 250거래일) 최고 종가 (수정주가)
  lo52?: number;
  newHigh52?: boolean; // 오늘 종가가 52주 최고
  newLow52?: boolean;
  ret5?: number; // 수익률 % (등락률 연쇄)
  ret20?: number;
  ret60?: number;
  ret120?: number;
  ret250?: number;
  avgTv20?: number; // 20일 평균 거래대금(원)
  tvRatio?: number; // 오늘 거래대금 / 직전 20일 평균
  vol20?: number; // 20일 일간 변동성 %
  days: number; // 계산에 쓴 거래일 수 (상장 기간이 짧으면 적음)
}
export interface DerivedSnapshot {
  basDd: string;
  savedAt: number;
  rows: DerivedRow[];
}
const derivedStore = dailyStore<DerivedSnapshot>("krx-derived/", ".krx-derived-store", 10);
export const saveDerived = derivedStore.save;
export const loadDerived = derivedStore.load;

/** 매일 계산해 두는 OBV·MACD 전환 (lib/krx/turns.ts) — 연속 화면 '지표 전환' 탭과 데이터 비서 */
const turnStore = dailyStore<TurnSnapshot>("krx-turns/", ".krx-turns-store", 10);
export const saveTurns = turnStore.save;
export const loadTurns = turnStore.load;

/** 종목 기본 정보 최신본 (업종·PER·PBR·배당) — 매일 저녁 덮어씀 */
export interface StockMeta {
  ind?: string; // 업종 (KRX 업종분류, 예: 전기·전자)
  per?: number;
  pbr?: number;
  eps?: number;
  bps?: number;
  dps?: number;
  dy?: number; // 배당수익률 %
}
export interface StockMetaSnapshot {
  basDd: string;
  savedAt: number;
  rows: Record<string, StockMeta>; // 종목코드 → 정보
}
const metaStore = dailyStore<StockMetaSnapshot>("krx-meta/", ".krx-meta-store", 3);
export const saveStockMeta = metaStore.save;
export const loadStockMeta = metaStore.load;

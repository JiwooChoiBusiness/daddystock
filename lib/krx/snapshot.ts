// KRX 일별 시세 스냅샷 저장 (서버 전용) — 카톡 [전체 보기] 화면이 읽는다.
// 공개 시장 데이터라 암호화 불필요. 프로덕션: Vercel Blob / 로컬: .krx-store/ 파일.
import { list, put } from "@vercel/blob";
import type { KrxDailyRow } from "./openapi";

export interface KrxSnapshot {
  basDd: string; // "YYYYMMDD"
  rows: KrxDailyRow[];
  savedAt: number;
}

const PREFIX = "krx-daily/";
const DEV_DIR = ".krx-store";
const blobEnabled = () => !!process.env.BLOB_READ_WRITE_TOKEN;

async function devFs() {
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return fs;
}

export async function saveSnapshot(snapshot: KrxSnapshot): Promise<void> {
  const body = JSON.stringify(snapshot);
  if (blobEnabled()) {
    await put(`${PREFIX}${snapshot.basDd}.json`, body, {
      access: "public",
      addRandomSuffix: false,
      contentType: "application/json",
      allowOverwrite: true,
    });
  } else {
    const fs = await devFs();
    await fs.writeFile(`${DEV_DIR}/${snapshot.basDd}.json`, body, "utf8");
  }
}

/** endDd(포함) 이하의 최근 스냅샷 n개, 오래된 날 → 최근 날 순서. endDd 없으면 최신 기준 */
export async function loadRecentSnapshots(n: number, endDd?: string): Promise<KrxSnapshot[]> {
  if (endDd && !/^\d{8}$/.test(endDd)) return [];
  try {
    let dates: string[];
    if (blobEnabled()) {
      const { blobs } = await list({ prefix: PREFIX });
      dates = blobs.map((b) => b.pathname.slice(PREFIX.length, PREFIX.length + 8));
    } else {
      const fs = await devFs();
      dates = (await fs.readdir(DEV_DIR)).map((f) => f.slice(0, 8));
    }
    const picked = dates
      .filter((d) => /^\d{8}$/.test(d) && (!endDd || d <= endDd))
      .sort()
      .slice(-n);
    const snaps = await Promise.all(picked.map((d) => loadSnapshot(d)));
    return snaps.filter((s): s is KrxSnapshot => !!s);
  } catch {
    return [];
  }
}

/** basDd 없으면 가장 최근 스냅샷 */
export async function loadSnapshot(basDd?: string): Promise<KrxSnapshot | null> {
  if (basDd && !/^\d{8}$/.test(basDd)) return null;
  try {
    if (blobEnabled()) {
      const { blobs } = await list({ prefix: basDd ? `${PREFIX}${basDd}.json` : PREFIX });
      const target = blobs.sort((a, b) => b.pathname.localeCompare(a.pathname))[0];
      if (!target) return null;
      const res = await fetch(target.url, { cache: "no-store" });
      return (await res.json()) as KrxSnapshot;
    }
    const fs = await devFs();
    const files = (await fs.readdir(DEV_DIR)).filter((f) => /^\d{8}\.json$/.test(f)).sort().reverse();
    const file = basDd ? `${basDd}.json` : files[0];
    if (!file || !files.includes(file)) return null;
    return JSON.parse(await fs.readFile(`${DEV_DIR}/${file}`, "utf8")) as KrxSnapshot;
  } catch {
    return null;
  }
}

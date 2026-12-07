// 계정별 사용자 데이터 저장소 (서버 전용, Upstash — 로컬 개발은 .auth-store/ 파일).
// 키마다 따로 저장(userdata/<계정>/<키>.json = { value, at }) → 두 값이 동시에 바뀌어도 서로 덮어쓰지 않음.
// 첫 로그인 합치기 전 원본은 userdata-backup:<계정> 목록에 180일 보관.
import { appendToList, getMany, putText, readList, storeEnabled } from "@/lib/server/objectStore";
import { SYNC_KEYS, type SyncData, type SyncKey } from "./schema";

const DEV_DIR = ".auth-store";
const BACKUP_TTL = 180 * 86400;
const itemKey = (id: string, key: SyncKey) => `userdata/${id}/${key}.json`;
const backupKey = (id: string) => `userdata-backup:${id}`;

async function devFs() {
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return fs;
}
const devPath = (key: string) => `${DEV_DIR}/${key.replace(/[\/:]/g, "__")}`;

export interface StoredUserData {
  data: SyncData;
  at: Partial<Record<SyncKey, number>>;
}

export async function loadUserData(id: string): Promise<StoredUserData> {
  const keys = SYNC_KEYS.map((k) => itemKey(id, k));
  let texts: (string | null)[];
  if (storeEnabled()) texts = await getMany(keys);
  else {
    const fs = await devFs();
    texts = await Promise.all(keys.map((k) => fs.readFile(devPath(k), "utf8").catch(() => null)));
  }
  const out: StoredUserData = { data: {}, at: {} };
  SYNC_KEYS.forEach((k, i) => {
    const t = texts[i];
    if (!t) return;
    try {
      const item = JSON.parse(t) as { value: unknown; at: number };
      out.data[k] = item.value;
      out.at[k] = item.at;
    } catch {
      // 깨진 값은 없는 것으로
    }
  });
  return out;
}

export async function saveUserValue(id: string, key: SyncKey, value: unknown, at = Date.now()): Promise<number> {
  const text = JSON.stringify({ value, at });
  if (storeEnabled()) await putText(itemKey(id, key), text);
  else await (await devFs()).writeFile(devPath(itemKey(id, key)), text, "utf8");
  return at;
}

/** 합치기 전 원본 백업 (계정 값 + 기기 값) */
export async function backupUserData(id: string, entry: { reason: string; server: SyncData; local: SyncData }): Promise<void> {
  const text = JSON.stringify({ at: Date.now(), ...entry });
  if (storeEnabled()) await appendToList(backupKey(id), text, BACKUP_TTL);
  else await (await devFs()).appendFile(devPath(backupKey(id)), text + "\n", "utf8");
}

export async function readBackups(id: string): Promise<unknown[]> {
  let lines: string[];
  if (storeEnabled()) lines = await readList(backupKey(id));
  else lines = ((await (await devFs()).readFile(devPath(backupKey(id)), "utf8").catch(() => "")) as string).split("\n").filter(Boolean);
  return lines.map((l) => {
    try {
      return JSON.parse(l);
    } catch {
      return null;
    }
  });
}

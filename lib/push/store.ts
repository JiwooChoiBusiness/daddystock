// 푸시 기기 레코드 저장소 (서버 전용).
// 프로덕션: Upstash Redis (lib/server/objectStore).
// 로컬 개발: .push-store/ 파일 폴백 — 파이프라인 전체를 로컬에서 테스트 가능.
import { deleteKeys, getMany, listKeys, putText, storeEnabled } from "@/lib/server/objectStore";
import type { PushDeviceRecord } from "./types";

const PREFIX = "push-devices/";

// --- 로컬 파일 폴백 (dev 전용) ---
const DEV_DIR = ".push-store";

async function devFs() {
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return fs;
}

export async function saveDevice(record: PushDeviceRecord): Promise<void> {
  const body = JSON.stringify(record);
  if (storeEnabled()) {
    await putText(`${PREFIX}${record.id}.json`, body);
  } else {
    const fs = await devFs();
    await fs.writeFile(`${DEV_DIR}/${record.id}.json`, body, "utf8");
  }
}

export async function deleteDevice(id: string): Promise<void> {
  if (storeEnabled()) {
    await deleteKeys([`${PREFIX}${id}.json`]);
  } else {
    const fs = await devFs();
    await fs.unlink(`${DEV_DIR}/${id}.json`).catch(() => {});
  }
}

export async function getAllDevices(): Promise<PushDeviceRecord[]> {
  if (storeEnabled()) {
    const texts = await getMany(await listKeys(PREFIX));
    const records = texts.map((text) => {
      try {
        return text ? (JSON.parse(text) as PushDeviceRecord) : null;
      } catch {
        return null;
      }
    });
    return records.filter((r): r is PushDeviceRecord => !!r?.id && !!r.subscription?.endpoint);
  }
  const fs = await devFs();
  const files = await fs.readdir(DEV_DIR).catch(() => [] as string[]);
  const records: PushDeviceRecord[] = [];
  for (const f of files) {
    if (!f.endsWith(".json")) continue;
    try {
      records.push(JSON.parse(await fs.readFile(`${DEV_DIR}/${f}`, "utf8")));
    } catch {
      // 손상 파일 무시
    }
  }
  return records;
}

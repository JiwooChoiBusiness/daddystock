// 푸시 기기 레코드 저장소 (서버 전용).
// 프로덕션: Vercel Blob (BLOB_READ_WRITE_TOKEN 존재 시).
// 로컬 개발: .push-store/ 파일 폴백 — 파이프라인 전체를 로컬에서 테스트 가능.
import { del, list } from "@vercel/blob";
import { blobEnabled, getPrivateText, putPrivateText } from "@/lib/server/blobText";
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
  if (blobEnabled()) {
    await putPrivateText(`${PREFIX}${record.id}.json`, body);
  } else {
    const fs = await devFs();
    await fs.writeFile(`${DEV_DIR}/${record.id}.json`, body, "utf8");
  }
}

export async function deleteDevice(id: string): Promise<void> {
  if (blobEnabled()) {
    const { blobs } = await list({ prefix: `${PREFIX}${id}.json` });
    await Promise.all(blobs.map((b) => del(b.url)));
  } else {
    const fs = await devFs();
    await fs.unlink(`${DEV_DIR}/${id}.json`).catch(() => {});
  }
}

export async function getAllDevices(): Promise<PushDeviceRecord[]> {
  if (blobEnabled()) {
    const { blobs } = await list({ prefix: PREFIX });
    const records = await Promise.all(
      blobs.map(async (b) => {
        try {
          const text = await getPrivateText(b.pathname);
          return text ? (JSON.parse(text) as PushDeviceRecord) : null;
        } catch {
          return null;
        }
      })
    );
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

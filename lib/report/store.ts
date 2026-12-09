// 리포트 저장 (계정별). 운영: Upstash / 로컬: .report-store 파일.
// 키: report/<계정>/<id>.json (본문: 상태·대화·버전 목록) · report-ver/<계정>/<id>/<n>.json (버전 스냅, HTML 만) · report-index/<계정>.json (목록)
import { deleteKeys, getText, putText, storeEnabled } from "@/lib/server/objectStore";
import { MAX_MESSAGES, MAX_VERSIONS, type ReportDoc, type ReportListItem, type ReportState, type Snap } from "./types";

const DEV_DIR = ".report-store";
const docKey = (owner: string, id: string) => `report/${owner}/${id}.json`;
const verKey = (owner: string, id: string, n: number) => `report-ver/${owner}/${id}/${n}.json`;
const indexKey = (owner: string) => `report-index/${owner}.json`;

async function devPath(key: string) {
  const path = await import("node:path");
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return { fs, file: path.join(DEV_DIR, key.replace(/[/\\]/g, "__")) };
}
async function read(key: string): Promise<string | null> {
  if (storeEnabled()) return getText(key);
  const { fs, file } = await devPath(key);
  return fs.readFile(file, "utf8").catch(() => null);
}
async function write(key: string, text: string): Promise<void> {
  if (storeEnabled()) return putText(key, text);
  const { fs, file } = await devPath(key);
  await fs.writeFile(file, text, "utf8");
}
async function remove(keys: string[]): Promise<void> {
  if (!keys.length) return;
  if (storeEnabled()) return deleteKeys(keys);
  for (const k of keys) {
    const { fs, file } = await devPath(k);
    await fs.rm(file, { force: true });
  }
}
const parse = <T>(t: string | null): T | null => {
  if (!t) return null;
  try {
    return JSON.parse(t) as T;
  } catch {
    return null;
  }
};

export const snapOf = (s: ReportState): Snap => ({ title: s.title, html: s.html, summary: s.summary });
export const sameSnap = (a: Snap, b: Snap) => a.title === b.title && a.html === b.html && a.summary === b.summary;

export async function listReports(owner: string): Promise<ReportListItem[]> {
  return parse<ReportListItem[]>(await read(indexKey(owner))) ?? [];
}

async function saveIndex(owner: string, items: ReportListItem[]) {
  await write(indexKey(owner), JSON.stringify(items.sort((a, b) => b.updated - a.updated)));
}

export async function loadReport(owner: string, id: string): Promise<ReportDoc | null> {
  if (!/^r_[a-z0-9]{6,20}$/.test(id)) return null;
  const doc = parse<ReportDoc>(await read(docKey(owner, id)));
  return doc && doc.owner === owner ? doc : null;
}

export async function saveReport(doc: ReportDoc): Promise<void> {
  doc.updated = Date.now();
  doc.messages = doc.messages.slice(-MAX_MESSAGES);
  await write(docKey(doc.owner, doc.id), JSON.stringify(doc));
  const items = (await listReports(doc.owner)).filter((x) => x.id !== doc.id);
  items.push({ id: doc.id, title: doc.state.title, summary: doc.state.summary, updated: doc.updated, versions: doc.versions.length });
  await saveIndex(doc.owner, items);
}

export function newReport(owner: string, title: string): ReportDoc {
  const id = `r_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const now = Date.now();
  return { id, owner, state: { title, html: "", summary: "", sources: [] }, messages: [], versions: [], nextVer: 1, created: now, updated: now, publishedVer: null };
}

export async function deleteReport(owner: string, id: string): Promise<void> {
  const doc = await loadReport(owner, id);
  if (!doc) return;
  await remove([docKey(owner, id), ...doc.versions.map((v) => verKey(owner, id, v.n))]);
  await saveIndex(
    owner,
    (await listReports(owner)).filter((x) => x.id !== id)
  );
}

/** 새 버전 (스냅 따로 저장). 상한을 넘으면 가장 옛 버전부터 지움 — 번호는 이어서 */
export async function pushVersion(doc: ReportDoc, label: string): Promise<number> {
  const n = doc.nextVer++;
  await write(verKey(doc.owner, doc.id, n), JSON.stringify(snapOf(doc.state)));
  doc.versions.push({ n, label, at: Date.now() });
  const drop = doc.versions.length > MAX_VERSIONS ? doc.versions.splice(0, doc.versions.length - MAX_VERSIONS) : [];
  await remove(drop.filter((v) => v.n !== doc.publishedVer).map((v) => verKey(doc.owner, doc.id, v.n)));
  return n;
}

export async function loadSnap(doc: ReportDoc, n: number): Promise<Snap | null> {
  if (!doc.versions.some((v) => v.n === n)) return null;
  return parse<Snap>(await read(verKey(doc.owner, doc.id, n)));
}

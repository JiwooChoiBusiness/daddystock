// 리포트 저장 (계정별). 운영: Upstash / 로컬: .report-store 파일.
// 키: report/<계정>/<id>.json (본문: 상태·대화·버전 목록) · report-ver/<계정>/<id>/<n>.json (버전 스냅, HTML 만) · report-index/<계정>.json (목록)
import { deleteKeys, getText, putText, storeEnabled } from "@/lib/server/objectStore";
import { MAX_HOME, MAX_MESSAGES, MAX_VERSIONS, type HomeItem, type ReportDoc, type ReportListItem, type ReportState, type Snap } from "./types";

const DEV_DIR = ".report-store";
const docKey = (owner: string, id: string) => `report/${owner}/${id}.json`;
const verKey = (owner: string, id: string, n: number) => `report-ver/${owner}/${id}/${n}.json`;
const indexKey = (owner: string) => `report-index/${owner}.json`;
const wsKey = (owner: string) => `report-ws/${owner}.json`;
const homeKey = (owner: string) => `report-home/${owner}.json`;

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
  items.push({ id: doc.id, title: doc.state.title, summary: doc.state.summary, updated: doc.updated, versions: doc.versions.length, ws: doc.ws, published: doc.publishedVer ?? null });
  await saveIndex(doc.owner, items);
  // 홈 탭 이름도 제목을 따라감
  const home = await listHome(doc.owner);
  const h = home.find((x) => x.id === doc.id);
  if (h && h.title !== doc.state.title) {
    h.title = doc.state.title;
    await write(homeKey(doc.owner), JSON.stringify(home));
  }
}

// ───────── 워크스페이스 (이름만 있는 묶음) ─────────

export async function listWorkspaces(owner: string): Promise<string[]> {
  return parse<string[]>(await read(wsKey(owner))) ?? [];
}
export async function saveWorkspaces(owner: string, list: string[]): Promise<void> {
  await write(wsKey(owner), JSON.stringify([...new Set(list.map((x) => x.trim()).filter(Boolean))].slice(0, 30)));
}

// ───────── 홈 게시 (계정별, 최대 6개) ─────────

export async function listHome(owner: string): Promise<HomeItem[]> {
  return parse<HomeItem[]>(await read(homeKey(owner))) ?? [];
}

/** 게시 (이미 있으면 버전만 바꿈). 가득 차면 false */
export async function publish(doc: ReportDoc, ver: number): Promise<boolean> {
  const home = await listHome(doc.owner);
  const h = home.find((x) => x.id === doc.id);
  if (h) Object.assign(h, { ver, title: doc.state.title });
  else if (home.length >= MAX_HOME) return false;
  else home.push({ id: doc.id, ver, title: doc.state.title });
  doc.publishedVer = ver;
  await write(homeKey(doc.owner), JSON.stringify(home));
  await saveReport(doc);
  return true;
}

/** 홈 카드 순서 바꾸기 (목록에 있는 것만, 빠진 것은 뒤에 그대로) */
export async function reorderHome(owner: string, ids: string[]): Promise<HomeItem[]> {
  const home = await listHome(owner);
  const byId = new Map(home.map((x) => [x.id, x]));
  const next = [...ids.filter((id) => byId.has(id)).map((id) => byId.get(id)!), ...home.filter((x) => !ids.includes(x.id))];
  const uniq = next.filter((x, i) => next.findIndex((y) => y.id === x.id) === i);
  await write(homeKey(owner), JSON.stringify(uniq));
  return uniq;
}

export async function unpublish(doc: ReportDoc): Promise<void> {
  await write(homeKey(doc.owner), JSON.stringify((await listHome(doc.owner)).filter((x) => x.id !== doc.id)));
  doc.publishedVer = null;
  await saveReport(doc);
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
  await write(homeKey(owner), JSON.stringify((await listHome(owner)).filter((x) => x.id !== id)));
  await saveIndex(
    owner,
    (await listReports(owner)).filter((x) => x.id !== id)
  );
}

/** 새 버전 (스냅 따로 저장). 상한을 넘으면 가장 옛 버전부터 지움 — 번호는 이어서, 홈에 게시한 버전은 남김 */
export async function pushVersion(doc: ReportDoc, label: string): Promise<number> {
  const n = doc.nextVer++;
  await write(verKey(doc.owner, doc.id, n), JSON.stringify(snapOf(doc.state)));
  doc.versions.push({ n, label, at: Date.now() });
  const drop: number[] = [];
  while (doc.versions.length > MAX_VERSIONS) {
    const i = doc.versions.findIndex((v) => v.n !== doc.publishedVer);
    if (i < 0) break;
    drop.push(doc.versions.splice(i, 1)[0].n);
  }
  await remove(drop.map((x) => verKey(doc.owner, doc.id, x)));
  return n;
}

export async function loadSnap(doc: ReportDoc, n: number): Promise<Snap | null> {
  if (!doc.versions.some((v) => v.n === n)) return null;
  return parse<Snap>(await read(verKey(doc.owner, doc.id, n)));
}

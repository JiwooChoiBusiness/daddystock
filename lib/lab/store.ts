// 실험실 저장 (계정별) — 전략 = 대화 + 버전(규칙) + 입혀 본 종목 기록 + 여러 종목 실행 기록
import { deleteKeys, getText, putText, storeEnabled } from "@/lib/server/objectStore";
import type { Rule } from "./sim";
import type { BulkRow, BulkSummary } from "./bulk";
import type { Universe } from "./data";

export interface LabVersion {
  n: number;
  rule: Rule;
  at: number;
}
export interface LabMsg {
  role: "user" | "ai";
  text: string;
  n?: number; // 이 답에서 생긴 버전
  options?: string[];
  at: number;
}
export interface TriedSummary {
  trades: number;
  winRate: number;
  totalRet: number;
  holdRet: number;
  from: string;
  to: string;
}
export interface Tried {
  code: string;
  name: string;
  n: number;
  years: number;
  at: number;
  s: TriedSummary;
}
export interface RunMeta {
  id: string;
  n: number;
  universe: Universe;
  label: string;
  at: number;
  from: string;
  to: string;
  s: BulkSummary;
}
export interface Strategy {
  id: string;
  title: string;
  created: number;
  updated: number;
  code: string;
  name: string;
  market: "KOSPI" | "KOSDAQ";
  versions: LabVersion[];
  chat: LabMsg[];
  tried: Tried[];
  runs: RunMeta[];
}
export interface LabIndexItem {
  id: string;
  title: string;
  updated: number;
  code: string;
  name: string;
  n: number;
  rule: Rule | null;
  last: (TriedSummary & { name: string }) | null;
  tried: number;
  runs: number;
}
export interface BulkRun extends RunMeta {
  rule: Rule;
  rows: BulkRow[];
}

const DEV_DIR = ".lab-store";
const idxKey = (o: string) => `lab/${o}/index.json`;
const sKey = (o: string, id: string) => `lab/${o}/s/${id}.json`;
const runKey = (o: string, id: string) => `lab/${o}/run/${id}.json`;

async function devFile(key: string) {
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return { fs, file: `${DEV_DIR}/${key.replace(/[/\\]/g, "__")}` };
}
async function read(key: string): Promise<string | null> {
  if (storeEnabled()) return getText(key);
  const { fs, file } = await devFile(key);
  return fs.readFile(file, "utf8").catch(() => null);
}
async function write(key: string, text: string): Promise<void> {
  if (storeEnabled()) return putText(key, text);
  const { fs, file } = await devFile(key);
  await fs.writeFile(file, text, "utf8");
}
async function remove(keys: string[]): Promise<void> {
  if (storeEnabled()) return deleteKeys(keys);
  for (const k of keys) {
    const { fs, file } = await devFile(k);
    await fs.rm(file, { force: true });
  }
}
const json = <T>(t: string | null, d: T): T => {
  try {
    return t ? (JSON.parse(t) as T) : d;
  } catch {
    return d;
  }
};

export const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const currentRule = (s: Strategy): Rule | null => s.versions.at(-1)?.rule ?? null;

export async function listLab(owner: string): Promise<LabIndexItem[]> {
  return json<LabIndexItem[]>(await read(idxKey(owner)), []);
}

export async function getStrategy(owner: string, id: string): Promise<Strategy | null> {
  if (!/^s[a-z0-9]{6,20}$/.test(id)) return null;
  return json<Strategy | null>(await read(sKey(owner, id)), null);
}

function indexItem(s: Strategy): LabIndexItem {
  const t = s.tried[0];
  return { id: s.id, title: s.title, updated: s.updated, code: s.code, name: s.name, n: s.versions.length, rule: currentRule(s), last: t ? { ...t.s, name: t.name } : null, tried: new Set(s.tried.map((x) => x.code)).size, runs: s.runs.length };
}

export async function saveStrategy(owner: string, s: Strategy): Promise<void> {
  s.updated = Date.now();
  s.chat = s.chat.slice(-60);
  s.tried = s.tried.slice(0, 40);
  await write(sKey(owner, s.id), JSON.stringify(s));
  const list = (await listLab(owner)).filter((x) => x.id !== s.id);
  await write(idxKey(owner), JSON.stringify([indexItem(s), ...list].slice(0, 100)));
}

export async function deleteStrategy(owner: string, id: string): Promise<void> {
  const s = await getStrategy(owner, id);
  await remove([sKey(owner, id), ...(s?.runs ?? []).map((r) => runKey(owner, r.id))]);
  await write(idxKey(owner), JSON.stringify((await listLab(owner)).filter((x) => x.id !== id)));
}

export async function saveRun(owner: string, run: BulkRun): Promise<void> {
  await write(runKey(owner, run.id), JSON.stringify(run));
}
export async function getRun(owner: string, id: string): Promise<BulkRun | null> {
  if (!/^r[a-z0-9]{6,20}$/.test(id)) return null;
  return json<BulkRun | null>(await read(runKey(owner, id)), null);
}
export async function deleteRuns(owner: string, ids: string[]): Promise<void> {
  if (ids.length) await remove(ids.map((id) => runKey(owner, id)));
}

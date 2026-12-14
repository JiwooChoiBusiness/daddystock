// 인플루언서·소식 저장 (서버 전용). 키: feed/sources.json · feed/items/<사람>.json(최근 300개 — 맞았는지 기록이 쌓이게, 요약 뒤 설명은 비움) · feed/news.json(200개)
// · feed/stats.json · feed/requests.json · feed/prefs/<계정>.json — 로컬은 .lab-store 파일
import { getText, putText, storeEnabled } from "@/lib/server/objectStore";
import { DEFAULT_SOURCES, type FeedItem, type FeedRequest, type FeedSource, type NewsItem, type SourceStats } from "./types";

const DEV_DIR = ".lab-store";
export const KEEP_ITEMS = 300;
export const KEEP_NEWS = 200;

async function devFile(k: string) {
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return { fs, file: `${DEV_DIR}/${k.replace(/[/\\]/g, "__")}` };
}
async function readJson<T>(key: string): Promise<T | null> {
  let t: string | null;
  if (storeEnabled()) t = await getText(key);
  else {
    const { fs, file } = await devFile(key);
    t = await fs.readFile(file, "utf8").catch(() => null);
  }
  return t ? (JSON.parse(t) as T) : null;
}
async function writeJson(key: string, v: unknown): Promise<void> {
  const t = JSON.stringify(v);
  if (storeEnabled()) return putText(key, t);
  const { fs, file } = await devFile(key);
  await fs.writeFile(file, t, "utf8");
}

export const newFeedId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 사람 목록 (처음이면 기본 10명) */
export async function loadSources(): Promise<FeedSource[]> {
  const s = await readJson<FeedSource[]>("feed/sources.json");
  if (s) return s.sort((a, b) => a.order - b.order);
  const now = Date.now();
  const seeded = DEFAULT_SOURCES.map((x) => ({ ...x, addedAt: now }));
  await writeJson("feed/sources.json", seeded);
  return seeded;
}
export const saveSources = (s: FeedSource[]) => writeJson("feed/sources.json", s);

export const loadItems = async (sourceId: string) => (await readJson<FeedItem[]>(`feed/items/${sourceId}.json`)) ?? [];
export const saveItems = (sourceId: string, items: FeedItem[]) => writeJson(`feed/items/${sourceId}.json`, items.sort((a, b) => b.publishedAt - a.publishedAt).slice(0, KEEP_ITEMS));

export const loadNews = async () => (await readJson<NewsItem[]>("feed/news.json")) ?? [];
export const saveNews = (n: NewsItem[]) => writeJson("feed/news.json", n.sort((a, b) => b.publishedAt - a.publishedAt).slice(0, KEEP_NEWS));

export const loadStats = async () => (await readJson<Record<string, SourceStats>>("feed/stats.json")) ?? {};
export const saveStats = (s: Record<string, SourceStats>) => writeJson("feed/stats.json", s);

export const loadRequests = async () => (await readJson<FeedRequest[]>("feed/requests.json")) ?? [];
export const saveRequests = (r: FeedRequest[]) => writeJson("feed/requests.json", r.slice(0, 300));

/** 홈에 보일 사람 (순서대로). null = 아직 안 정함 → 기본 목록 앞 몇 명 */
export const loadPrefs = (account: string) => readJson<{ follow: string[] }>(`feed/prefs/${account}.json`);
export const savePrefs = (account: string, follow: string[]) => writeJson(`feed/prefs/${account}.json`, { follow: follow.slice(0, 30) });

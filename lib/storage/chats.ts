// 데이터 비서 채팅 기록 — 이 기기 브라우저의 IndexedDB에만 저장 (서버·AI에는 저장하지 않음).
// localStorage(약 5MB, 관심종목·진입가와 공유)와 공간을 나누려고 IndexedDB를 쓴다 — 큰 종목 목록도 그대로 저장 가능.
// 지금 대화(currentId)는 새로고침·화면 이동 뒤에도 이어지고, 지난 대화는 최근 MAX_CHATS개까지 남긴다.

import { GUEST_DB_NAME, isGuestBrowser } from "@/lib/auth/guestClient";

export interface StoredChat<M = unknown> {
  id: string;
  title: string; // 첫 질문
  createdAt: number;
  updatedAt: number;
  /** 마지막 답의 데이터 기준일 (YYYYMMDD) */
  basDd?: string;
  msgs: M[];
}

export const MAX_CHATS = 20;
export const MAX_MSGS = 40; // 대화 하나에 남길 메시지 수 (오래된 것부터 잘라냄)

const DB_NAME = "daddystock"; // 3분 체험 게스트는 GUEST_DB_NAME
const DB_VERSION = 1;
const CHATS = "chats";
const META = "meta";
const LEGACY_KEY = "td.v1.chats"; // 예전 localStorage 저장분 → 처음 열 때 옮김

export const newChatId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let dbPromise: Promise<IDBDatabase | null> | null = null;

/** DB 열기 (없으면 만들기). IndexedDB를 못 쓰는 환경이면 null → 저장 없이 동작 */
function db(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  const opened = new Promise<IDBDatabase | null>((resolve) => {
    if (typeof indexedDB === "undefined") return resolve(null);
    try {
      const req = indexedDB.open(isGuestBrowser() ? GUEST_DB_NAME : DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains(CHATS)) d.createObjectStore(CHATS, { keyPath: "id" });
        if (!d.objectStoreNames.contains(META)) d.createObjectStore(META);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  dbPromise = opened.then(async (d) => {
    if (d && !isGuestBrowser()) await migrateLegacy(d);
    return d;
  });
  return dbPromise;
}

/** 요청 하나를 Promise로 */
function run<T>(d: IDBDatabase, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    let out: T | undefined;
    if (req) req.onsuccess = () => (out = req.result);
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

/** 예전 localStorage 기록을 한 번 옮기고 지운다 */
async function migrateLegacy(d: IDBDatabase) {
  if (typeof localStorage === "undefined") return;
  const raw = localStorage.getItem(LEGACY_KEY);
  if (!raw) return;
  try {
    const old = JSON.parse(raw) as { currentId: string | null; chats: StoredChat[] };
    for (const c of old.chats ?? []) await run(d, CHATS, "readwrite", (s) => s.put(c));
    if (old.currentId) await run(d, META, "readwrite", (s) => s.put(old.currentId, "currentId"));
    localStorage.removeItem(LEGACY_KEY);
  } catch {
    // 옮기다 실패하면 다음에 다시 시도
  }
}

/** 지난 대화 전체 (최근 것이 앞) */
export async function listChats<M>(): Promise<StoredChat<M>[]> {
  const d = await db();
  if (!d) return [];
  const all = ((await run<StoredChat<M>[]>(d, CHATS, "readonly", (s) => s.getAll() as IDBRequest<StoredChat<M>[]>)) ?? []) as StoredChat<M>[];
  return all.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getCurrentChatId(): Promise<string | null> {
  const d = await db();
  if (!d) return null;
  return ((await run<string>(d, META, "readonly", (s) => s.get("currentId") as IDBRequest<string>)) as string | undefined) ?? null;
}

export async function setCurrentChat(id: string | null): Promise<void> {
  const d = await db();
  if (!d) return;
  await run(d, META, "readwrite", (s) => {
    if (id) s.put(id, "currentId");
    else s.delete("currentId");
  });
}

/** 대화 저장(없으면 추가) — 지금 대화로 지정하고, 최근 MAX_CHATS개만 남긴다 */
export async function saveChat<M extends { role: string; text: string }>(id: string, msgs: M[], basDd?: string): Promise<void> {
  const d = await db();
  if (!d) return;
  const prev = (await run<StoredChat<M>>(d, CHATS, "readonly", (s) => s.get(id) as IDBRequest<StoredChat<M>>)) as StoredChat<M> | undefined;
  const now = Date.now();
  const firstQ = msgs.find((m) => m.role === "user")?.text ?? "대화";
  const chat: StoredChat<M> = {
    id,
    title: prev?.title ?? firstQ.slice(0, 40),
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
    basDd: basDd ?? prev?.basDd,
    msgs: msgs.slice(-MAX_MSGS),
  };
  await run(d, CHATS, "readwrite", (s) => s.put(chat));
  await setCurrentChat(id);
  const all = await listChats();
  for (const old of all.slice(MAX_CHATS)) await run(d, CHATS, "readwrite", (s) => s.delete(old.id));
}

export async function deleteChat(id: string): Promise<void> {
  const d = await db();
  if (!d) return;
  await run(d, CHATS, "readwrite", (s) => s.delete(id));
  if ((await getCurrentChatId()) === id) await setCurrentChat(null);
}

/** 테스트용: 열린 DB 핸들 초기화 */
export function __resetForTest() {
  dbPromise = null;
}

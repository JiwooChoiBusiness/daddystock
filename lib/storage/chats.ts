// 데이터 비서 채팅 기록 — 이 기기 브라우저(localStorage)에만 저장. 서버·AI에는 저장하지 않는다.
// 지금 대화(currentId)는 새로고침·화면 이동 뒤에도 이어지고, 지난 대화는 최근 MAX_CHATS개까지 남긴다.
import { storageGet, storageSet } from "./store";

export interface StoredChat<M = unknown> {
  id: string;
  title: string; // 첫 질문
  createdAt: number;
  updatedAt: number;
  /** 마지막 답의 데이터 기준일 (YYYYMMDD) */
  basDd?: string;
  msgs: M[];
}

export interface ChatStore<M = unknown> {
  currentId: string | null;
  chats: StoredChat<M>[]; // 최근 대화가 앞
}

export const CHATS_KEY = "chats";
export const EMPTY_CHATS: ChatStore = { currentId: null, chats: [] };
export const MAX_CHATS = 20;
export const MAX_MSGS = 40; // 대화 하나에 남길 메시지 수 (오래된 것부터 잘라냄)

export const newChatId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function getChats<M>(): ChatStore<M> {
  return storageGet<ChatStore>(CHATS_KEY, EMPTY_CHATS) as ChatStore<M>;
}

/** 대화 저장(없으면 추가) — 맨 앞으로 옮기고 지금 대화로 지정. 저장은 항상 새 객체로 */
export function saveChat<M extends { role: string; text: string }>(id: string, msgs: M[], basDd?: string): void {
  const store = getChats<M>();
  const prev = store.chats.find((c) => c.id === id);
  const now = Date.now();
  const kept = msgs.slice(-MAX_MSGS);
  const firstQ = msgs.find((m) => m.role === "user")?.text ?? "대화";
  const chat: StoredChat<M> = {
    id,
    title: prev?.title ?? firstQ.slice(0, 40),
    createdAt: prev?.createdAt ?? now,
    updatedAt: now,
    basDd: basDd ?? prev?.basDd,
    msgs: kept,
  };
  storageSet(CHATS_KEY, { currentId: id, chats: [chat, ...store.chats.filter((c) => c.id !== id)].slice(0, MAX_CHATS) });
}

export function setCurrentChat(id: string | null): void {
  const store = getChats();
  storageSet(CHATS_KEY, { ...store, currentId: id });
}

export function deleteChat(id: string): void {
  const store = getChats();
  storageSet(CHATS_KEY, { currentId: store.currentId === id ? null : store.currentId, chats: store.chats.filter((c) => c.id !== id) });
}

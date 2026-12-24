// 관심종목·진입가·화면 설정·종목별 필터를 로그인한 계정(서버)과 맞추기 — 브라우저 전용.
// - 이 브라우저에서 처음 로그인: 기기 값 + 계정 값을 합쳐(서버가 합치기 전 백업) 양쪽에 반영
// - 그 뒤: 열 때·화면으로 돌아올 때 계정 값을 받아오고, 바꾸면 0.8초 뒤 계정에 저장
// - 못 올린 변경은 td.v1.syncPending에 남겨 두었다가 다음에 먼저 올림 (받아오기가 덮어쓰지 않게)
// 화면 코드는 그대로 storageGet/storageSet만 쓴다.
import { storageSet, subscribeWrites } from "./store";
import { isSyncKey, SYNC_KEYS, type SyncData, type SyncKey } from "@/lib/userdata/schema";

const ACCOUNT_LS = "td.v1.syncAccount"; // 이 브라우저가 맞춰 둔 계정 id
const PENDING_LS = "td.v1.syncPending"; // 아직 못 올린 키
const PULL_GAP_MS = 30_000;

export type SyncStatus = { state: "off" | "syncing" | "ok" | "error"; at?: number };
let status: SyncStatus = { state: "off" };
const statusListeners = new Set<() => void>();
const setStatus = (s: SyncStatus) => {
  status = s;
  statusListeners.forEach((l) => l());
};
export const getSyncStatus = () => status;
export const subscribeSyncStatus = (l: () => void) => {
  statusListeners.add(l);
  return () => {
    statusListeners.delete(l);
  };
};

let account: string | null = null;
let starting = false;
let applying = false;
let lastPull = 0;
const timers = new Map<SyncKey, ReturnType<typeof setTimeout>>();

const lsGet = (k: string) => {
  try {
    return window.localStorage.getItem(k);
  } catch {
    return null;
  }
};
const lsSet = (k: string, v: string | null) => {
  try {
    if (v == null) window.localStorage.removeItem(k);
    else window.localStorage.setItem(k, v);
  } catch {
    // 무시
  }
};
const pending = (): SyncKey[] => {
  try {
    return (JSON.parse(lsGet(PENDING_LS) ?? "[]") as unknown[]).filter(isSyncKey);
  } catch {
    return [];
  }
};
const setPending = (keys: SyncKey[]) => lsSet(PENDING_LS, keys.length ? JSON.stringify([...new Set(keys)]) : null);

/** 이 기기에 저장된 값 그대로 (storageGet은 기본값까지 캐시해서 화면 쪽 기본값과 섞이면 안 되므로 직접 읽음) */
function readLocal(key: SyncKey): unknown {
  try {
    const raw = lsGet(`td.v1.${key}`);
    return raw == null ? undefined : (JSON.parse(raw) as unknown);
  } catch {
    return undefined;
  }
}

/** 이 기기에 저장된 값 (없는 키는 빠짐) */
function localData(): SyncData {
  const out: SyncData = {};
  for (const k of SYNC_KEYS) {
    const v = readLocal(k);
    if (v !== undefined && v !== null) out[k] = v;
  }
  return out;
}

/** 계정 값을 이 기기에 반영 (올리기는 하지 않음). 계정에 없는 키는 기기 값 유지 */
function apply(data: SyncData) {
  applying = true;
  try {
    for (const k of SYNC_KEYS) {
      if (data[k] === undefined) continue;
      if (JSON.stringify(readLocal(k)) !== JSON.stringify(data[k])) storageSet(k, data[k]);
    }
  } finally {
    applying = false;
  }
}

async function push(key: SyncKey): Promise<boolean> {
  const value = readLocal(key);
  if (value === undefined) return true;
  try {
    const res = await fetch("/api/user/data", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, value }) });
    if (res.status === 401) {
      stop();
      return false;
    }
    if (!res.ok) return res.status === 400; // 형식 거부는 다시 보내도 같음
    setPending(pending().filter((k) => k !== key));
    setStatus({ state: "ok", at: Date.now() });
    return true;
  } catch {
    setStatus({ state: "error", at: status.at });
    return false;
  }
}

async function pushPending(): Promise<boolean> {
  for (const k of pending()) if (!(await push(k))) return false;
  return true;
}

async function pull() {
  const res = await fetch("/api/user/data", { cache: "no-store" });
  if (res.status === 401) return stop();
  if (!res.ok) throw new Error(String(res.status));
  const body = (await res.json()) as { data?: SyncData };
  apply(body.data ?? {});
  lastPull = Date.now();
  setStatus({ state: "ok", at: lastPull });
}

/** 다른 기기에서 바꾼 것 받아오기 (못 올린 변경이 있으면 먼저 올림) */
async function refresh() {
  if (!account) return;
  try {
    if (await pushPending()) await pull();
  } catch {
    setStatus({ state: "error", at: status.at });
  }
}

function stop() {
  account = null;
  setStatus({ state: "off" });
}

function onWrite(key: string) {
  if (!account || applying || !isSyncKey(key)) return;
  setPending([...pending(), key]);
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(() => void push(key), 800));
}

let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  subscribeWrites(onWrite);
  const again = () => {
    if (document.visibilityState === "visible" && Date.now() - lastPull > PULL_GAP_MS) void refresh();
  };
  document.addEventListener("visibilitychange", again);
  window.addEventListener("online", () => void refresh());
}

/** 앱 시작·화면 이동 때 호출 — 로그인돼 있으면 한 번 맞추고 이후 자동 */
export async function startSync(): Promise<void> {
  if (typeof window === "undefined" || account || starting) return;
  starting = true;
  try {
    const me = (await fetch("/api/auth/me", { cache: "no-store" }).then((r) => r.json())) as { account?: { id: string; guest?: boolean } | null };
    const id = me.account?.id;
    if (!id || me.account?.guest) return; // 게스트는 이 기기에만 (계정에 맞출 게 없음)
    wire();
    setStatus({ state: "syncing", at: status.at });
    const prev = lsGet(ACCOUNT_LS);
    if (prev === id) {
      account = id;
      await refresh();
      return;
    }
    if (!prev) {
      // 이 브라우저에서 처음: 기기 값과 계정 값을 합침 (서버가 합치기 전 원본 백업)
      const res = await fetch("/api/user/data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ local: localData() }) });
      if (!res.ok) throw new Error(String(res.status));
      apply(((await res.json()) as { data?: SyncData }).data ?? {});
    } else {
      // 다른 계정이 쓰던 브라우저: 그 사람 값은 이미 그 계정에 있으니 이 계정 값으로 바꿈
      const res = await fetch("/api/user/data", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      applying = true;
      try {
        const data = ((await res.json()) as { data?: SyncData }).data ?? {};
        for (const k of SYNC_KEYS) storageSet(k, data[k] ?? (k === "watchlist" ? [] : {}));
      } finally {
        applying = false;
      }
    }
    lsSet(ACCOUNT_LS, id);
    setPending([]);
    account = id;
    lastPull = Date.now();
    setStatus({ state: "ok", at: lastPull });
  } catch {
    setStatus({ state: "error", at: status.at });
  } finally {
    starting = false;
  }
}

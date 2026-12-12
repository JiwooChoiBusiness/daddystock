// 모의 계좌 저장·정산 (서버 전용). 키: paper/<계정>.json — 로컬은 .lab-store 파일.
// 정산은 '확정된' 날 시세(저녁 확정 또는 아침 공식값)만 쓴다. 계좌를 열 때·저녁 작업 때 빠진 날까지 차례로 따라잡는다.
import { deleteKeys, getText, listKeys, putText, storeEnabled } from "@/lib/server/objectStore";
import { loadIndexSnapshot, loadSnapshot, priceDates } from "@/lib/krx/snapshot";
import { newAccount, settleDay, type Account, type DayBar, type Order, type Trade } from "./engine";
import { writeSettleLogs } from "./plog";

const DEV_DIR = ".lab-store";
const key = (owner: string) => `paper/${owner}.json`;

async function devFile(k: string) {
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return { fs, file: `${DEV_DIR}/${k.replace(/[/\\]/g, "__")}` };
}

async function read(owner: string): Promise<Account | null> {
  let t: string | null;
  if (storeEnabled()) t = await getText(key(owner));
  else {
    const { fs, file } = await devFile(key(owner));
    t = await fs.readFile(file, "utf8").catch(() => null);
  }
  return t ? (JSON.parse(t) as Account) : null;
}

async function write(owner: string, a: Account): Promise<void> {
  a.rev = (a.rev ?? 0) + 1;
  const t = JSON.stringify(a);
  if (storeEnabled()) return putText(key(owner), t);
  const { fs, file } = await devFile(key(owner));
  await fs.writeFile(file, t, "utf8");
}

export const newPaperId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

interface SettleEvents {
  trades: Trade[];
  rejected: Order[];
}

/** 정산 가능한(확정된) 마지막 날까지 따라잡기 — 정산한 날이 없으면 null, 있으면 그동안 생긴 체결·체결 안 된 주문 */
async function catchUp(a: Account): Promise<SettleEvents | null> {
  const dates = (await priceDates()).filter((d) => d > a.settled);
  let ev: SettleEvents | null = null;
  for (const dd of dates) {
    const snap = await loadSnapshot(dd);
    if (!snap || !(snap.final || snap.source === "openapi")) break; // 아직 확정 전 (16~18시 임시값)
    const codes = new Set([...a.holdings.map((h) => h.code), ...a.orders.filter((o) => o.status === "pending").map((o) => o.code)]);
    const bars = new Map<string, DayBar>();
    for (const r of snap.rows) if (codes.has(r.code)) bars.set(r.code, { open: r.open ?? 0, high: r.high ?? 0, low: r.low ?? 0, close: r.close, changePct: r.changePct });
    const idx = await loadIndexSnapshot(dd).catch(() => null);
    const kospi = idx?.rows.find((r) => r.family === "KOSPI" && r.name === "코스피")?.close ?? null;
    const pending = new Set(a.orders.filter((o) => o.status === "pending").map((o) => o.id));
    const trades = settleDay(a, { dd, bars, kospi }, () => newPaperId("t"));
    ev ??= { trades: [], rejected: [] };
    ev.trades.push(...trades);
    ev.rejected.push(...a.orders.filter((o) => pending.has(o.id) && o.status === "rejected"));
  }
  return ev;
}

/** 계좌 읽기 (정산까지). 없으면 null */
export async function loadPaper(owner: string): Promise<Account | null> {
  const a = await read(owner);
  if (!a) return null;
  const ev = await catchUp(a);
  if (ev) await writeSettleLogs(owner, await saveIfUnchanged(owner, a, ev));
  return a;
}

/** 읽은 뒤 다른 곳(주문·저녁 정산)이 먼저 썼으면 다시 읽어 정산만 다시 — 주문이 사라지지 않게 */
async function saveIfUnchanged(owner: string, a: Account, ev: SettleEvents): Promise<SettleEvents> {
  const now = await read(owner);
  if (now && now.rev !== a.rev) {
    const ev2 = await catchUp(now); // 저장되는 건 이쪽 정산이라 기록도 이쪽 것만
    Object.assign(a, now);
    await write(owner, now);
    return ev2 ?? { trades: [], rejected: [] };
  }
  await write(owner, a);
  return ev;
}

/** 고치기: 최신 계좌를 읽어 정산 → fn 으로 고침 → 저장 */
export async function updatePaper<T>(owner: string, fn: (a: Account) => T): Promise<{ account: Account; result: T }> {
  const a = await read(owner);
  if (!a) throw new Error("모의 계좌가 아직 없어요");
  const ev = await catchUp(a);
  const result = fn(a);
  await write(owner, a);
  if (ev) await writeSettleLogs(owner, ev);
  return { account: a, result };
}

/** 새로 시작 (있으면 처음부터 다시) — 지금까지 확정된 마지막 날 다음부터 정산 */
export async function resetPaper(owner: string, now = Date.now()): Promise<Account> {
  const dates = await priceDates();
  let settled = dates.at(-1) ?? "00000000";
  for (const d of [...dates].reverse()) {
    const s = await loadSnapshot(d);
    if (s && (s.final || s.source === "openapi")) {
      settled = d;
      break;
    }
  }
  const idx = await loadIndexSnapshot(settled).catch(() => null);
  const prev = await read(owner);
  const a = newAccount(now, settled, idx?.rows.find((r) => r.family === "KOSPI" && r.name === "코스피")?.close ?? null);
  a.rev = prev?.rev ?? 0;
  await write(owner, a);
  return a;
}

/** 관리자 예시·시험용: from(마감 기준일)에서 1억으로 시작해, 지난 날짜 주문들을 실제 저장된 시세로 하루씩 다시 정산 */
export async function replayPaper(owner: string, from: string, orders: Order[], now = Date.now()): Promise<Account> {
  const idx = await loadIndexSnapshot(from).catch(() => null);
  const prev = await read(owner);
  const a = newAccount(now, from, idx?.rows.find((r) => r.family === "KOSPI" && r.name === "코스피")?.close ?? null);
  a.rev = prev?.rev ?? 0;
  a.orders = orders;
  await catchUp(a);
  await write(owner, a);
  return a;
}

export async function deletePaper(owner: string): Promise<void> {
  if (storeEnabled()) return deleteKeys([key(owner)]);
  const { fs, file } = await devFile(key(owner));
  await fs.rm(file, { force: true });
}

/** 관리자 현황: 모든 계좌 (정산은 하지 않고 저장된 그대로) */
export async function listPaperAccounts(): Promise<{ owner: string; account: Account }[]> {
  if (!storeEnabled()) return [];
  const owners = (await listKeys("paper/")).map((k) => k.slice("paper/".length).replace(/\.json$/, "")).filter(Boolean);
  const out: { owner: string; account: Account }[] = [];
  for (const o of owners) {
    const a = await read(o);
    if (a) out.push({ owner: o, account: a });
  }
  return out;
}

/** 저녁 작업: 모든 계좌 정산 (이미 정산했으면 아무것도 안 함) */
export async function settleAllPaper(): Promise<{ accounts: number; settled: number }> {
  if (!storeEnabled()) return { accounts: 0, settled: 0 };
  const owners = (await listKeys("paper/")).map((k) => k.slice("paper/".length).replace(/\.json$/, "")).filter(Boolean);
  let settled = 0;
  for (const o of owners) {
    try {
      const a = await read(o);
      const ev = a ? await catchUp(a) : null;
      if (a && ev) {
        await writeSettleLogs(o, await saveIfUnchanged(o, a, ev));
        settled++;
      }
    } catch (e) {
      console.error("[paper] settle", o, e);
    }
  }
  return { accounts: owners.length, settled };
}

// 서버 저장소 (Upstash Redis REST) — 키 = 기존 경로 형식("krx-daily/20261202.json"), 값 = gzip+base64 텍스트.
// 목록은 폴더별 인덱스 집합(idx:<폴더>/)으로 관리해 '전체 목록 조회' 같은 비싼 작업을 하지 않는다.
// (이전 Vercel Blob은 목록 조회가 월 2,000회 한도를 넘겨 2026-12-03에 막혔다 → 이 모듈로 교체)
// 환경변수: Vercel Upstash 연동이 넣어주는 KV_REST_API_URL/KV_REST_API_TOKEN (또는 UPSTASH_REDIS_REST_URL/TOKEN)
import { gunzipSync, gzipSync } from "node:zlib";
import { GUEST_KEEP_SEC, isGuestKey } from "@/lib/auth/guest";

const url = () => process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

export const storeEnabled = () => !!url() && !!token();

type Cmd = (string | number)[];

async function pipeline(cmds: Cmd[]): Promise<unknown[]> {
  if (cmds.length === 0) return [];
  const res = await fetch(`${url()}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
    cache: "no-store",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`store ${res.status}: ${(await res.text()).slice(0, 120)}`);
  const out = (await res.json()) as { result?: unknown; error?: string }[];
  const err = out.find((r) => r.error);
  if (err) throw new Error(`store error: ${err.error}`);
  return out.map((r) => r.result);
}

/** "krx-daily/20261202.json" → "idx:krx-daily/" */
const indexKey = (key: string) => `idx:${key.slice(0, key.indexOf("/") + 1)}`;

const encode = (text: string) => `gz:${gzipSync(Buffer.from(text, "utf8")).toString("base64")}`;
const decode = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  return v.startsWith("gz:") ? gunzipSync(Buffer.from(v.slice(3), "base64")).toString("utf8") : v;
};

// ── 판 표시(ver:키)와 읽기 캐시 (2026-12-16: 무료 월 전송량 10GB를 2주 만에 다 써서 저장소가 정지됨) ──
// 값을 쓸 때마다 짧은 판 표시를 같이 바꿔 둔다. 날짜별 큰 자료(시세·수급·ML 점수…)는 서버 메모리에 압축된 채로 담아 두고,
// 읽을 때 판 표시만 먼저 한 번에 확인해 바뀐 키만 다시 받는다 (지난 날짜를 고쳐 써도 바로 반영).
const verKey = (key: string) => `ver:${key}`;
const newVer = () => `${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`;
/** 판 표시가 없던 예전 값(이 기능 전에 저장된 것)은 30분만 믿는다 */
const NO_VER_MS = 30 * 60_000;
const CACHE_LIMIT = 96 * 1024 * 1024; // 압축된 값 기준
type Cached = { ver: string | null; raw: string; at: number };
const cache = new Map<string, Cached>(); // 넣은 순서 = 오래 안 쓴 순서 (쓸 때마다 뒤로)
let cacheBytes = 0;

function forget(key: string) {
  const old = cache.get(key);
  if (!old) return;
  cacheBytes -= old.raw.length;
  cache.delete(key);
}
function remember(key: string, ver: string | null, raw: string) {
  forget(key);
  if (raw.length > CACHE_LIMIT / 4) return;
  cache.set(key, { ver, raw, at: Date.now() });
  cacheBytes += raw.length;
  for (const k of cache.keys()) {
    if (cacheBytes <= CACHE_LIMIT) break;
    forget(k);
  }
}
const fresh = (c: Cached | undefined, ver: string | null): c is Cached =>
  !!c && c.ver === ver && (ver !== null || Date.now() - c.at < NO_VER_MS);

/** 테스트용: 메모리 캐시 비우기 */
export function clearReadCache() {
  cache.clear();
  cacheBytes = 0;
}

export async function putText(key: string, text: string): Promise<void> {
  forget(key);
  // 3분 체험 게스트 자료는 잠깐만 두고 저절로 지움 — 목록에 안 올려서 정산·알림 작업도 게스트를 모름
  if (isGuestKey(key)) return putTextTTL(key, text, GUEST_KEEP_SEC);
  await pipeline([
    ["SET", key, encode(text)],
    ["SADD", indexKey(key), key],
    ["SET", verKey(key), newVer()],
  ]);
}

/** 다른 관리자가 먼저 변경한 경우 덮어쓰지 않는다. 비교·갱신은 한 명령으로 처리. */
export async function replaceTextIfUnchanged(key: string, before: string | null, next: string): Promise<boolean> {
  const [raw] = await pipeline([["GET", key]]);
  if (decode(raw) !== before) return false;
  const script = `local old = redis.call('GET', KEYS[1])
    if (old or '') ~= ARGV[1] then return 0 end
    redis.call('SET', KEYS[1], ARGV[2])
    redis.call('SADD', KEYS[2], KEYS[1])
    redis.call('SET', KEYS[3], ARGV[3])
    return 1`;
  forget(key);
  const [ok] = await pipeline([["EVAL", script, 3, key, indexKey(key), verKey(key), typeof raw === "string" ? raw : "", encode(next), newVer()]]);
  return Number(ok) === 1;
}

/** 값 하나를 ttl초 동안만 (질문 기록에 붙은 사진 미리보기처럼 저절로 지울 것). 폴더 인덱스엔 안 넣음 — 만료 뒤 남는 이름이 없게 */
export async function putTextTTL(key: string, text: string, ttlSec: number): Promise<void> {
  await pipeline([["SET", key, encode(text), "EX", ttlSec]]);
}

/** 없으면 null */
export async function getText(key: string): Promise<string | null> {
  const [v] = await pipeline([["GET", key]]);
  return decode(v);
}

/**
 * 캐시를 거쳐 여러 키 읽기 (날짜별 큰 자료용). 판 표시를 한 번에 확인하고 바뀌었거나 처음 보는 키만 받는다.
 * 결과 순서는 keys와 같고, 없는 키는 null
 */
export async function getManyCached(keys: string[], chunk = 20): Promise<(string | null)[]> {
  if (keys.length === 0) return [];
  const [vers] = (await pipeline([["MGET", ...keys.map(verKey)]])) as [(string | null)[]];
  const out: (string | null)[] = new Array(keys.length).fill(null);
  const miss: number[] = [];
  keys.forEach((k, i) => {
    const c = cache.get(k);
    if (fresh(c, vers[i] ?? null)) {
      cache.delete(k); // 최근에 쓴 것으로 (뒤로)
      cache.set(k, c);
      out[i] = decode(c.raw);
    } else miss.push(i);
  });
  for (let i = 0; i < miss.length; i += chunk) {
    const part = miss.slice(i, i + chunk);
    const raws = await pipeline(part.map((j) => ["GET", keys[j]]));
    part.forEach((j, n) => {
      const raw = raws[n];
      if (typeof raw === "string") remember(keys[j], vers[j] ?? null, raw);
      else forget(keys[j]);
      out[j] = decode(raw);
    });
  }
  return out;
}

export async function getTextCached(key: string): Promise<string | null> {
  return (await getManyCached([key]))[0];
}

/** 여러 키를 나눠서 한꺼번에 (요청 크기 제한 고려) */
export async function getMany(keys: string[], chunk = 20): Promise<(string | null)[]> {
  const out: (string | null)[] = [];
  for (let i = 0; i < keys.length; i += chunk) {
    const part = await pipeline(keys.slice(i, i + chunk).map((k) => ["GET", k]));
    out.push(...part.map(decode));
  }
  return out;
}

/** prefix로 시작하는 키 (폴더 인덱스에서) */
export async function listKeys(prefix: string): Promise<string[]> {
  const [members] = await pipeline([["SMEMBERS", indexKey(prefix)]]);
  return ((members as string[]) ?? []).filter((k) => k.startsWith(prefix));
}

export async function deleteKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  keys.forEach(forget);
  await pipeline([["DEL", ...keys, ...keys.map(verKey)], ...keys.map((k) => ["SREM", indexKey(k), k] as Cmd)]);
}

/** 고정 창 카운터: key를 1 올리고 처음이면 ttl초 뒤 만료. 현재 값 반환 (요청 제한용) */
export async function hitCounter(key: string, ttlSec: number): Promise<number> {
  const [count] = await pipeline([
    ["INCR", key],
    ["EXPIRE", key, ttlSec, "NX"],
  ]);
  return Number(count);
}

/** 목록 끝에 추가하고 ttl초 뒤 목록째 만료 (질문 기록처럼 날짜별로 쌓고 자동 삭제할 때) */
export async function appendToList(key: string, text: string, ttlSec: number): Promise<void> {
  await pipeline([
    ["RPUSH", key, encode(text)],
    ["EXPIRE", key, ttlSec],
  ]);
}

/** 목록 전체 (오래된 → 최근). 없으면 [] */
export async function readList(key: string): Promise<string[]> {
  const [items] = await pipeline([["LRANGE", key, 0, -1]]);
  return ((items as unknown[]) ?? []).map(decode).filter((t): t is string => t !== null);
}

/** 관리자 점검용: 폴더(키 앞부분)별 키 수와 저장 크기(바이트, 압축된 값 기준) + 전체 키 수 */
export async function storageStats(): Promise<{ keys: number; bytes: number; byPrefix: Record<string, { keys: number; bytes: number }>; info?: string }> {
  const [dbsize] = await pipeline([["DBSIZE"]]);
  const all: string[] = [];
  let cursor = "0";
  do {
    const [res] = (await pipeline([["SCAN", cursor, "COUNT", 1000]])) as [[string, string[]]];
    cursor = res[0];
    all.push(...res[1]);
  } while (cursor !== "0" && all.length < 50_000);
  const types = (await pipeline(all.map((k) => ["TYPE", k]))) as string[];
  const sizes = (await pipeline(all.map((k, i) => (types[i] === "string" ? ["STRLEN", k] : types[i] === "list" ? ["LLEN", k] : ["SCARD", k])))) as number[];
  // 목록(질문 기록 등)은 항목 수만 알 수 있어 항목당 평균 크기를 표본으로 추정
  const listKeys = all.filter((_, i) => types[i] === "list");
  const samples = listKeys.length ? ((await pipeline(listKeys.map((k) => ["LINDEX", k, 0]))) as (string | null)[]) : [];
  const listAvg = new Map(listKeys.map((k, i) => [k, samples[i]?.length ?? 0]));
  const byPrefix: Record<string, { keys: number; bytes: number }> = {};
  let bytes = 0;
  all.forEach((k, i) => {
    const prefix = k.startsWith("idx:") ? "idx:" : k.includes("/") ? k.slice(0, k.indexOf("/") + 1) : k.includes(":") ? k.slice(0, k.indexOf(":") + 1) : k;
    const b = types[i] === "string" ? sizes[i] : types[i] === "list" ? sizes[i] * (listAvg.get(k) ?? 0) : sizes[i] * 40;
    byPrefix[prefix] = { keys: (byPrefix[prefix]?.keys ?? 0) + 1, bytes: (byPrefix[prefix]?.bytes ?? 0) + b };
    bytes += b;
  });
  let info: string | undefined;
  try {
    const [inf] = await pipeline([["INFO", "memory"]]);
    info = String(inf).split(/\r?\n/).filter((l) => /used_memory(_human)?:|maxmemory(_human)?:/.test(l)).join(" ").trim() || undefined;
  } catch {
    info = undefined;
  }
  return { keys: Number(dbsize), bytes, byPrefix, info };
}

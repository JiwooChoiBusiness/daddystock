// 계정 저장소 (서버 전용, Upstash) — 모든 개인 데이터는 내부 ID(id)에 묶는다 (아이디·닉네임은 바뀔 수 있어서).
// 키: users/<id>.json, 찾기용 users-login/<아이디> → id, users-kakao/<카카오 회원번호> → id
// 회원가입은 나중에 추가 예정 — 그때도 같은 구조(status: pending → 관리자가 active로 승인).
import { randomBytes } from "node:crypto";
import { deleteKeys, getText, listKeys, putText, storeEnabled } from "@/lib/server/objectStore";

export type Role = "admin" | "user";
export type Status = "active" | "pending" | "disabled";

export interface Account {
  id: string;
  name: string; // 화면 표시 이름
  loginId?: string; // 아이디 (소문자) — 본인이 설정에서 정함
  passwordHash?: string; // scrypt 해시 — 원문은 저장 안 함
  kakaoId?: string; // 카카오 회원번호 (카카오로 로그인 + 저녁 알림 연결과 같은 사람)
  role: Role;
  status: Status;
  sessionVersion: number; // 올리면 모든 기기 로그아웃
  createdAt: number;
  updatedAt: number;
}

/** 화면에 내보내도 되는 정보만 (해시·세션 버전 제외) */
export function publicAccount(a: Account) {
  return { id: a.id, name: a.name, loginId: a.loginId ?? null, role: a.role, hasPassword: !!a.passwordHash, kakaoLinked: !!a.kakaoId };
}

export const newAccountId = () => `u_${randomBytes(9).toString("base64url")}`;

// ── 저장소 (로컬 개발: .auth-store/ 파일 폴백) ──
const DEV_DIR = ".auth-store";
async function devFs() {
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return fs;
}
const devPath = (key: string) => `${DEV_DIR}/${key.replace(/[\\/]/g, "__")}`;

async function put(key: string, text: string) {
  if (storeEnabled()) return putText(key, text);
  const fs = await devFs();
  await fs.writeFile(devPath(key), text, "utf8");
}
async function get(key: string): Promise<string | null> {
  if (storeEnabled()) return getText(key);
  const fs = await devFs();
  return fs.readFile(devPath(key), "utf8").catch(() => null);
}
async function del(keys: string[]) {
  if (storeEnabled()) return deleteKeys(keys);
  const fs = await devFs();
  await Promise.all(keys.map((k) => fs.unlink(devPath(k)).catch(() => {})));
}

const userKey = (id: string) => `users/${id}.json`;
const loginKey = (loginId: string) => `users-login/${loginId}`;
const kakaoKey = (kakaoId: string) => `users-kakao/${kakaoId}`;

export async function getAccount(id: string): Promise<Account | null> {
  const t = await get(userKey(id));
  return t ? (JSON.parse(t) as Account) : null;
}

export async function findByLoginId(loginId: string): Promise<Account | null> {
  const id = await get(loginKey(loginId));
  return id ? getAccount(id) : null;
}

export async function findByKakaoId(kakaoId: string): Promise<Account | null> {
  const id = await get(kakaoKey(String(kakaoId)));
  return id ? getAccount(id) : null;
}

export async function listAccounts(): Promise<Account[]> {
  if (!storeEnabled()) {
    const fs = await devFs();
    const files = (await fs.readdir(DEV_DIR)).filter((f) => f.startsWith("users__"));
    return Promise.all(files.map(async (f) => JSON.parse(await fs.readFile(`${DEV_DIR}/${f}`, "utf8")) as Account));
  }
  const keys = await listKeys("users/");
  const out = await Promise.all(keys.map((k) => getText(k)));
  return out.filter((t): t is string => !!t).map((t) => JSON.parse(t) as Account);
}

/** 저장 + 찾기용 색인 갱신 (아이디·카카오가 바뀌면 옛 색인 제거) */
export async function saveAccount(next: Account, prev?: Account | null): Promise<void> {
  const before = prev === undefined ? await getAccount(next.id) : prev;
  const stale: string[] = [];
  if (before?.loginId && before.loginId !== next.loginId) stale.push(loginKey(before.loginId));
  if (before?.kakaoId && before.kakaoId !== next.kakaoId) stale.push(kakaoKey(before.kakaoId));
  if (stale.length) await del(stale);
  await put(userKey(next.id), JSON.stringify({ ...next, updatedAt: Date.now() }));
  if (next.loginId) await put(loginKey(next.loginId), next.id);
  if (next.kakaoId) await put(kakaoKey(next.kakaoId), next.id);
}

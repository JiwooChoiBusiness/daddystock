// 비밀번호 해시 (서버 전용) — 원문은 어디에도 저장하지 않고 scrypt 해시만 저장한다.
// 형식: scrypt$N$r$p$salt(base64)$hash(base64)
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

function scrypt(password: string, salt: Buffer, n: number, r: number, p: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize("NFKC"), salt, KEYLEN, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (err, key) => (err ? reject(err) : resolve(key)))
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, N, R, P);
  return `scrypt$${N}$${R}$${P}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string | undefined): Promise<boolean> {
  if (!stored) return false;
  const [algo, n, r, p, salt, hash] = stored.split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  const key = await scrypt(password, Buffer.from(salt, "base64"), Number(n), Number(r), Number(p));
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/** 비밀번호 규칙: 8~64자, 글자와 숫자를 섞어서 */
export function passwordProblem(pw: string): string | null {
  if (pw.length < 8) return "비밀번호는 8자 이상이어야 해요";
  if (pw.length > 64) return "비밀번호는 64자 이하로 해주세요";
  if (!/[A-Za-z가-힣]/.test(pw) || !/[0-9]/.test(pw)) return "글자와 숫자를 섞어 주세요";
  return null;
}

/** 아이디 규칙: 영문 소문자·숫자·_ . - 4~20자 (소문자로 저장) */
export function normalizeLoginId(id: string): string | null {
  const v = id.trim().toLowerCase();
  return /^[a-z0-9_.-]{4,20}$/.test(v) ? v : null;
}

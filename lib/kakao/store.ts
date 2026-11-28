// 카카오 연결 사용자 저장소 (서버 전용).
// 토큰은 AES-256-GCM으로 암호화해 저장 — Blob 스토어 공개/비공개 설정과 무관하게 안전.
// 레코드 키는 랜덤 connectId (카카오 회원번호는 추측 가능하므로 키로 쓰지 않음).
// 프로덕션: Vercel Blob / 로컬 개발: .kakao-store/ 파일 폴백.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { del, list, put } from "@vercel/blob";
import type { MoversPrefs } from "@/lib/krx/movers";

export interface KakaoUser {
  connectId: string; // 클라이언트가 보관하는 랜덤 id
  kakaoId: string; // 카카오 회원번호 (재연결 시 중복 제거용)
  nickname: string;
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: number; // epoch ms
  refreshExpiresAt: number; // epoch ms
  connectedAt: number;
  lastSentAt?: number;
  /** 받을 알림 설정 (사람마다 따로) */
  alerts?: { movers?: MoversPrefs };
  /** 급등락 알림을 마지막으로 보낸 기준일 — 재시도 시 중복 발송 방지 */
  lastMoversDd?: string;
}

const PREFIX = "kakao-users/";
const DEV_DIR = ".kakao-store";
const blobEnabled = () => !!process.env.BLOB_READ_WRITE_TOKEN;

function encKey(): Buffer {
  const secret = process.env.KAKAO_CLIENT_SECRET;
  if (!secret) throw new Error("KAKAO_CLIENT_SECRET is not set");
  return createHash("sha256").update(`daddystock-kakao:${secret}`).digest();
}

function encrypt(user: KakaoUser): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encKey(), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(user), "utf8"), cipher.final()]);
  return JSON.stringify({
    v: 1,
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  });
}

function decrypt(raw: string): KakaoUser | null {
  try {
    const { iv, tag, data } = JSON.parse(raw);
    const decipher = createDecipheriv("aes-256-gcm", encKey(), Buffer.from(iv, "base64"));
    decipher.setAuthTag(Buffer.from(tag, "base64"));
    const plain = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]);
    return JSON.parse(plain.toString("utf8")) as KakaoUser;
  } catch {
    return null; // 키 변경(클라이언트 시크릿 재발급) 등 — 재연결 필요
  }
}

async function devFs() {
  const fs = await import("node:fs/promises");
  await fs.mkdir(DEV_DIR, { recursive: true });
  return fs;
}

export function newConnectId(): string {
  return randomBytes(18).toString("base64url");
}

export async function saveKakaoUser(user: KakaoUser): Promise<void> {
  const body = encrypt(user);
  if (blobEnabled()) {
    await put(`${PREFIX}${user.connectId}.json`, body, {
      access: "public",
      addRandomSuffix: false,
      contentType: "application/json",
      allowOverwrite: true,
    });
  } else {
    const fs = await devFs();
    await fs.writeFile(`${DEV_DIR}/${user.connectId}.json`, body, "utf8");
  }
}

export async function deleteKakaoUser(connectId: string): Promise<void> {
  if (blobEnabled()) {
    const { blobs } = await list({ prefix: `${PREFIX}${connectId}.json` });
    await Promise.all(blobs.map((b) => del(b.url)));
  } else {
    const fs = await devFs();
    await fs.unlink(`${DEV_DIR}/${connectId}.json`).catch(() => {});
  }
}

export async function listKakaoUsers(): Promise<KakaoUser[]> {
  const raws: string[] = [];
  if (blobEnabled()) {
    const { blobs } = await list({ prefix: PREFIX });
    await Promise.all(
      blobs.map(async (b) => {
        try {
          const res = await fetch(b.url, { cache: "no-store" });
          raws.push(await res.text());
        } catch {
          // 개별 실패 무시
        }
      })
    );
  } else {
    const fs = await devFs();
    const files = await fs.readdir(DEV_DIR).catch(() => [] as string[]);
    for (const f of files) {
      if (f.endsWith(".json")) raws.push(await fs.readFile(`${DEV_DIR}/${f}`, "utf8"));
    }
  }
  return raws.map(decrypt).filter((u): u is KakaoUser => !!u?.connectId);
}

export async function getKakaoUser(connectId: string): Promise<KakaoUser | null> {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(connectId)) return null;
  return (await listKakaoUsers()).find((u) => u.connectId === connectId) ?? null;
}

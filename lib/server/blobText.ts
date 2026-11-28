// Vercel Blob (비공개 스토어) 텍스트 읽기/쓰기 공용 헬퍼 (서버 전용)
import { get, put } from "@vercel/blob";

export const blobEnabled = () => !!process.env.BLOB_READ_WRITE_TOKEN;

export async function putPrivateText(pathname: string, body: string): Promise<void> {
  await put(pathname, body, {
    access: "private",
    addRandomSuffix: false,
    contentType: "application/json",
    allowOverwrite: true,
  });
}

/** 없으면 null. 캐시를 거치지 않고 최신 내용을 읽는다 */
export async function getPrivateText(pathnameOrUrl: string): Promise<string | null> {
  const res = await get(pathnameOrUrl, { access: "private", useCache: false });
  if (!res || res.statusCode !== 200 || !res.stream) return null;
  return await new Response(res.stream).text();
}

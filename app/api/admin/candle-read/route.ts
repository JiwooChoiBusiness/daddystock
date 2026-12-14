import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { readCandles, type CandleImage } from "@/lib/assistant/candleReader";
import { encodePattern } from "@/lib/assistant/candleMatch";
import { loadCtx, TOOL_IMPL } from "@/lib/assistant/tools";

// 관리자 점검: 차트 사진 읽기 정확도 (2026-12-14 차트 모양 찾기). 저장 안 함, 질문 기록에도 안 남김.
// POST { image?: {mime, data(base64)}, imageUrl?: "https://…" (공개 사진), count?: 7, match?: true }
// → { read, match?: { count, conditions, top: [code, name, 닮음%, 색다름][] } }
// { imageUrl, raw: true } → { image } (브라우저에서 픽셀 읽기 시험용으로 사진만 받아 옴)
// { pattern: "음:…" } → 읽기 없이 닮은 순위만 (폰 픽셀 읽기 결과 점검)
export const maxDuration = 60;
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { "Cache-Control": "no-store" } });

async function fromUrl(url: string): Promise<CandleImage | string> {
  if (!/^https:\/\//.test(url)) return "https 주소만 돼요";
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(10_000) }).catch(() => null);
  if (!r?.ok) return `사진을 못 받았어요 (${r?.status ?? "연결 실패"})`;
  const mime = (r.headers.get("content-type") ?? "").split(";")[0].trim();
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) return `사진이 아니에요 (${mime})`;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 4_000_000) return "사진이 너무 커요";
  return { mime, data: buf.toString("base64") };
}

export async function POST(req: NextRequest) {
  if (!(await isAdmin(req))) return json({ error: { code: "FORBIDDEN" } }, 403);
  const b = (await req.json().catch(() => ({}))) as { image?: { mime?: unknown; data?: unknown }; imageUrl?: unknown; count?: unknown; match?: unknown; raw?: unknown; pattern?: unknown };
  const ranks = async (pattern: string, rangePct?: number | null) => {
    const ctx = await loadCtx();
    const res = await TOOL_IMPL.match_candles(ctx, { pattern, ...(rangePct ? { rangePct } : {}) });
    const d = res.data as { count?: number; conditions?: string[]; error?: string };
    const top = (res.cards?.items ?? []).slice(0, 60).map((c) => [c.code, c.name, Number(c.sub.match(/닮음 ([\d.]+)%/)?.[1] ?? 0), Number(c.sub.match(/색 (\d)개 다름/)?.[1] ?? 0)]);
    return { count: d.count, conditions: d.conditions, error: d.error, top };
  };
  if (typeof b.pattern === "string") return json({ match: await ranks(b.pattern) });
  let image: CandleImage | string | null = null;
  if (b.image && typeof b.image.mime === "string" && typeof b.image.data === "string") image = { mime: b.image.mime, data: b.image.data };
  else if (typeof b.imageUrl === "string") image = await fromUrl(b.imageUrl);
  if (!image) return json({ error: { code: "BAD_REQUEST", message: "image 또는 imageUrl" } }, 400);
  if (typeof image === "string") return json({ error: { code: "BAD_IMAGE", message: image } }, 400);
  if (b.raw) return json({ image });
  const count = Number(b.count) || 10;
  try {
    const read = await readCandles(image, count);
    if (!b.match || !read.ok) return json({ read });
    return json({ read, match: await ranks(encodePattern(read.candles), read.rangePct) });
  } catch (e) {
    return json({ error: { code: "AI_FAILED", message: (e as Error).message.slice(0, 200) } }, 502);
  }
}

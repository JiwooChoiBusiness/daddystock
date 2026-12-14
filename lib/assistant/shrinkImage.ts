// 데이터 비서에 붙이는 차트 사진을 폰에서 줄여 보내기 (2026-12-14 차트 모양 찾기).
// 긴 변 1600px JPEG(AI로 읽을 때만 보냄) + 대화 기록용 작은 미리보기(240px) + 폰에서 봉을 직접 읽을 픽셀(긴 변 2400px까지, 압축 전)
import type { PixelRead, Rgba } from "./candlePixels";
import { encodePattern } from "./candleMatch";

export interface ShrunkImage {
  mime: "image/jpeg";
  data: string; // base64 (머리말 없이)
  thumb: string; // data URL
  pixels: Rgba; // 픽셀로 봉 읽기용 (보내지 않음)
}

/** 미리보기로 확인한 판독 하나만 사용한다. 외부 전송은 매번 별도 동의를 받는다. */
export function photoAttachment(img: ShrunkImage, read: PixelRead, count: number, confirm: (message: string) => boolean) {
  if (read.ok && read.candles.length === count && read.confidence !== "low") {
    if (!read.confident && !confirm("사진에서 읽은 순서와 마지막 봉이 맞나요? 확인하면 사진 없이 이 모양으로 검색해요.")) return null;
    return { phonePattern: { pattern: encodePattern(read.candles), total: read.total } };
  }
  if (!confirm(`${read.reason ?? "폰에서 봉을 정확히 읽지 못했어요."}\n\n마지막 ${count}개 봉을 읽기 위해 사진 전체를 축소해 Google AI로 보낼까요? 계좌나 잔고가 보이면 취소하고 차트만 잘라 올려 주세요.`)) return null;
  return { image: { mime: img.mime, data: img.data } };
}

/** 관리자 기록용 미리보기: 차트 부분만 잘라 가로 320px JPEG (base64, 10KB 안팎). 폰이 못 읽었으면 사진 전체를 240px로 (글자는 못 읽을 크기).
 *  원본·1600px 사진은 남기지 않음 — 계좌·잔고 칸이 같이 찍혀도 기록엔 안 들어가게 (2026-12-15) */
export function logThumb(img: ShrunkImage, read: PixelRead | null): string | null {
  try {
    const { width: W, height: H, data } = img.pixels;
    // 폰 판독이 실패(low)면 찾은 봉이 일부뿐이라 자른 곳이 틀림 (2026-12-15 어두운 확대 차트: 위쪽 봉이 잘려 기록됨) → 그땐 사진 전체를 작게
    const a = read?.area && read.confidence !== "low" && read.area.y1 - read.area.y0 > 20 ? read.area : null;
    const box = a ?? { x0: 0, y0: 0, x1: W, y1: H };
    const full = document.createElement("canvas");
    full.width = W;
    full.height = H;
    full.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(data), W, H), 0, 0);
    const side = a ? 320 : 240;
    const s = Math.min(1, side / (box.x1 - box.x0));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round((box.x1 - box.x0) * s));
    c.height = Math.max(1, Math.round((box.y1 - box.y0) * s));
    const g = c.getContext("2d");
    if (!g) return null;
    g.drawImage(full, box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0, 0, 0, c.width, c.height);
    for (const q of [0.6, 0.4]) {
      const b64 = c.toDataURL("image/jpeg", q).split(",")[1];
      if (b64.length <= 60_000) return b64;
    }
    return null;
  } catch {
    return null;
  }
}

export async function shrinkImage(file: Blob, maxSide = 1600, quality = 0.85): Promise<ShrunkImage> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("사진을 열지 못했어요"));
      i.src = url;
    });
    const canvasAt = (side: number) => {
      const s = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * s));
      c.height = Math.max(1, Math.round(img.naturalHeight * s));
      const g = c.getContext("2d", { willReadFrequently: true });
      if (!g) throw new Error("사진을 줄이지 못했어요");
      g.fillStyle = "#fff"; // 투명 PNG도 흰 바탕으로
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      return { c, g };
    };
    const big = canvasAt(2400);
    const px = big.g.getImageData(0, 0, big.c.width, big.c.height);
    return {
      mime: "image/jpeg",
      data: canvasAt(maxSide).c.toDataURL("image/jpeg", quality).split(",")[1],
      thumb: canvasAt(240).c.toDataURL("image/jpeg", 0.7),
      pixels: { width: px.width, height: px.height, data: px.data },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// 데이터 비서에 붙이는 차트 사진을 폰에서 줄여 보내기 (2026-12-14 차트 모양 찾기).
// 긴 변 1600px JPEG(AI로 읽을 때만 보냄) + 대화 기록용 작은 미리보기(240px) + 폰에서 봉을 직접 읽을 픽셀(긴 변 2400px까지, 압축 전)
import type { Rgba } from "./candlePixels";

export interface ShrunkImage {
  mime: "image/jpeg";
  data: string; // base64 (머리말 없이)
  thumb: string; // data URL
  pixels: Rgba; // 픽셀로 봉 읽기용 (보내지 않음)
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

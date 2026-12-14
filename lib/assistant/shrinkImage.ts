// 데이터 비서에 붙이는 차트 사진을 폰에서 줄여 보내기 (2026-12-14 차트 모양 찾기).
// 긴 변 1600px JPEG(봉이 40개쯤 있어도 한 봉이 10px 넘게) + 대화 기록용 작은 미리보기(240px)
export interface ShrunkImage {
  mime: "image/jpeg";
  data: string; // base64 (머리말 없이)
  thumb: string; // data URL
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
    const draw = (side: number, q: number) => {
      const s = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.naturalWidth * s));
      c.height = Math.max(1, Math.round(img.naturalHeight * s));
      const g = c.getContext("2d");
      if (!g) throw new Error("사진을 줄이지 못했어요");
      g.fillStyle = "#fff"; // 투명 PNG도 흰 바탕으로
      g.fillRect(0, 0, c.width, c.height);
      g.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/jpeg", q);
    };
    return { mime: "image/jpeg", data: draw(maxSide, quality).split(",")[1], thumb: draw(240, 0.7) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

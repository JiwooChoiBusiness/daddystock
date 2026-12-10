import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { loadSnapshot } from "@/lib/krx/snapshot";
import { isIndividualStock } from "@/lib/krx/movers";
import { fetchChart } from "@/lib/yahoo/chart";

// 관리자 점검: 저장된 날 시세의 고가·저가가 정규장 값인지 — 야후 일봉(정규장, 공식과 일치 확인됨)과 거래대금 상위 n종목 비교.
// 저녁 정보데이터시스템 값에 장 마감 뒤(시간외·넥스트레이드) 거래가 섞이면 목표가·손절가 알림이 잘못 나갈 수 있어서. ?d=YYYYMMDD&n=60
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const n = Math.min(120, Math.max(10, Number(req.nextUrl.searchParams.get("n")) || 60));
  const snap = await loadSnapshot(d);
  if (!snap) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  const rows = snap.rows.filter(isIndividualStock).sort((a, b) => (b.tradeValue ?? 0) - (a.tradeValue ?? 0)).slice(0, n);
  const out: { name: string; code: string; ours: { o?: number; h?: number; l?: number; c: number }; yahoo?: { o: number; h: number; l: number; c: number }; note: string }[] = [];
  let i = 0;
  const worker = async () => {
    while (i < rows.length) {
      const r = rows[i++];
      try {
        const ch = await fetchChart(`${r.code}.${r.market === "KOSPI" ? "KS" : "KQ"}`, "1d");
        const k = ch.candles.find((c) => new Date((c.time + ch.meta.gmtoffset) * 1000).toISOString().slice(0, 10).replace(/-/g, "") === snap.basDd);
        if (!k) {
          out.push({ name: r.name, code: r.code, ours: { o: r.open, h: r.high, l: r.low, c: r.close }, note: "야후에 그날 봉 없음" });
          continue;
        }
        const y = { o: k.open, h: k.high, l: k.low, c: k.close };
        const notes: string[] = [];
        if (r.high != null && Math.abs(r.high - y.h) > 0.5) notes.push(r.high > y.h ? "고가 더 높음" : "고가 더 낮음");
        if (r.low != null && Math.abs(r.low - y.l) > 0.5) notes.push(r.low < y.l ? "저가 더 낮음" : "저가 더 높음");
        if (Math.abs(r.close - y.c) > 0.5) notes.push("종가 다름");
        out.push({ name: r.name, code: r.code, ours: { o: r.open, h: r.high, l: r.low, c: r.close }, yahoo: y, note: notes.join(", ") || "같음" });
      } catch (e) {
        out.push({ name: r.name, code: r.code, ours: { o: r.open, h: r.high, l: r.low, c: r.close }, note: `야후 오류 ${(e as Error).message.slice(0, 40)}` });
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  const compared = out.filter((x) => x.yahoo);
  const count = (s: string) => compared.filter((x) => x.note.includes(s)).length;
  return NextResponse.json(
    {
      basDd: snap.basDd,
      source: snap.source ?? "?",
      final: snap.final ?? null,
      compared: compared.length,
      same: compared.filter((x) => x.note === "같음").length,
      highAbove: count("고가 더 높음"),
      lowBelow: count("저가 더 낮음"),
      closeDiff: count("종가 다름"),
      diffs: out.filter((x) => x.note !== "같음").slice(0, 40),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

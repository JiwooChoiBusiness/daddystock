import { NextRequest, NextResponse } from "next/server";
import { loadCtx } from "@/lib/assistant/tools";
import { buildStockInfo } from "@/lib/stock/info";
import { recentDisclosures } from "@/lib/naver/disclosures";

const PRODUCT_NOTICE = /상장지수증권|주식워런트|ELW|ETN/;

// 종목 화면 '종목 정보' 탭: ?code=6자리 → 수급(오늘·5일·20일)·52주 위치·이평선·업종/PER·최근 공시 5개
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code") ?? "";
  if (!/^[0-9A-Z]{6}$/.test(code)) return NextResponse.json({ error: { code: "INVALID" } }, { status: 400 });
  const ctx = await loadCtx();
  const last = ctx.days.at(-1);
  const row = last?.rows.find((r) => r.code === code);
  if (!last || !row) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  const [flows, derived, meta, disclosures] = await Promise.all([
    ctx.flowsUntil ? ctx.flowsUntil(20) : Promise.resolve(ctx.flows),
    ctx.derived ? ctx.derived() : Promise.resolve(null),
    ctx.meta ? ctx.meta() : Promise.resolve(null),
    recentDisclosures(code, 90).catch((e) => {
      console.error("[stock-info] disclosures", e);
      return null; // 공시만 못 받아도 나머지는 보여줌
    }),
  ]);
  const info = buildStockInfo(code, { ...row, basDd: last.basDd }, flows, derived?.rows.find((r) => r.code === code), meta?.rows[code]);
  return NextResponse.json(
    // 증권사는 자기가 발행한 ETN·ELW 안내 공시가 하루 수십 건이라 회사 소식이 묻힘 → 상품 안내는 뺌
    { ...info, disclosures: disclosures ? disclosures.filter((x) => !PRODUCT_NOTICE.test(x.title)).slice(0, 5) : null },
    { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" } }
  );
}

import { NextRequest, NextResponse } from "next/server";
import { fetchSearch } from "@/lib/yahoo/search";
import { YahooError } from "@/lib/yahoo/client";

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get("q")?.trim();
  if (!q) {
    return NextResponse.json({ error: { code: "INVALID_PARAMS", message: "검색어가 필요해요" } }, { status: 400 });
  }

  try {
    const results = await fetchSearch(q);
    return NextResponse.json(
      { results },
      { headers: { "Cache-Control": "public, s-maxage=86400, stale-while-revalidate=604800" } }
    );
  } catch (e) {
    const status = e instanceof YahooError && e.status === 429 ? 429 : 502;
    return NextResponse.json(
      { error: { code: status === 429 ? "RATE_LIMITED" : "UPSTREAM_ERROR", message: "검색이 잠시 안 돼요" } },
      { status }
    );
  }
}

import { NextRequest, NextResponse } from "next/server";
import { NO_STORE, reportViewer } from "@/lib/report/access";
import { loadAlerts, newAlertId, saveAlerts } from "@/lib/alerts/priceStore";
import { makeAlert, MAX_ALERTS } from "@/lib/alerts/price";
import { latestRows } from "@/lib/lab/data";

// 가격 알림: GET 내 알림 / POST {symbol, name, price, basePrice} 정하기 (지금 가격보다 높으면 '이상', 낮으면 '이하') / DELETE ?id= 지우기 (?done=1 이면 도착한 것 모두)
const SYMBOL = /^[0-9A-Z]{6}\.(KS|KQ)$/;
const bad = (message: string) => NextResponse.json({ error: { code: "BAD_REQUEST", message } }, { status: 400, headers: NO_STORE });
const names = async () => new Map((await latestRows()).map((r) => [r.code, r.name]));

export async function GET(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  return NextResponse.json({ items: await loadAlerts(a.id, await names()) }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const b = (await req.json().catch(() => ({}))) as { symbol?: unknown; name?: unknown; price?: unknown; basePrice?: unknown };
  if (typeof b.symbol !== "string" || !SYMBOL.test(b.symbol)) return bad("국내 종목만 정할 수 있어요");
  const items = await loadAlerts(a.id, await names());
  if (items.filter((x) => !x.hitAt).length >= MAX_ALERTS) return bad(`알림은 ${MAX_ALERTS}개까지예요`);
  try {
    const name = typeof b.name === "string" && b.name.trim() ? b.name.trim().slice(0, 30) : (await names()).get(b.symbol.slice(0, 6)) ?? b.symbol;
    const alert = makeAlert({ id: newAlertId(), symbol: b.symbol, name, price: Number(b.price), basePrice: Number(b.basePrice), now: Date.now() });
    if (items.some((x) => !x.hitAt && x.symbol === alert.symbol && x.price === alert.price)) return bad("같은 가격 알림이 이미 있어요");
    const next = [alert, ...items];
    await saveAlerts(a.id, next);
    return NextResponse.json({ items: next, alert }, { headers: NO_STORE });
  } catch (e) {
    return bad((e as Error).message);
  }
}

export async function DELETE(req: NextRequest) {
  const a = await reportViewer(req);
  if (a instanceof NextResponse) return a;
  const items = await loadAlerts(a.id);
  const id = req.nextUrl.searchParams.get("id");
  const next = req.nextUrl.searchParams.get("done") === "1" ? items.filter((x) => !x.hitAt) : items.filter((x) => x.id !== id);
  await saveAlerts(a.id, next);
  return NextResponse.json({ items: next }, { headers: NO_STORE });
}

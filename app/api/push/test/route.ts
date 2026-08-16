import { NextRequest, NextResponse } from "next/server";
import { getAllDevices } from "@/lib/push/store";
import { pushConfigured, sendPush } from "@/lib/push/send";

// 알림 켠 직후 "정말 오는지" 확인용 — 랜덤 기기 id를 알아야 하므로 본인만 호출 가능
export async function POST(req: NextRequest) {
  if (!pushConfigured()) {
    return NextResponse.json({ error: { code: "PUSH_NOT_CONFIGURED" } }, { status: 503 });
  }
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: { code: "MISSING_ID" } }, { status: 400 });

  const device = (await getAllDevices()).find((d) => d.id === id);
  if (!device) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });

  const ok = await sendPush(device, {
    title: "추세 대시보드",
    body: "알림이 잘 설정됐어요 🎉",
    url: "/",
  });
  return NextResponse.json({ ok });
}

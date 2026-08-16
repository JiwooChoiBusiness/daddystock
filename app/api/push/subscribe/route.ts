import { NextRequest, NextResponse } from "next/server";
import type { PushDeviceRecord } from "@/lib/push/types";
import { deleteDevice, getAllDevices, saveDevice } from "@/lib/push/store";

const MAX_DEVICES = 10; // 개인용 — 스팸/실수 방어 상한

function isValidRecord(body: unknown): body is PushDeviceRecord {
  if (!body || typeof body !== "object") return false;
  const r = body as PushDeviceRecord;
  return (
    typeof r.id === "string" &&
    r.id.length >= 8 &&
    r.id.length <= 64 &&
    !!r.subscription &&
    typeof r.subscription.endpoint === "string" &&
    r.subscription.endpoint.startsWith("https://") &&
    !!r.subscription.keys?.p256dh &&
    !!r.subscription.keys?.auth &&
    Array.isArray(r.watchlist) &&
    r.watchlist.length <= 20 &&
    typeof r.levels === "object" &&
    Array.isArray(r.maLines)
  );
}

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: { code: "INVALID_BODY" } }, { status: 400 });
  }
  if (!isValidRecord(body)) {
    return NextResponse.json({ error: { code: "INVALID_RECORD" } }, { status: 400 });
  }

  const existing = await getAllDevices();
  const prev = existing.find((d) => d.id === body.id);
  if (!prev && existing.length >= MAX_DEVICES) {
    return NextResponse.json({ error: { code: "TOO_MANY_DEVICES" } }, { status: 429 });
  }

  // 크론이 쌓아 둔 중복 발송 방지 상태는 보존
  await saveDevice({ ...body, alerts: prev?.alerts ?? body.alerts, updatedAt: Date.now() });
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: { code: "MISSING_ID" } }, { status: 400 });
  await deleteDevice(id);
  return NextResponse.json({ ok: true });
}

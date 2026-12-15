import { type NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { storeEnabled } from "@/lib/server/objectStore";
import { DEFAULTS, FIELDS, METHODS, METHOD_VERSION, validParameters, type Settings } from "@/lib/assistant/methods";
import { loadSettings, saveSettings } from "@/lib/assistant/settings";
import { COST_PCT } from "@/lib/lab/sim";

const headers = { "Cache-Control": "no-store" };
const fail = (status: number, code: string, message: string) => NextResponse.json({ error: { code, message } }, { status, headers });
const unauthorized = () => fail(401, "UNAUTHORIZED", "관리자만 이용할 수 있어요.");
const unavailable = () => fail(503, "SETTINGS_UNAVAILABLE", "분석 설정 저장소를 사용할 수 없어요.");
const view = (settings: Settings) => NextResponse.json({
  settings, editable: storeEnabled(), fields: FIELDS, defaults: DEFAULTS,
  methods: METHODS, methodVersion: METHOD_VERSION, roundTripCostPct: COST_PCT,
}, { headers });

export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return unauthorized();
  try {
    return view(await loadSettings());
  } catch {
    return unavailable();
  }
}

export async function PUT(req: NextRequest) {
  if (!(await isAdmin(req))) return unauthorized();
  if (!storeEnabled()) return unavailable();
  const body = await req.json().catch(() => null);
  if (!Number.isSafeInteger(body?.version) || body.version < 0 || !validParameters(body.values)) {
    return fail(400, "INVALID_SETTINGS", "설정 버전과 각 항목의 정수 범위를 확인해 주세요.");
  }
  try {
    const saved = await saveSettings(body.version, body.values);
    return saved ? view(saved) : fail(409, "VERSION_CONFLICT", "다른 변경이 있어요. 최신 설정을 다시 불러와 주세요.");
  } catch {
    return unavailable();
  }
}

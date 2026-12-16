import { NextRequest, NextResponse } from "next/server";
import { loadMlRecent, loadMlScores } from "@/lib/krx/snapshot";
import { interp, percentile, type Calib } from "@/lib/ml/prob";
import { explain, FACT_KEYS, recentLine, type Facts } from "@/lib/ml/explain";
import calibJson from "@/lib/ml/calib.json";
import { SCORING_VERSION } from "@/lib/ml/scorecard";
import { publishedGrades, gradeValue } from "@/lib/ml/orchestrator";
import { WHY } from "@/lib/ml/policy";

const CALIB = calibJson as Calib;
// '다른 종목보다 나을 확률'(그날 중간 종목 대비)은 보정 검사(ml/exp08_calib.py)를 통과했을 때만 문장에 씀
const SHOW_ODDS = CALIB.check.med?.passed === true;

// 화면용 ML 등급 + (한 종목일 때) 사람 말 설명: 전망 한 줄 · 이유(모델이 실제로 무게를 둔 것) · 과거 10번 중 몇 번: ?d=YYYYMMDD (없으면 최신), ?code=6자리 (한 종목)
export async function GET(req: NextRequest) {
  const d = req.nextUrl.searchParams.get("d") ?? undefined;
  const code = req.nextUrl.searchParams.get("code");
  const snap = await loadMlScores(d);
  if (!snap) return NextResponse.json({ error: { code: "NOT_FOUND" } }, { status: 404 });
  const active = publishedGrades(snap);
  if (active) {
    const meta = { basDd: snap.basDd, model: "통합", version: "integrated-" + snap.operation!.version };
    const verdict = code && active.get(code);
    const data = code ? { ...meta, grade: verdict ? gradeValue(verdict.state) : null,
      held: !!verdict && verdict.state === "hold", reason: verdict ? WHY[verdict.why] : undefined }
      : { ...meta, scored: active.size, grades: Object.fromEntries([...active]
        .filter(([, v]) => gradeValue(v.state)).map(([id, v]) => [id, gradeValue(v.state)])) };
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  }
  if (code) {
    // 한 종목: grade 1 상위 / -1 주의 / 0 보통 / null 대상 아님(거래대금 10억 미만 등)
    const row = snap.rows.find((r) => r.code === code);
    let ml: ReturnType<typeof explain> | null = null;
    if (row) {
      const med = SHOW_ODDS && snap.basDd > calibJson.labelsThrough.replaceAll("-", "")
        ? interp(CALIB.grid, CALIB.med, percentile(snap.rows.map((r) => r.p), row.p)) : null;
      const facts: Facts | undefined = row.f ? Object.fromEntries(FACT_KEYS.map((k, i) => [k, row.f![i]])) : undefined;
      ml = explain(row.g, row.c, facts, med);
    }
    const perf = row && !d ? await loadMlRecent().catch(() => null) : null;
    const recent = row && perf?.scoringVersion === SCORING_VERSION ? recentLine(row.g, perf) : null;
    return NextResponse.json(
      { basDd: snap.basDd, version: snap.version, grade: row ? row.g : null, ...(ml ? { explain: { ...ml, recent } } : {}) },
      { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=86400" } }
    );
  }
  const rows = snap.rows;
  return NextResponse.json(
    { basDd: snap.basDd, version: snap.version, grades: Object.fromEntries(rows.filter((r) => r.g !== 0).map((r) => [r.code, r.g])), scored: snap.rows.length },
    { headers: { "Cache-Control": "public, s-maxage=600, stale-while-revalidate=86400" } }
  );
}

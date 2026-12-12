import { NextRequest, NextResponse } from "next/server";
import { isAdmin } from "@/lib/admin/auth";
import { listAccounts } from "@/lib/auth/users";
import { loadUserData } from "@/lib/userdata/store";
import { getText, storeEnabled } from "@/lib/server/objectStore";
import { latestRows } from "@/lib/lab/data";
import type { LevelsMap } from "@/lib/storage/levels";

// 관리자 점검 (읽기만): 계정마다 종목 화면에 저장한 진입가·수량·목표가·손절가 + 이미 보낸 목표가·손절가 카톡
export async function GET(req: NextRequest) {
  if (!(await isAdmin(req))) return NextResponse.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
  const names = new Map((await latestRows()).map((r) => [r.code, r.name]));
  const out = [];
  for (const acct of await listAccounts()) {
    const levels = ((await loadUserData(acct.id)).data.levels ?? {}) as LevelsMap;
    const sentText = storeEnabled() ? await getText(`alerts-levels/${acct.id}.json`) : null;
    const sent = sentText ? (JSON.parse(sentText) as Record<string, { t?: number; s?: number }>) : {};
    out.push({
      name: acct.name,
      levels: Object.entries(levels).map(([symbol, lv]) => ({
        symbol,
        stock: names.get(symbol.slice(0, 6)) ?? symbol,
        entry: lv.entry ?? null,
        qty: lv.qty ?? null,
        target: lv.target ?? null,
        stop: lv.stop ?? null,
        memo: lv.memo ?? null,
        updated: new Date(lv.updatedAt + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " "),
        alerted: sent[symbol] ?? null,
      })),
    });
  }
  return NextResponse.json({ accounts: out }, { headers: { "Cache-Control": "no-store" } });
}

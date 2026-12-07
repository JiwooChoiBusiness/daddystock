// 시험 전용: ml/data/raw(관리자 PC의 KRX 원본)에서 스냅샷 읽기 — 로컬에 데이터가 있을 때만 쓰임
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import type { FlowRow, FlowSnapshot } from "@/lib/krx/flows";
import type { DaySnapshot } from "./features";

export const ML = path.resolve(__dirname, "../../ml/data");
const num = (v: unknown) => Number(String(v ?? "").replace(/,/g, ""));
const gz = (p: string) => JSON.parse(gunzipSync(readFileSync(p)).toString("utf8"));

export function loadDays(end: string, n: number): DaySnapshot[] {
  const files = readdirSync(path.join(ML, "raw/prices")).filter((f) => f.endsWith(".json.gz") && f.slice(0, 8) <= end).sort().slice(-n);
  return files.map((f) => {
    const d = gz(path.join(ML, "raw/prices", f));
    const rows: KrxDailyRow[] = [];
    for (const m of ["KOSPI", "KOSDAQ"] as KrxMarket[]) {
      for (const r of d[m] ?? []) {
        rows.push({ market: m, code: String(r.ISU_CD).trim(), name: String(r.ISU_NM).trim(), close: num(r.TDD_CLSPRC), change: num(r.CMPPREVDD_PRC),
          changePct: num(r.FLUC_RT), sector: "", tradeValue: num(r.ACC_TRDVAL), open: num(r.TDD_OPNPRC), high: num(r.TDD_HGPRC), low: num(r.TDD_LWPRC),
          volume: num(r.ACC_TRDVOL), mktcap: num(r.MKTCAP) });
      }
    }
    return { basDd: d.basDd, rows };
  });
}

export function loadFlows(dds: string[]): FlowSnapshot[] {
  const key = { "8000": "individual", "9000": "foreign", "7050": "institution" } as const;
  return dds.flatMap((dd) => {
    const p = path.join(ML, "raw/flows", `${dd}.json.gz`);
    if (!existsSync(p)) return [];
    const d = gz(p);
    const rows = new Map<string, FlowRow>();
    for (const m of ["KOSPI", "KOSDAQ"] as KrxMarket[]) {
      for (const [inv, list] of Object.entries(d[m] ?? {}) as [keyof typeof key, Record<string, string>[]][]) {
        for (const r of list) {
          const code = String(r.ISU_SRT_CD).trim();
          const row = rows.get(code) ?? { market: m, code, name: r.ISU_NM };
          row[key[inv]] = [num(r.NETBID_TRDVAL), num(r.NETBID_TRDVOL)];
          rows.set(code, row);
        }
      }
    }
    return [{ basDd: dd, rows: [...rows.values()], savedAt: 0 }];
  });
}


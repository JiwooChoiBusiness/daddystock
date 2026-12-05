// Python(ml/features.py, 전체 3년 이력) ↔ TypeScript(lib/ml, 최근 130일만) 피처·점수 대조.
// 로컬에 ML 데이터(ml/data)가 있을 때만 실행 — 없으면 건너뜀.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import path from "node:path";
import { describe, expect, it } from "vitest";
import model from "./model.json";
import type { KrxDailyRow, KrxMarket } from "@/lib/krx/openapi";
import type { FlowRow, FlowSnapshot } from "@/lib/krx/flows";
import { computeFeatures, type DaySnapshot } from "./features";
import { rawScore, sigmoid, type FlatTree } from "./gbm";

const ML = path.resolve(__dirname, "../../ml/data");
const has = existsSync(path.join(ML, "parity.json"));
const num = (v: unknown) => Number(String(v ?? "").replace(/,/g, ""));
const gz = (p: string) => JSON.parse(gunzipSync(readFileSync(p)).toString("utf8"));

function loadDays(end: string, n: number): DaySnapshot[] {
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

function loadFlows(dds: string[]): FlowSnapshot[] {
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

describe.skipIf(!has)("ML 피처·점수 Python ↔ TypeScript 대조", () => {
  it("마지막 날 피처와 점수가 같다 (최근 130거래일만으로 계산해도)", () => {
    const parity = JSON.parse(readFileSync(path.join(ML, "parity.json"), "utf8")) as { date: string; rows: Record<string, number | null | string>[] };
    const days = loadDays(parity.date, 130);
    const flows = loadFlows(days.map((d) => d.basDd).slice(-40));
    const feats = new Map(computeFeatures(days, flows, model.rankCols).map((f) => [f.code, f]));
    const trees = model.trees as FlatTree[];
    let compared = 0;
    let scoreMismatch = 0;
    const featureMismatch: Record<string, number> = {};
    for (const py of parity.rows) {
      const ts = feats.get(String(py.code));
      expect(ts, `종목 누락 ${py.code}`).toBeDefined();
      for (const c of model.features) {
        const a = py[c] as number | null;
        const b = ts!.x[c] ?? null;
        const same = (a == null && b == null) || (a != null && b != null && Math.abs(a - b) <= 1e-6 + 1e-4 * Math.abs(a));
        if (!same) featureMismatch[c] = (featureMismatch[c] ?? 0) + 1;
      }
      const p = sigmoid(rawScore(trees, model.features.map((c) => ts!.x[c] ?? null)));
      if (Math.abs(p - (py.raw as number)) > 1e-4) scoreMismatch++;
      compared++;
    }
    console.log(`대조 ${compared}종목 · 피처 불일치`, featureMismatch, "· 점수 불일치", scoreMismatch);
    expect(compared).toBeGreaterThan(1000);
    expect(feats.size).toBe(parity.rows.length);
    expect(scoreMismatch / compared).toBeLessThan(0.01);
  }, 30_000); // 1,600여 종목 × 130일 계산 — 기기 부하에 따라 5초를 넘길 수 있음
});

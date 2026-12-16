import { loadMlAudits, loadMlScores, saveMlAudit, type KrxSnapshot, type MlScoreSnapshot } from "@/lib/krx/snapshot";
import { REQUIRED } from "./policy";
import { auditDay, operation } from "./operations";
import { scoreOneDay } from "./scorecard";
import { beforeEntry, eligible, tradingWindow } from "./trading";

function settled(day?: KrxSnapshot): day is KrxSnapshot {
  return !!day && day.final !== false && (day.source !== "portal" || day.final === true) &&
    new Set(day.rows.map(r => r.code)).size === day.rows.length &&
    ["KOSPI", "KOSDAQ"].every(m => day.rows.some(r => r.market === m && r.close > 0 && Number.isFinite(r.changePct)));
}

/** 최근 세 번의 만기분을 재검사한다. 정정된 시세는 반영하고 오늘 종가와 사후 재생본은 제외한다. */
export async function prepareOperation(snap: MlScoreSnapshot, prices: KrxSnapshot[]) {
  const dd = snap.basDd;
  if (!beforeEntry(dd, snap.savedAt)) return;
  const force = process.env.ML_FORCE_BASELINE === "1";
  try {
    const stored = await loadMlAudits(REQUIRED, dd);
    const history = new Map(stored.map(d => [d.date, d]));
    const index = new Map(prices.map(p => [p.basDd, p]));
    for (const date of tradingWindow(dd, 9, true).slice(0, 3)) {
      history.delete(date);
      const prev = await loadMlScores(date);
      if (prev?.basDd !== date || !prev.operation || !eligible(prev)) continue;
      const window = tradingWindow(date, 5);
      if (window.length !== 5 || window[4] >= dd) continue;
      const next = window.map(d => index.get(d));
      if (!next.every(settled)) continue;
      const score = scoreOneDay(prev, next.map(d => new Map(d.rows.map(r => [r.code, r]))), true);
      const audit = score && auditDay(prev, score);
      if (!audit) continue;
      await saveMlAudit(audit);
      history.set(date, audit);
    }
    return operation(snap, [...history.values()], undefined, force);
  } catch (err) {
    console.error("[ml] audit", err);
    return operation(snap, [], "실전 기록 검증 실패", force);
  }
}

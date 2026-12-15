// Node 24. 연구 자료에 앱의 판단·채점 함수를 그대로 적용한다. 실전 저장소를 읽거나 쓰지 않는다.
import { readFileSync } from "node:fs";
import { decide, RULE_VERSION } from "../lib/ml/consensus.ts";
import { crossDay, summarizeCross, PAIRS } from "../lib/ml/crossCheck.ts";

const days = JSON.parse(readFileSync(0, "utf8")).map(({ date, fold, rows }) => {
  const k = Math.floor(rows.length / 10);
  const decisions = rows.map(([code, rank, rank2, rank3, rank4, risk4]) => decide({
    code, g: rank <= k ? 1 : rank > rows.length - k ? -1 : 0, rank2, rank3, rank4, risk4,
  }, rows.length, true));
  const observed = rows.filter(r => Number.isFinite(r[6])).map(r => [r[0], r[6]]);
  if (observed.length < 50) throw Error("채점 표본 부족 " + date);
  observed.sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  const mean = observed.reduce((s, [, x]) => s + x, 0) / observed.length;
  const positions = new Map(observed.map(([code], i) => [code, i + 1]));
  const groups = crossDay(decisions, new Map(observed), mean, positions);
  return { date, fold, groups };
});
const summarize = part => summarizeCross(part.map(d => d.groups));
process.stdout.write(JSON.stringify({ rule: RULE_VERSION, pairs: PAIRS, days, summary: summarize(days),
  folds: [1, 2].map(f => summarize(days.filter(d => d.fold === f))) }));

// 신호일별 순위와 확정일을 사용한다. 과거 채점 결과는 trendCheck의 확정일 제한을 거친다.
import { readFileSync } from "node:fs";
import { decide } from "../lib/ml/consensus.ts";
import { assess, POLICY, REQUIRED, trendCheck } from "../lib/ml/policy.ts";

const history = [], results = [];
for (const { date, end, key, market, rows } of JSON.parse(readFileSync(0, "utf8"))) {
  if (date >= end || date <= (history.at(-1)?.date ?? "")) throw Error("날짜 오류");
  const check = trendCheck(history.filter(d => d.end < date).slice(-REQUIRED), date, key, market.trend);
  const k = Math.floor(rows.length / 10);
  const decisions = rows.map(([code, a, rank2, rank3, rank4, risk4]) => decide({
    code, g: a <= k ? 1 : a > rows.length - k ? -1 : 0, rank2, rank3, rank4, risk4,
  }, rows.length, true));
  const ranks = new Map(rows.map(r => [r[0], r[6]]));
  const seen = rows.filter(r => Number.isFinite(r[7])).map(r => [r[0], r[7]]);
  if (seen.length < 50 || ranks.size !== rows.length) throw Error("표본 오류");
  seen.sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
  const mean = seen.reduce((s, [, r]) => s + r, 0) / seen.length;
  const result = assess(decisions, ranks, { market, pause: check.pause }, new Map(seen), mean,
    new Map(seen.map(([code], i) => [code, i + 1])));
  results.push({date, check, ...result});
  history.push({date, end, key, trend: market.trend, rawNet: result.raw.excess});
}
process.stdout.write(JSON.stringify({policy: POLICY, results}));

// 데이터 비서 채점 — cases.json의 질문을 보내 'AI가 부른 도구·조건'(마지막 호출), '실제 결과'(카드 제목·개수), '답 형식'을 자동 채점한다. 이어 묻기는 turns.
// 실행: node scripts/assistant-eval/run.mjs [--phase 2] [--only id1,id2] [--base https://daddystock.vercel.app]
// 필요: .env.local의 CRON_SECRET (관리자 요청 — 질문 기록에 남기지 않음, 모델 체인은 운영과 같음)
// 비용: 질문 1개당 Gemini 호출 2~3번 (무료 한도 안)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const argv = process.argv.slice(2);
const opt = (k, d) => {
  const i = argv.indexOf(`--${k}`);
  return i >= 0 ? argv[i + 1] : d;
};
const BASE = opt("base", "https://daddystock.vercel.app");
const PHASE = Number(opt("phase", "1"));
const ONLY = opt("only", "")?.split(",").filter(Boolean) ?? [];

const env = fs.readFileSync(path.join(root, ".env.local"), "utf8");
const SECRET = /^CRON_SECRET=(.*)$/m.exec(env)?.[1]?.trim().replace(/^"|"$/g, "");
if (!SECRET) throw new Error("CRON_SECRET이 .env.local에 없어요");

const { cases } = JSON.parse(fs.readFileSync(path.join(here, "cases.json"), "utf8"));
const todo = cases.filter((c) => (c.phase ?? 1) <= PHASE && (!ONLY.length || ONLY.includes(c.id)));

/** 기대 조건 하나 채점: 'a|b'는 둘 중 아무 키, '!'는 그 키가 없어야 함 */
function argOk(args, keySpec, want) {
  const keys = keySpec.split("|");
  const v = keys.map((k) => args?.[k]).find((x) => x !== undefined && x !== null && x !== "");
  if (want === "!") return v === undefined; // 그 조건이 없어야 통과 (묻지 않은 조건을 붙이지 않았는지)
  if (v === undefined) return false;
  if (want === "*") return true;
  if (typeof want === "string" && want.startsWith(">=")) return Number(v) >= Number(want.slice(2));
  if (typeof want === "string" && want.startsWith("<=")) return Number(v) <= Number(want.slice(2));
  if (typeof want === "string" && want.startsWith("~")) {
    const [lo, hi] = want.slice(1).split("..").map(Number);
    return Number(v) >= lo && Number(v) <= hi;
  }
  if (typeof want === "string" && /^\d{4}-\d{2}-\d{2}$/.test(want)) return String(v).replace(/[^0-9]/g, "") === want.replace(/-/g, "");
  return String(v) === String(want);
}

const STYLE_BAD = [/습니다/, /입니다/, /\[직전 조회/, /\[지금 화면/, /screen_stocks|find_\w+|get_stock|market_summary|rank_period_returns|sector_summary|index_status|rank_investor_net|compare_stocks|get_disclosures/];

/** 한 번 묻기 (history: 앞 대화) */
async function ask(history, context) {
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}`, "x-eval": "1" },
    body: JSON.stringify({ history, context }),
  });
  const body = await res.json().catch(() => ({}));
  return { res, body, ms: Date.now() - t0 };
}

/** 한 답 채점 — 2026-12-12: 여러 번 조회했으면 '마지막' 해당 도구 호출로 채점 (중간 호출만 맞아도 통과하던 것),
 *  expect: { titleIncludes: [...], titleExcludes: [...], minCards, maxCards } 로 실제 결과(카드 제목 = 서버가 실제로 쓴 조건·기간)도 확인 */
function grade(check, body) {
  const calls = body.calls ?? [];
  const last = [...calls].reverse().find((k) => check.tools.includes(k.name));
  const why = [];
  if (!last) why.push("도구 안 부름");
  else for (const [kk, w] of Object.entries(check.args ?? {})) if (!argOk(last.args, kk, w)) why.push(`조건 ${kk}=${JSON.stringify(last.args?.[kk.split("|")[0]])} (기대 ${w})`);
  const ex = check.expect ?? {};
  const title = body.cards?.title ?? "";
  const n = body.cards?.items?.length ?? 0;
  for (const t of ex.titleIncludes ?? []) if (!title.includes(t)) why.push(`결과 제목에 '${t}' 없음`);
  for (const t of ex.titleExcludes ?? []) if (title.includes(t)) why.push(`결과 제목에 '${t}'가 남아 있음`);
  if (ex.minCards != null && n < ex.minCards) why.push(`결과 ${n}개 < ${ex.minCards}`);
  if (ex.maxCards != null && n > ex.maxCards) why.push(`결과 ${n}개 > ${ex.maxCards}`);
  return why;
}

async function run(c) {
  // 이어 묻기: turns = [{q, tools, args, expect}, ...] — 앞 답의 lastQuery를 붙여 실제 화면처럼 이어감
  const turns = c.turns ?? [{ q: c.q, tools: c.tools, args: c.args, expect: c.expect }];
  const history = [...(c.history ?? [])];
  let total = 0;
  const notes = [];
  let body = {};
  for (const [i, t] of turns.entries()) {
    history.push({ role: "user", text: t.q });
    const r = await ask(history, c.context);
    total += r.ms;
    body = r.body;
    if (!r.res.ok) return { c, ok: false, why: `HTTP ${r.res.status} ${body?.error?.code ?? ""} (${i + 1}번째)`, ms: total };
    const why = t.tools ? grade(t, body) : [];
    if (why.length) notes.push(`${turns.length > 1 ? `${i + 1}번째 "${t.q}": ` : ""}${why.join(", ")}`);
    history.push({ role: "assistant", text: body.text ?? "", lastQuery: body.lastQuery });
  }
  const style = STYLE_BAD.filter((re) => re.test(body.text ?? "")).map(String);
  return {
    c,
    ok: notes.length === 0 && style.length === 0,
    toolOk: notes.length === 0,
    why: notes.join(" / ") || undefined,
    style,
    model: body.model,
    ms: total,
    calls: (body.calls ?? []).map((k) => `${k.cached ? "(재사용) " : ""}${k.name}${JSON.stringify(k.args)}`).join(" | "),
    title: body.cards?.title,
    answer: (body.text ?? "").slice(0, 120).replace(/\n/g, " "),
  };
}

const results = [];
for (const c of todo) {
  const r = await run(c).catch((e) => ({ c, ok: false, why: String(e) }));
  results.push(r);
  const mark = r.ok ? "PASS" : "FAIL";
  console.log(`${mark} ${c.id.padEnd(22)} ${(r.model ?? "").padEnd(22)} ${String(r.ms ?? "").padStart(6)}ms  ${r.why ?? ""} ${r.style?.length ? `형식: ${r.style.join(",")}` : ""}`);
  if (!r.ok) console.log(`      calls: ${r.calls ?? "-"}\n      결과: ${r.title ?? "-"}\n      answer: ${r.answer ?? "-"}`);
}
const pass = results.filter((r) => r.ok).length;
console.log(`\n결과: ${pass}/${results.length} 통과 (도구 ${results.filter((r) => r.toolOk).length}, 형식 ${results.filter((r) => r.style && !r.style.length).length})`);
fs.writeFileSync(path.join(here, "last-result.json"), JSON.stringify({ at: new Date().toISOString(), base: BASE, pass, total: results.length, results }, null, 2));

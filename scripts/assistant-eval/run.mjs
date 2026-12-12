// 데이터 비서 채점 — cases.json의 질문을 보내 'AI가 부른 도구·조건'과 '답 형식'을 자동 채점한다.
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

async function run(c) {
  const history = [...(c.history ?? []), { role: "user", text: c.q }];
  const t0 = Date.now();
  const res = await fetch(`${BASE}/api/assistant`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}`, "x-eval": "1" },
    body: JSON.stringify({ history, context: c.context }),
  });
  const body = await res.json().catch(() => ({}));
  const ms = Date.now() - t0;
  if (!res.ok) return { c, ok: false, why: `HTTP ${res.status} ${body?.error?.code ?? ""}`, ms };
  const calls = body.calls ?? [];
  const hit = calls.find((k) => c.tools.includes(k.name) && Object.entries(c.args ?? {}).every(([kk, w]) => argOk(k.args, kk, w)));
  const toolOk = !!hit;
  const style = STYLE_BAD.filter((re) => re.test(body.text ?? "")).map(String);
  return {
    c,
    ok: toolOk && style.length === 0,
    toolOk,
    style,
    model: body.model,
    ms,
    calls: calls.map((k) => `${k.cached ? "(재사용) " : ""}${k.name}${JSON.stringify(k.args)}`).join(" | "),
    answer: (body.text ?? "").slice(0, 120).replace(/\n/g, " "),
  };
}

const results = [];
for (const c of todo) {
  const r = await run(c).catch((e) => ({ c, ok: false, why: String(e) }));
  results.push(r);
  const mark = r.ok ? "PASS" : "FAIL";
  console.log(`${mark} ${c.id.padEnd(22)} ${(r.model ?? "").padEnd(22)} ${String(r.ms ?? "").padStart(6)}ms  ${r.why ?? (r.toolOk ? "" : "도구/조건 불일치")} ${r.style?.length ? `형식: ${r.style.join(",")}` : ""}`);
  if (!r.ok) console.log(`      calls: ${r.calls ?? "-"}\n      answer: ${r.answer ?? "-"}`);
}
const pass = results.filter((r) => r.ok).length;
console.log(`\n결과: ${pass}/${results.length} 통과 (도구 ${results.filter((r) => r.toolOk).length}, 형식 ${results.filter((r) => r.style && !r.style.length).length})`);
fs.writeFileSync(path.join(here, "last-result.json"), JSON.stringify({ at: new Date().toISOString(), base: BASE, pass, total: results.length, results }, null, 2));

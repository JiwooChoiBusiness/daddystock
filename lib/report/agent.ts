// 리포트 에이전트 한 턴 (ai365 report_html.run_turn 이식): 계획(함수 호출) → 데이터 조회 → HTML 작성(스트리밍) → 숫자·안전 검사 → 한 번 고침.
// 실패하면 예외 — 상태는 바뀌지 않는다(호출한 쪽이 복사본으로 돌림).
import { DATA_DECLS, DATA_TOOLS, runDataTool, sourceLabel, toolTitle, typesOf } from "./data";
import {
  applyEdits,
  dataBrief,
  detect,
  entry,
  HARD_ISSUES,
  isDefaultTitle,
  numberHits,
  outline,
  parseOutput,
  repairSeams,
  safetyIssues,
  sanitize,
  titleOf,
} from "./html";
import { Cancelled, generateCalls, streamText, type CallMeta } from "./llm";
import { AUTO_INSTRUCTION, PLAN_SYSTEM, RETRY_NOTE, WRITE_DECLS, WRITER_SYSTEM } from "./prompts";
import { DEFAULT_TITLE, MAX_HTML, MAX_SOURCES, type ReportMessage, type ReportState, type TraceEntry, type TurnEvent } from "./types";

const PLAN_ROUNDS = 3;
const PLAN_TOOLS = [...DATA_DECLS, ...WRITE_DECLS];

export class AgentError extends Error {}

type Emit = (e: TurnEvent) => void;

function history(messages: ReportMessage[], n = 10): string {
  const out = messages.slice(-n).flatMap((m) => {
    if (!m.text) return [];
    const tools = (m.trace ?? []).filter((t) => t.ok).map((t) => t.tool).join(", ");
    return [(m.role === "user" ? "사용자: " : "에이전트: ") + m.text.slice(0, 400) + (tools ? ` (실행한 도구: ${tools})` : "")];
  });
  return out.join("\n") || "(없음)";
}

function writerPrompt(state: ReportState, messages: ReportMessage[], instruction: string, mode: "edit" | "rewrite", note = ""): string {
  const parts = [
    `[대시보드 제목] ${isDefaultTitle(state.title) ? "(아직 없다: 데이터에 맞게 정해 <title> 과 머리에 쓴다)" : state.title}`,
    `[데이터]\n${dataBrief(state.sources)}`,
  ];
  const hist = messages.filter((m) => m.text).slice(-6);
  if (hist.length) parts.push(`[대화 기록]\n${history(hist, 6)}`);
  parts.push(`[요청]\n${instruction}`);
  if (note) parts.push(`[주의]\n${note}`);
  if (mode === "rewrite" || !state.html) {
    parts.push("[작업] 새로 쓰기: 출력 형식의 '새로 쓸 때'를 따른다." + (state.html ? " 지금 HTML 의 좋은 부분(디자인 · 구성)은 살려도 된다." : ""));
  } else {
    parts.push("[작업] 고치기: 바꿀 곳만 SEARCH/REPLACE 블록으로 출력한다. 구성을 크게 바꿔야 하면 문서 전체를 새로 쓴다.");
  }
  if (state.html) parts.push(`[지금 HTML]\n${state.html}`);
  return parts.join("\n\n");
}

function checkNote(hits: [string, string][], issues: string[]): string {
  const lines: string[] = [];
  if (hits.length) lines.push("화면에 데이터 숫자가 직접 적혀 있다. 이 숫자들을 JS 가 DS 데이터에서 계산해 넣도록 고친다: " + hits.map(([t, d]) => `${t}(${d})`).join(", "));
  if (issues.length) lines.push("샌드박스에서 막히거나 쓰면 안 되는 기능을 쓰고 있다. 빼거나 다른 방법으로 바꾼다: " + issues.join(", "));
  return lines.join("\n");
}

/** 작성기 한 번 스트리밍. live 면 문서 전체를 쓰는 동안 조각을 화면에 흘림(실시간 미리보기), 블록 고치기는 진행 표시만 */
async function stream(prompt: string, emit: Emit, signal?: AbortSignal, live = true, meta?: CallMeta): Promise<string> {
  let chars = 0;
  let last = 0;
  let text = "";
  let mode: "" | "doc" | "edit" = "";
  let pending = "";
  let lastFlush = 0;
  const flush = () => {
    if (!pending) return;
    emit({ type: "html_delta", text: pending });
    pending = "";
    lastFlush = Date.now();
  };
  const out = await streamText(
    WRITER_SYSTEM,
    prompt,
    (t) => {
      chars += t.length;
      if (chars - last > 600) {
        last = chars;
        emit({ type: "progress", chars });
      }
      if (!live) return;
      text += t;
      if (!mode) {
        mode = detect(text);
        if (mode) {
          emit({ type: "html_start", mode });
          if (mode === "doc") pending = text;
        }
      } else if (mode === "doc") pending += t;
      if (mode === "doc" && (pending.length > 2000 || Date.now() - lastFlush > 300)) flush();
    },
    () => {
      chars = last = 0;
      text = pending = "";
      mode = "";
      emit({ type: "phase", stage: "retry" });
      if (live) emit({ type: "html_reset" });
    },
    signal,
    meta
  );
  flush();
  return out;
}

/** HTML 쓰기 한 번 (필요하면 전체 다시 쓰기 · 고치기 포함) → [새 HTML, 요약, 바꾼 일, 실행 내역] */
async function write(
  state: ReportState,
  messages: ReportMessage[],
  instruction: string,
  mode: "edit" | "rewrite",
  emit: Emit,
  signal?: AbortSignal,
  meta?: CallMeta
): Promise<[string, string, string, TraceEntry[]]> {
  const trace: TraceEntry[] = [];
  emit({ type: "phase", stage: "html" });
  let out = parseOutput(await stream(writerPrompt(state, messages, instruction, mode), emit, signal, true, meta));
  let summary = out.kind === "doc" ? out.summary : "";
  let change = out.change || (out.kind === "doc" ? "" : out.summary);
  let page = "";
  if (out.kind === "edit" && state.html) {
    const [p, failed] = applyEdits(state.html, out.blocks);
    if (failed.length) trace.push(entry("edit_html", false, `찾지 못한 블록 ${failed.length}개: ${failed[0]}`));
    else {
      page = repairSeams(p);
      trace.push(entry("edit_html", true, `블록 ${out.blocks.length}개 적용 · ${page.length.toLocaleString("en-US")}자`, change));
    }
  } else if (out.kind === "doc") {
    page = out.html;
    trace.push(entry("write_html", true, `문서 전체 ${page.length.toLocaleString("en-US")}자`, change || summary));
  }
  if (!page) {
    emit({ type: "phase", stage: "retry" });
    emit({ type: "html_reset" });
    out = parseOutput(await stream(writerPrompt(state, messages, instruction, "rewrite", RETRY_NOTE), emit, signal, true, meta));
    if (out.kind !== "doc") {
      trace.push(entry("rewrite_html", false, "HTML 문서를 받지 못했어요"));
      throw new AgentError("HTML 을 만들지 못했어요. 요청을 조금 바꿔 다시 해 주세요.");
    }
    page = out.html;
    summary = out.summary || summary;
    change = out.change;
    trace.push(entry("rewrite_html", true, `문서 전체 ${page.length.toLocaleString("en-US")}자`, change || summary));
  }
  if (page.length > MAX_HTML) throw new AgentError(`HTML 이 너무 길어요(${page.length.toLocaleString("en-US")}자). 구성을 줄여 다시 요청해 주세요.`);

  emit({ type: "phase", stage: "check" });
  const hits = numberHits(page, state.sources);
  const issues = safetyIssues(page);
  if (!hits.length && !issues.length) trace.push(entry("check_html", true, "직접 적힌 데이터 숫자 · 막힌 기능 없음"));
  else {
    trace.push(entry("check_html", false, checkNote(hits, issues)));
    emit({ type: "phase", stage: "fix" });
    let fixed: string | null = null;
    try {
      const rep = parseOutput(await stream(writerPrompt({ ...state, html: page }, [], "검사에서 찾은 문제만 고쳐 줘.", "edit", checkNote(hits, issues)), emit, signal, false, meta));
      if (rep.kind === "edit") {
        const [cand, failed] = applyEdits(page, rep.blocks);
        fixed = failed.length ? null : repairSeams(cand);
      } else if (rep.kind === "doc") fixed = rep.html;
    } catch (e) {
      if (e instanceof Cancelled || signal?.aborted) throw e;
      console.warn("[report] 고치기 실패", (e as Error).message);
    }
    if (fixed && fixed.length <= MAX_HTML) {
      const leftHits = numberHits(fixed, state.sources);
      const leftIssues = safetyIssues(fixed);
      page = fixed;
      const clean = !leftHits.length && !leftIssues.length;
      trace.push(entry("fix_html", clean, clean ? "남은 문제 없음" : `남은 숫자 ${leftHits.length}개 · 남은 기능 ${leftIssues.length}개`));
    } else trace.push(entry("fix_html", false, "고친 결과를 적용하지 못해 쓴 HTML 을 그대로 둬요"));
  }
  const final = sanitize(page);
  if (!final || final.length > MAX_HTML) throw new AgentError("화면을 안전하게 정리하지 못해 적용하지 않았어요. 요청을 바꿔 다시 해 주세요.");
  const hard = [...new Set([...safetyIssues(page), ...safetyIssues(final)])].filter((i) => HARD_ISSUES.includes(i));
  if (hard.length) {
    trace.push(entry("check_html", false, "막은 코드가 남아 화면을 쓰지 않았어요: " + hard.join(", ")));
    throw new AgentError("화면이 바깥으로 이동하거나 연결하는 코드를 고치지 못해 적용하지 않았어요. 요청을 바꿔 다시 해 주세요.");
  }
  return [final, summary, change, trace];
}

export interface TurnResult {
  state: ReportState;
  reply: string;
  trace: TraceEntry[];
}

/** 한 턴. auto = 계획 없이 바로 첫 화면 */
export async function runTurn(
  input: ReportState,
  messages: ReportMessage[],
  message: string,
  emit: Emit,
  opts: { auto?: boolean; signal?: AbortSignal; meta?: CallMeta } = {}
): Promise<TurnResult> {
  const state: ReportState = JSON.parse(JSON.stringify(input));
  const trace: TraceEntry[] = [];
  const record = (e: TraceEntry) => {
    trace.push(e);
    emit({ type: "tool", entry: e });
  };
  let reply = "";
  let writeReq: [string, "edit" | "rewrite"] | null = null;

  if (opts.auto) writeReq = [message || AUTO_INSTRUCTION, "rewrite"];
  else {
    const results: string[] = [];
    for (let round = 0; round < PLAN_ROUNDS; round++) {
      emit({ type: "phase", stage: "plan" });
      const prompt =
        `[대시보드 제목] ${state.title}\n\n[데이터]\n${dataBrief(state.sources, 2)}\n\n[지금 화면]\n${outline(state.html)}\n\n` +
        `[대화 기록]\n${history(messages)}\n\n[요청]\n${message}` +
        (results.length
          ? `\n\n[이번 턴 도구 실행 결과]\n${results.join("\n")}\n\n남은 일이 있으면 도구를 부르고(새 데이터는 write_html 로 화면에 넣는다), 없으면 도구 없이 답한다.`
          : "");
      const res = await generateCalls(PLAN_SYSTEM, prompt, PLAN_TOOLS, opts.signal, opts.meta);
      if (res.text) reply = res.text;
      if (!res.calls.length) break;
      let queried = false;
      for (const call of res.calls.slice(0, 6)) {
        const { name, args } = call;
        if (DATA_TOOLS.has(name)) {
          emit({ type: "phase", stage: "data" });
          queried = true;
          try {
            if (state.sources.length >= MAX_SOURCES) throw new Error(`데이터는 ${MAX_SOURCES}개까지예요`);
            const r = await runDataTool(name, args);
            const added: { id: string; label: string; rows: number }[] = [];
            for (const t of r.tables) {
              if (state.sources.length >= MAX_SOURCES) break;
              const id = `s${state.sources.reduce((m, s) => Math.max(m, Number(s.id.slice(1)) || 0), 0) + 1}`;
              const label = sourceLabel(name, t.part, r.subject, r.tables.length > 1, args);
              state.sources.push({ id, label, tool: name, args, part: t.part, columns: t.columns, rows: t.rows, types: typesOf(t.columns, t.rows), fetchedAt: new Date().toISOString(), basDd: r.basDd });
              added.push({ id, label, rows: t.rows.length });
            }
            // 화면(도구 단계)에는 사람이 읽는 이름만, 계획 모델에게는 Source id 도
            const e = entry("query_data", true, added.map((x) => `${x.label} ${x.rows}행`).join(", "), `${added[0]?.label ?? toolTitle(name)} 데이터를 받았어요`);
            if (added.length) e.source = added.at(-1)!.id;
            record(e);
            results.push(`${results.length + 1}. ${name} → 성공: ${added.map((x) => `${x.id} "${x.label}" 행 ${x.rows}개`).join(", ")}`);
          } catch (err) {
            record(entry("query_data", false, `${toolTitle(name)}: ${(err as Error).message}`));
            results.push(`${results.length + 1}. ${name} → 실패: ${(err as Error).message}`);
          }
        } else if (name === "write_html") {
          writeReq = [String(args.instruction ?? "").trim() || message, String(args.mode ?? "") === "rewrite" ? "rewrite" : "edit"];
        } else if (name === "rename_report") {
          const title = String(args.title ?? "").trim().slice(0, 120);
          if (title) {
            state.title = title;
            record(entry("rename_report", true, `제목을 "${title}"(으)로`, `대시보드 제목을 '${title}'(으)로 바꿨어요.`));
          } else record(entry("rename_report", false, "제목이 비어 있어요"));
        } else record(entry(name || "unknown", false, `알 수 없는 도구예요: ${name}`));
      }
      if (writeReq || !queried) break;
    }
    const added = trace.some((t) => t.tool === "query_data" && t.ok);
    if (!writeReq && added) writeReq = [message, state.html ? "edit" : "rewrite"]; // 새 데이터는 화면에 넣는다
    if (!writeReq && !state.html && state.sources.length && !reply) writeReq = [message || AUTO_INSTRUCTION, "rewrite"];
  }

  if (writeReq) {
    const had = !!state.html;
    const [page, summary, change, steps] = await write(state, messages, writeReq[0], had ? writeReq[1] : "rewrite", emit, opts.signal, opts.meta);
    for (const s of steps) record(s);
    state.html = page;
    if (!had || steps.some((s) => s.tool === "write_html" || s.tool === "rewrite_html")) {
      if (summary && (!had || change)) state.summary = summary;
      if (isDefaultTitle(state.title) && titleOf(page)) state.title = titleOf(page);
    }
    reply = change || summary || (had ? "대시보드를 고쳤어요." : "대시보드를 만들었어요.");
  } else if (!reply) {
    const failed = trace.filter((t) => !t.ok);
    reply = failed.length ? `하지 못했어요: ${failed[0].detail}` : "바꿀 것이 없었어요.";
  }
  if (!state.title) state.title = DEFAULT_TITLE;
  return { state, reply, trace };
}

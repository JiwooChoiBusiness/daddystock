// 텔레그램 → 이 PC의 Claude Code 작업 봇 (관리자 PC에서만 실행, 서버·Vercel과 무관)
// - 텔레그램을 직접 확인(long polling)한다 → 이 PC에 들어오는 연결 없음. 봇 토큰은 이 PC의 설정 폴더에만.
// - 짝지은 한 사람(텔레그램 chat id)의 메시지만 받는다. 처음엔 콘솔에 뜬 6자리 코드로 '/start 코드'.
// - 작업은 봇 전용 폴더(../trend-dash-bot, git worktree)의 tg/... 브랜치에서 Claude CLI로 커밋까지만.
//   관리자가 직접 쓰는 trend-dash 폴더와 브랜치가 섞이지 않는다.
// - 배포는 사용자가 /deploy를 보낼 때 봇이 검사(타입·lint·시험) 통과 후 origin/main 위로 올려 직접 푸시.
// - AI에게는 git push·curl·WebFetch·비밀값(.env*) 읽기를 막고, 미리 허락한 도구 말고는 묻지 않고 거부(dontAsk).
// 실행: scripts/tg-bot/start-bot.ps1   (처음 한 번 setup.ps1, 설정 폴더 %USERPROFILE%\.daddystock-bot\)
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAIN_REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REPO = path.resolve(MAIN_REPO, "..", "trend-dash-bot");
const DIR = path.join(os.homedir(), ".daddystock-bot");
const TOKEN_FILE = path.join(DIR, "token.txt");
const STATE_FILE = path.join(DIR, "state.json");
const LOG_FILE = path.join(DIR, "bot.log");
const HANDBOOK = path.join(os.homedir(), "Downloads", "daddystock-인수인계", "01_HANDBOOK.md");
const TASK_TIMEOUT_MS = 25 * 60_000;
fs.mkdirSync(DIR, { recursive: true });

const log = (...a) => {
  const line = `[${new Date().toISOString()}] ${a.join(" ")}`;
  console.log(line);
  fs.appendFileSync(LOG_FILE, line + "\n");
};
if (!fs.existsSync(path.join(REPO, ".git"))) {
  console.error(`봇 작업 폴더가 없어요: ${REPO} — scripts/tg-bot/setup.ps1 을 먼저 실행해 주세요.`);
  process.exit(1);
}
if (!fs.existsSync(TOKEN_FILE) || !fs.readFileSync(TOKEN_FILE, "utf8").trim()) {
  console.error(`봇 토큰이 없어요: ${TOKEN_FILE} 에 BotFather가 준 토큰 한 줄을 저장해 주세요.`);
  process.exit(1);
}
const API = `https://api.telegram.org/bot${fs.readFileSync(TOKEN_FILE, "utf8").trim()}`;

let state = {};
try {
  state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
} catch {
  state = {};
}
const saveState = () => fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 1));

// 짝짓기 코드 (짝이 없을 때만, 실행할 때마다 새로)
const pairCode = state.chatId ? null : String(Math.floor(100000 + Math.random() * 900000));
if (pairCode) log(`짝짓기 코드: ${pairCode} — 텔레그램에서 봇에게 '/start ${pairCode}' 를 보내세요`);

async function tg(method, body) {
  const res = await fetch(`${API}/${method}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new Error(`${method}: ${j.description ?? res.status}`);
  return j.result;
}
async function say(text) {
  if (!state.chatId) return;
  for (let i = 0; i < text.length; i += 3900) {
    // 일시적인 네트워크 오류는 몇 번 다시 시도
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        await tg("sendMessage", { chat_id: state.chatId, text: text.slice(i, i + 3900) });
        break;
      } catch (e) {
        log(`보내기 실패 (${attempt}/4)`, e.message);
        if (attempt < 4) await new Promise((r) => setTimeout(r, 2000 * attempt));
      }
    }
  }
}

// ── git (봇 작업 폴더에서) ──
const git = (...args) => {
  const r = spawnSync("git", args, { cwd: REPO, encoding: "utf8" });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
};
const branch = () => git("rev-parse", "--abbrev-ref", "HEAD").out;
const clean = () => git("status", "--porcelain").out === "";
const ahead = () => git("log", "origin/main..HEAD", "--oneline").out;

// ── Claude CLI ──
const ALLOWED = [
  "Read", "Edit", "Write", "Glob", "Grep",
  "Bash(git status:*)", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git add:*)", "Bash(git commit:*)", "Bash(git show:*)",
  "Bash(npx tsc:*)", "Bash(npx eslint:*)", "Bash(npx vitest:*)", "Bash(npm run lint:*)", "Bash(npm test:*)",
  "Bash(ls:*)", "Bash(cat:*)", "Bash(grep:*)", "Bash(head:*)", "Bash(tail:*)", "Bash(wc:*)",
];
const DENIED = ["Bash(git push:*)", "Bash(curl:*)", "WebFetch", "Read(**/.env*)", "Read(**/.auth-store/**)", "Read(**/.daddystock-bot/**)"];
const rules = () => `

[텔레그램 대화 안내 — 사용자(daddystock 관리자, 아들)가 폰 텔레그램으로 보낸 메시지야]
- 그냥 대화·질문·의논이면 평소처럼 자연스럽게 한국어 해요체로 대답해. 텔레그램이라 짧고 읽기 쉽게 (표 대신 글머리표).
- 프로젝트 질문이면 저장소의 AGENTS.md와 ${HANDBOOK} (구조·데이터 흐름·작업 원칙)을 참고해서 답해.
- 코드 작업을 요청받았을 때만 이 규칙을 지켜:
  · 지금 브랜치(${branch()})에서만 작업하고 커밋까지만. git push·배포·main 변경은 하지 마 (사용자가 /deploy로 따로 승인).
  · 알림·카카오·예약 작업 주소를 부르지 마. 비밀값(.env 등)을 읽거나 출력하지 마.
  · 커밋 전에 npx tsc --noEmit -p . 와 npx vitest run 을 통과시켜. 커밋 메시지 끝에 'Co-Authored-By: Claude <noreply@anthropic.com>'.
  · 끝나면 10줄 이내 보고: 한 일 · 확인한 것(시험 결과) · 못 한 것/남은 것.
  · 요청이 모호하거나 위험하면 작업하지 말고 무엇을 확인해야 하는지 물어봐.`;

/** 공식 설치본(claude.exe)이면 셸 없이 바로, 아니면 셸로(인자를 따옴표로 감싸서) */
function claudeCommand(args) {
  const exe = path.join(os.homedir(), ".local", "bin", process.platform === "win32" ? "claude.exe" : "claude");
  if (fs.existsSync(exe)) return { cmd: exe, args, shell: false };
  return { cmd: "claude", args: process.platform === "win32" ? args.map((x) => `"${x}"`) : args, shell: process.platform === "win32" };
}

let running = null; // { proc, started, text }

function runClaude(text) {
  return new Promise((resolve) => {
    const args = ["-p", "--output-format", "json", "--permission-mode", "dontAsk", "--allowedTools", ...ALLOWED, "--disallowedTools", ...DENIED];
    if (state.sessionId) args.push("--resume", state.sessionId);
    const c = claudeCommand(args);
    const proc = spawn(c.cmd, c.args, { cwd: REPO, shell: c.shell, windowsHide: true });
    running = { proc, started: Date.now(), text };
    let out = "";
    let err = "";
    proc.stdout.on("data", (d) => (out += d));
    proc.stderr.on("data", (d) => (err += d));
    const timer = setTimeout(() => proc.kill(), TASK_TIMEOUT_MS);
    proc.on("close", (code) => {
      clearTimeout(timer);
      running = null;
      try {
        const j = JSON.parse(out);
        if (j.session_id) {
          state.sessionId = j.session_id;
          saveState();
        }
        resolve({ ok: !j.is_error, text: String(j.result ?? "").trim() || "(보고 없음)" });
      } catch {
        resolve({ ok: false, text: `Claude 실행 실패 (코드 ${code}): ${(err || out).slice(0, 800)}` });
      }
    });
    // 지시는 표준 입력으로 (명령줄 인자로 넘기면 한글·특수문자가 깨질 수 있음)
    proc.stdin.end(text + rules());
  });
}

async function startTask(text) {
  if (running) return say(`지금 다른 작업 중이에요 (${Math.round((Date.now() - running.started) / 60000)}분째). 끝나면 다시 보내 주세요. 멈추려면 /cancel`);
  if (!state.branch) {
    // 새 작업: GitHub main 최신에서 브랜치
    if (!clean()) return say("봇 작업 폴더에 저장 안 된 변경이 있어서 시작하지 않았어요. PC에서 확인이 필요해요.");
    const f = git("fetch", "origin");
    if (!f.ok) return say(`GitHub에서 최신을 못 받았어요: ${f.out.slice(0, 300)}`);
    const name = `tg/${new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 16).replace(/[-:T]/g, "")}`;
    const nb = git("checkout", "-B", name, "origin/main");
    if (!nb.ok) return say(`브랜치를 못 만들었어요: ${nb.out.slice(0, 300)}`);
    state.branch = name;
    saveState();
  } else if (branch() !== state.branch) {
    const co = git("checkout", state.branch);
    if (!co.ok) return say(`작업 브랜치로 못 바꿨어요: ${co.out.slice(0, 300)}`);
  }
  log("받음", text.slice(0, 120));
  // 텔레그램 '입력 중…' 표시 (5초마다 다시), 1분 넘게 걸리면 한 번 알림
  const typing = () => tg("sendChatAction", { chat_id: state.chatId, action: "typing" }).catch(() => {});
  typing();
  const started = Date.now();
  let told = false;
  const ticker = setInterval(() => {
    typing();
    if (!told && Date.now() - started > 60_000) {
      told = true;
      say("작업이 길어지고 있어요. 끝나면 알려 드릴게요 (/status로 확인, /cancel로 멈춤).");
    }
  }, 5000);
  const r = await runClaude(text).finally(() => clearInterval(ticker));
  const commits = ahead();
  log("끝", r.ok ? "ok" : "fail", commits ? "커밋 있음" : "커밋 없음");
  if (!commits && clean()) {
    // 파일을 바꾸지 않은 대화·질문: 작업 브랜치를 치우고 답만
    git("checkout", "--detach", "origin/main");
    git("branch", "-D", state.branch);
    state.branch = null;
    saveState();
    return say(r.text);
  }
  const stat = git("diff", "--stat", "origin/main").out.split("\n").slice(-1)[0] ?? "";
  await say(`${r.text}\n\n— 브랜치 ${state.branch}${commits ? `\n커밋:\n${commits}` : "\n(커밋 안 된 변경 있음)"}${stat ? `\n${stat}` : ""}\n\n배포: /deploy · 버리기: /discard · 이어서 지시하면 같은 브랜치에 쌓여요`);
}

function check(cmd, args) {
  const r = spawnSync(cmd, args, { cwd: REPO, encoding: "utf8", shell: process.platform === "win32" });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

async function deploy() {
  if (running) return say("작업이 끝난 뒤에 배포할 수 있어요.");
  if (!state.branch) return say("배포할 작업이 없어요.");
  if (!clean()) return say("저장 안 된 변경이 있어 배포하지 않았어요.");
  git("fetch", "origin");
  if (!ahead()) return say("main과 달라진 커밋이 없어요. /discard로 정리할까요?");
  // 그사이 main이 앞서갔으면 그 위로 다시 올림 (충돌이면 멈춤)
  if (!git("merge-base", "--is-ancestor", "origin/main", "HEAD").ok) {
    const rb = git("rebase", "origin/main");
    if (!rb.ok) {
      git("rebase", "--abort");
      return say(`main이 그사이 바뀌어서 합치다 충돌이 났어요. 배포하지 않았어요.\n${rb.out.slice(0, 600)}`);
    }
  }
  await say("검사 중이에요 (타입·lint·시험)...");
  for (const [cmd, args] of [["npx", ["tsc", "--noEmit", "-p", "."]], ["npx", ["eslint", "app", "lib", "components", "proxy.ts"]], ["npx", ["vitest", "run"]]]) {
    const r = check(cmd, args);
    if (!r.ok) return say(`검사 실패라 배포하지 않았어요: ${cmd} ${args[0]}\n${r.out.slice(-1500)}`);
  }
  const b = state.branch;
  const push = git("push", "origin", "HEAD:main");
  if (!push.ok) return say(`배포(푸시) 실패: ${push.out.slice(0, 600)}\n작업 브랜치는 그대로예요.`);
  const sha = git("rev-parse", "--short", "HEAD").out;
  git("fetch", "origin");
  git("checkout", "--detach", "origin/main");
  git("branch", "-D", b);
  state.branch = null;
  saveState();
  await say(`배포했어요 (main ${sha}). 1분쯤 뒤 사이트에 반영돼요.`);
}

async function discard() {
  if (running) return say("작업 중에는 버릴 수 없어요. 먼저 /cancel");
  if (!state.branch) return say("버릴 작업이 없어요.");
  const b = state.branch;
  git("reset", "--hard");
  git("clean", "-fd");
  git("fetch", "origin");
  git("checkout", "--detach", "origin/main");
  git("branch", "-D", b);
  state.branch = null;
  saveState();
  await say(`작업 브랜치 ${b}를 버렸어요. main은 그대로예요.`);
}

const HELP = `daddystock 작업 봇
- 그냥 대화하듯 보내면 돼요. 코드 작업을 부탁하면 PC에서 작업하고 보고해요 (별도 브랜치, 커밋까지만)
- /status 지금 상태 · /deploy 검사 후 배포 · /discard 작업 버리기
- /cancel 진행 중인 작업 멈추기 · /new 대화 새로 시작(이전 맥락 지움)`;

async function handle(msg) {
  const chatId = msg.chat?.id;
  const text = String(msg.text ?? "").trim();
  if (!state.chatId) {
    if (pairCode && text === `/start ${pairCode}`) {
      state.chatId = chatId;
      saveState();
      log("짝 지음", chatId);
      return say(`짝지었어요. 이제 이 대화에서만 지시를 받아요.\n\n${HELP}`);
    }
    log("짝 안 된 메시지 무시", chatId);
    return;
  }
  if (chatId !== state.chatId) return log("다른 사람 메시지 무시", chatId);
  if (!text) return;
  if (text === "/help" || text === "/start") return say(HELP);
  if (text === "/status") {
    return say(
      running
        ? `작업 중 (${Math.round((Date.now() - running.started) / 60000)}분째): ${running.text.slice(0, 200)}`
        : `쉬는 중 · 작업 브랜치: ${state.branch ?? "없음"}${state.branch ? `\n${ahead() || "(커밋 없음)"}` : ""}`
    );
  }
  if (text === "/deploy") return deploy();
  if (text === "/discard") return discard();
  if (text === "/cancel") {
    if (!running) return say("진행 중인 작업이 없어요.");
    running.proc.kill();
    return say("멈췄어요. 그때까지 바뀐 파일은 브랜치에 남아 있을 수 있어요 (/status, /discard).");
  }
  if (text === "/new") {
    state.sessionId = null;
    saveState();
    return say("대화를 새로 시작해요 (이전 맥락은 쓰지 않아요).");
  }
  return startTask(text);
}

let offset = state.offset ?? 0;
log(`봇 시작 (작업 폴더 ${REPO})`);
for (;;) {
  try {
    const updates = await tg("getUpdates", { offset, timeout: 50, allowed_updates: ["message"] });
    for (const u of updates) {
      offset = u.update_id + 1;
      state.offset = offset;
      saveState();
      if (u.message) handle(u.message).catch((e) => log("처리 오류", e.message));
    }
  } catch (e) {
    log("텔레그램 연결 오류", e.message);
    await new Promise((r) => setTimeout(r, 5000));
  }
}

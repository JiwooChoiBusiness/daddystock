// 짝지은 텔레그램으로 알림 한 통 보내기 (작업 끝 알림용). 토큰·chat id 는 봇 설정 폴더에서 읽고 화면에 찍지 않음
// 사용: node scripts/tg-bot/notify.mjs "보낼 말"
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DIR = path.join(os.homedir(), ".daddystock-bot");
const text = process.argv.slice(2).join(" ").trim();
if (!text) {
  console.error("보낼 말을 적어 주세요");
  process.exit(1);
}
let token = "";
let chatId = null;
try {
  token = fs.readFileSync(path.join(DIR, "token.txt"), "utf8").trim();
  chatId = JSON.parse(fs.readFileSync(path.join(DIR, "state.json"), "utf8")).chatId ?? null;
} catch {
  /* 아래에서 안내 */
}
if (!token || !chatId) {
  console.error("봇 설정(토큰·짝지은 대화)이 없어요");
  process.exit(1);
}
for (let attempt = 1; attempt <= 3; attempt++) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chat_id: chatId, text: text.slice(0, 3900) }) });
    const j = await res.json().catch(() => ({}));
    if (j.ok) {
      console.log("보냈어요");
      process.exit(0);
    }
    console.error(`실패 (${attempt}/3): ${j.description ?? res.status}`);
  } catch (e) {
    console.error(`실패 (${attempt}/3): ${e.message}`);
  }
  await new Promise((r) => setTimeout(r, 2000 * attempt));
}
process.exit(1);

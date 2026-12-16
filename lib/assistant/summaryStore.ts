import { randomBytes } from "node:crypto";
import { getText, hitCounter, putTextTTL, storeEnabled } from "@/lib/server/objectStore";
import type { SummaryInput, SummaryTicket } from "./summary";

const TTL = 15 * 60;
type Snapshot = { owner: string; logId: string; expiresAt: number; input: SummaryInput };
const local = new Map<string, Snapshot>();

// 운영 서버에서는 인스턴스가 바뀌어도 같은 결과를 사용한다. 로컬 실행 시에만 메모리로 대체한다.
export async function saveSummary(input: SummaryInput, owner: string, logId: string): Promise<SummaryTicket> {
  const id = randomBytes(24).toString("hex");
  const expiresAt = Date.now() + TTL * 1000;
  const data = { input, owner, logId, expiresAt };
  if (storeEnabled()) {
    await putTextTTL("assistant-summary:" + id, JSON.stringify(data), TTL);
  } else {
    for (const [key, item] of local) if (item.expiresAt <= Date.now()) local.delete(key);
    if (local.size >= 100) local.delete(local.keys().next().value!);
    local.set(id, data);
  }
  return { id, expiresAt };
}

export async function takeSummary(id: string, owner: string): Promise<Snapshot | null> {
  if (!/^[a-f0-9]{48}$/.test(id)) return null;
  const shared = storeEnabled();
  const data: Snapshot | null = shared ? JSON.parse(await getText("assistant-summary:" + id) ?? "null") : local.get(id) ?? null;
  if (!data || data.expiresAt <= Date.now() || data.owner !== owner) return null;
  // 한 결과에 한 번만 허용한다. 여러 창이나 중복 클릭도 같은 횟수로 제한한다.
  if (shared) {
    if (await hitCounter("assistant-summary-used:" + id, TTL) !== 1) return null;
  } else local.delete(id);
  return data;
}

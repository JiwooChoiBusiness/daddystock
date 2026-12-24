// 게스트 사용 한도 (서버 전용) — 체험 손님이 AI 무료 한도와 저장소 예산을 다 써서 가족이 못 쓰는 일이 없게.
import { hitCounter, storeEnabled } from "@/lib/server/objectStore";
import { isGuestId } from "./guest";

/** 체험 시작: 접속(IP)당 하루 3번, 모두 합쳐 하루 100번 */
const START = { ip: 3, all: 100 };
/** 한 사람 / 모두 합쳐 하루 */
const USE = {
  assist: { each: 5, all: 60, label: "질문은" },
  lab: { each: 5, all: 40, label: "실험실 대화는" },
  bulk: { each: 5, all: 60, label: "여러 종목 실험은" },
  report: { each: 3, all: 30, label: "리포트 요청은" },
} as const;
export type GuestUse = keyof typeof USE;

const kstDate = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

/** 시작해도 되면 null, 아니면 안내 문구 */
export async function guestStartLimit(ip: string): Promise<string | null> {
  if (!storeEnabled()) return null;
  if ((await hitCounter(`rl:guest:ip:${ip}:${kstDate()}`, 26 * 3600)) > START.ip) return `체험은 하루에 ${START.ip}번까지 할 수 있어요. 내일 다시 와 주세요.`;
  if ((await hitCounter(`rl:guest:start:${kstDate()}`, 26 * 3600)) > START.all) return "오늘 체험 자리가 다 찼어요. 내일 다시 와 주세요.";
  return null;
}

/** 게스트가 아니거나 한도 안이면 null, 넘었으면 안내 문구 */
export async function guestUseLimit(id: string | undefined, use: GuestUse): Promise<string | null> {
  if (!id || !isGuestId(id) || !storeEnabled()) return null;
  const u = USE[use];
  if ((await hitCounter(`rl:guest:${use}:${id}`, 3600)) > u.each) return `체험 중 ${u.label} ${u.each}번까지 할 수 있어요.`;
  if ((await hitCounter(`rl:guest:${use}:all:${kstDate()}`, 26 * 3600)) > u.all) return "오늘 체험용 AI를 다 썼어요. 다른 화면은 계속 볼 수 있어요.";
  return null;
}

/** 한 번 체험에 계정 정보를 쓰는 요청 400번까지 (화면을 오가는 데는 넉넉, 자동으로 두드리는 것만 막음) */
export async function guestTooBusy(id: string): Promise<boolean> {
  return storeEnabled() && (await hitCounter(`rl:guest:req:${id}`, 900)) > 400;
}

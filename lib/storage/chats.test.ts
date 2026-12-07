import "fake-indexeddb/auto"; // node에서 IndexedDB 흉내
import { beforeAll, describe, expect, it, vi } from "vitest";
import { MAX_CHATS, MAX_MSGS, deleteChat, getCurrentChatId, listChats, saveChat } from "./chats";

type M = { role: "user" | "assistant"; text: string };
const turn = (q: string): M[] => [
  { role: "user", text: q },
  { role: "assistant", text: `답: ${q}` },
];

beforeAll(() => {
  // 예전 localStorage 기록 1개 → 처음 열 때 IndexedDB로 옮겨져야 함
  const mem = new Map<string, string>([
    ["td.v1.chats", JSON.stringify({ currentId: "old", chats: [{ id: "old", title: "예전 대화", createdAt: 1, updatedAt: 1, msgs: turn("예전 대화") }] })],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => mem.get(k) ?? null,
    removeItem: (k: string) => void mem.delete(k),
  });
});

describe("채팅 기록 (IndexedDB, 이 기기 저장)", () => {
  it("예전 localStorage 기록을 옮기고 지운다", async () => {
    const chats = await listChats<M>();
    expect(chats.map((c) => c.id)).toEqual(["old"]);
    expect(await getCurrentChatId()).toBe("old");
    expect(localStorage.getItem("td.v1.chats")).toBeNull();
  });

  it("저장하면 최근 순·지금 대화가 되고, 제목은 첫 질문·기준일 유지, 큰 목록도 그대로", async () => {
    const big = { role: "assistant" as const, text: "목록", cards: { title: "오늘 상승", items: Array.from({ length: 600 }, (_, i) => ({ code: String(i) })) } };
    await saveChat("a", [...turn("삼성전자 수급 어때?"), big], "20261204");
    await new Promise((r) => setTimeout(r, 2));
    await saveChat("b", turn("오늘 장 요약해줘"));
    await new Promise((r) => setTimeout(r, 2));
    await saveChat("a", [...turn("삼성전자 수급 어때?"), big, ...turn("그중 외국인만")]);
    const chats = await listChats<M & { cards?: { items: unknown[] } }>();
    expect(chats.slice(0, 2).map((c) => c.id)).toEqual(["a", "b"]);
    expect(await getCurrentChatId()).toBe("a");
    expect(chats[0].title).toBe("삼성전자 수급 어때?");
    expect(chats[0].basDd).toBe("20261204");
    expect(chats[0].msgs[2].cards?.items).toHaveLength(600);
  });

  it("대화 수·메시지 수 상한, 지우기", async () => {
    for (let i = 0; i < MAX_CHATS + 3; i++) await saveChat(`c${i}`, turn(`질문 ${i}`));
    expect(await listChats()).toHaveLength(MAX_CHATS);
    await saveChat("long", Array.from({ length: 30 }, (_, i) => turn(`q${i}`)).flat());
    expect((await listChats<M>())[0].msgs).toHaveLength(MAX_MSGS);
    await deleteChat("long");
    expect(await getCurrentChatId()).toBeNull();
    expect((await listChats()).some((c) => c.id === "long")).toBe(false);
  }, 20_000); // 저장 20여 번 — 전체 시험을 동시에 돌리면 기본 5초를 넘길 때가 있음
});

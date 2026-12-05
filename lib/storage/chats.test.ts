import { beforeAll, describe, expect, it, vi } from "vitest";

// node 환경 — localStorage만 흉내 낸다
beforeAll(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    },
  });
});

type M = { role: "user" | "assistant"; text: string };
const turn = (q: string): M[] => [
  { role: "user", text: q },
  { role: "assistant", text: `답: ${q}` },
];

describe("채팅 기록 (이 기기 저장)", async () => {
  const { MAX_CHATS, MAX_MSGS, deleteChat, getChats, saveChat, setCurrentChat } = await import("./chats");

  it("저장하면 맨 앞·지금 대화가 되고, 제목은 첫 질문·기준일은 유지", () => {
    saveChat("a", turn("삼성전자 수급 어때?"), "20261204");
    saveChat("b", turn("오늘 장 요약해줘"));
    saveChat("a", [...turn("삼성전자 수급 어때?"), ...turn("그중 외국인만")]);
    const s = getChats<M>();
    expect(s.currentId).toBe("a");
    expect(s.chats.map((c) => c.id)).toEqual(["a", "b"]);
    expect(s.chats[0].title).toBe("삼성전자 수급 어때?");
    expect(s.chats[0].basDd).toBe("20261204");
    expect(s.chats[0].msgs).toHaveLength(4);
  });

  it("대화는 최대 개수·메시지 수까지만 남긴다", () => {
    for (let i = 0; i < MAX_CHATS + 5; i++) saveChat(`c${i}`, turn(`질문 ${i}`));
    expect(getChats().chats).toHaveLength(MAX_CHATS);
    saveChat("long", Array.from({ length: 30 }, (_, i) => turn(`q${i}`)).flat());
    expect(getChats<M>().chats[0].msgs).toHaveLength(MAX_MSGS);
  });

  it("지우기·새 대화", () => {
    setCurrentChat("long");
    deleteChat("long");
    expect(getChats().currentId).toBeNull();
    expect(getChats().chats.some((c) => c.id === "long")).toBe(false);
  });
});

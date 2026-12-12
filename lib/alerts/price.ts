// 가격 알림 (순수 함수 — 저장·네트워크 없음). 사용자가 정한 가격에 닿으면 바로 카톡 (진입가·목표가·손절가를 대신함, 2026-12-12)
// 정할 때의 지금 가격보다 높으면 '이상 되면', 낮으면 '이하 되면'. 한 번 닿으면 끝(도착함으로 남음) — 다시 받으려면 새로 정함
export interface PriceAlert {
  id: string;
  symbol: string; // 005930.KS
  name: string;
  dir: "above" | "below";
  price: number;
  basePrice: number; // 정할 때 가격
  createdAt: number;
  hitAt?: number; // 닿은 시각
  hitPrice?: number; // 닿았을 때 가격 (장중 분봉 고가·저가 또는 그날 고가·저가)
  via?: "live" | "evening"; // 장중에 바로 / 저녁 점검에서
}

export const MAX_ALERTS = 50;

/** 지금 가격 기준으로 방향 정하기 — 같은 값이면 만들 수 없음 */
export function makeAlert(input: { id: string; symbol: string; name: string; price: number; basePrice: number; now: number }): PriceAlert {
  const price = Math.round(input.price);
  if (!(price > 0)) throw new Error("알림 가격을 정해 주세요");
  if (!(input.basePrice > 0)) throw new Error("지금 가격을 몰라서 정할 수 없어요");
  if (price === Math.round(input.basePrice)) throw new Error("지금 가격과 다른 가격으로 정해 주세요");
  return { id: input.id, symbol: input.symbol, name: input.name, dir: price > input.basePrice ? "above" : "below", price, basePrice: input.basePrice, createdAt: input.now };
}

export interface Bar {
  time: number; // 봉 시작 시각 (ms)
  high: number;
  low: number;
}

/** 분봉들 중 알림을 정한 뒤(그리고 지난 확인 뒤) 처음 닿은 봉 — 없으면 null */
export function firstHit(a: PriceAlert, bars: Bar[], since: number): { at: number; price: number } | null {
  for (const b of bars) {
    if (b.time + 60_000 <= since) continue; // 정하기 전에 끝난 봉은 안 봄
    if (a.dir === "above" ? b.high >= a.price : b.low <= a.price) return { at: b.time, price: a.dir === "above" ? b.high : b.low };
  }
  return null;
}

/** 지금 가격에서 알림 가격까지 몇 % (양수 = 더 올라야, 음수 = 더 내려야) */
export const distancePct = (a: Pick<PriceAlert, "price">, now: number) => (now > 0 ? (a.price / now - 1) * 100 : NaN);

const won = (v: number) => Math.round(v).toLocaleString("ko-KR");
const hm = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(11, 16);

/** 카톡 한 통 (200자 안, 넘치면 '외 N개') */
export function buildAlertMessage(hits: PriceAlert[], limit = 200): string {
  const lines = hits.map((h) => `${h.dir === "above" ? "🔺" : "🔻"} ${h.name} ${won(h.price)}원 ${h.dir === "above" ? "이상" : "이하"} 도달${h.via === "evening" ? " (오늘 장중)" : h.hitAt ? ` (${hm(h.hitAt)} 무렵 ${won(h.hitPrice ?? h.price)}원)` : ""}`);
  let text = "[가격 알림]";
  for (let i = 0; i < lines.length; i++) {
    const rest = lines.length - i - 1;
    const tail = rest > 0 ? `\n외 ${rest}개` : "";
    if ((text + "\n" + lines[i] + tail).length > limit) {
      text += `\n외 ${lines.length - i}개`;
      break;
    }
    text += "\n" + lines[i];
  }
  return text.slice(0, limit);
}

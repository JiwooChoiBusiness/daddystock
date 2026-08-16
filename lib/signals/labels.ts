import type { Interval, Signal } from "@/lib/types";

// "5×20" 같은 축약 표기를 사용자 친화적 문구로 변환

/** 주기 → 이평선 단위 ("5일선", "5주선", "5개월선", 분봉은 "5봉선") */
export function unitForInterval(interval: Interval): string {
  switch (interval) {
    case "1d":
      return "일";
    case "1wk":
      return "주";
    case "1mo":
      return "개월";
    default:
      return "봉";
  }
}

/** "5" → "5일선", "EMA12" → "EMA12선" */
export function maLineName(label: string, unit: string): string {
  return /^\d+$/.test(label) ? `${label}${unit}선` : `${label}선`;
}

/** "5일선이 20일선 위로 올라왔어요" / "…아래로 내려갔어요" */
export function crossPhrase(pair: Signal["pair"], direction: Signal["direction"], unit: string): string {
  const fast = maLineName(pair.fastLabel, unit);
  const slow = maLineName(pair.slowLabel, unit);
  return direction === "golden" ? `${fast}이 ${slow} 위로 올라왔어요` : `${fast}이 ${slow} 아래로 내려갔어요`;
}

/** 짧은 버전: "5일선이 20일선 위로" */
export function crossPhraseShort(pair: Signal["pair"], direction: Signal["direction"], unit: string): string {
  const fast = maLineName(pair.fastLabel, unit);
  const slow = maLineName(pair.slowLabel, unit);
  return direction === "golden" ? `${fast}이 ${slow} 위로` : `${fast}이 ${slow} 아래로`;
}

/** "5×20" 형태의 pairLabel → "5일선 × 20일선" */
export function describePairLabel(pairLabel: string, unit: string): string {
  return pairLabel
    .split("×")
    .map((p) => maLineName(p.trim(), unit))
    .join(" × ");
}

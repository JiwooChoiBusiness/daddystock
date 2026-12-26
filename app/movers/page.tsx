import MoversClient from "@/components/movers/MoversClient";

// 카톡 [전체 보기] 대상: /movers?d=YYYYMMDD&n=2&m=KOSPI,KOSDAQ  (v=flow 수급 / v=pattern 반등 패턴 / v=turn 지표 전환)
export default async function MoversPage({ searchParams }: PageProps<"/movers">) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const n = Math.round(Number(one(sp.n)));
  const v = one(sp.v);
  const m = (one(sp.m) ?? "KOSPI,KOSDAQ").split(",");
  return (
    <MoversClient
      basDd={one(sp.d)}
      streakDays={Number.isFinite(n) && n >= 2 && n <= 5 ? n : 2}
      markets={{ KOSPI: m.includes("KOSPI"), KOSDAQ: m.includes("KOSDAQ") }}
      view={v === "flow" || v === "pattern" || v === "turn" ? v : "price"}
    />
  );
}

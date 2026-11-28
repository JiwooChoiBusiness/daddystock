import MoversClient from "@/components/movers/MoversClient";

// 카톡 [전체 보기] 대상: /movers?d=YYYYMMDD&t=2&m=KOSPI,KOSDAQ
export default async function MoversPage({ searchParams }: PageProps<"/movers">) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const t = Number(one(sp.t));
  const m = (one(sp.m) ?? "KOSPI,KOSDAQ").split(",");
  return (
    <MoversClient
      basDd={one(sp.d)}
      thresholdPct={Number.isFinite(t) && t > 0 ? t : 2}
      markets={{ KOSPI: m.includes("KOSPI"), KOSDAQ: m.includes("KOSDAQ") }}
    />
  );
}

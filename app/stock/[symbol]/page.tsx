import StockPageClient from "@/components/stock/StockPageClient";

export default async function StockPage({ params }: PageProps<"/stock/[symbol]">) {
  const { symbol } = await params;
  return <StockPageClient symbol={decodeURIComponent(symbol)} />;
}

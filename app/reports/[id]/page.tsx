import ReportEditor from "@/components/report/ReportEditor";

export default async function ReportPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ auto?: string }> }) {
  const { id } = await params;
  const { auto } = await searchParams;
  return <ReportEditor id={id} auto={auto === "1"} />;
}

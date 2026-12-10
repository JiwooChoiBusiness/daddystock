import LabStrategy from "@/components/lab/LabStrategy";

export default async function LabStrategyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LabStrategy key={id} id={id} />;
}

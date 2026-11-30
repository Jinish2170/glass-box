import { redirect } from "next/navigation";

// The old report view is retired: its address now opens the scan in the main view, where the findings are.
export default async function ReportPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  redirect(`/?scan=${encodeURIComponent(jobId)}`);
}

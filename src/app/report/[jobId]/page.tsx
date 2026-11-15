import type { Metadata } from "next";
import ScanView from "@/components/glass-box/ScanView";

export const metadata: Metadata = {
  title: "Scan report · Glass Box",
};

export default async function ReportPage({ params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  return <ScanView jobId={jobId} />;
}

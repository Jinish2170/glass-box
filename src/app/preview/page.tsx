import { Suspense } from "react";
import { PreviewApp } from "@/components/preview/PreviewApp";

export default function PreviewPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#0c0f0e]" />}>
      <PreviewApp />
    </Suspense>
  );
}

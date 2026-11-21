import { Suspense } from "react";
import { Lab } from "@/components/hologram/Lab";

export default function LabPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-[#02060b]" />}>
      <Lab />
    </Suspense>
  );
}

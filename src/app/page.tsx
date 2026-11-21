import type { Metadata } from "next";
import { Instrument_Serif } from "next/font/google";
import { Suspense } from "react";
import { PreviewApp } from "@/components/preview/PreviewApp";

const instrumentSerif = Instrument_Serif({
  weight: "400",
  style: ["normal", "italic"],
  subsets: ["latin"],
  variable: "--font-instrument",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Glass Box",
};

export default function HomePage() {
  return (
    <div className={instrumentSerif.variable}>
      <Suspense fallback={<div className="min-h-screen bg-[#0c0f0e]" />}>
        <PreviewApp />
      </Suspense>
    </div>
  );
}

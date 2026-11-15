"use client";

import { useState } from "react";
import { Eye, Loader2, Search } from "lucide-react";
import { MODE_INFO, SCAN_MODES, type ScanMode } from "@/lib/api";
import { useStartScan } from "@/lib/use-scan";
import { cn } from "@/lib/utils";

export default function ScanForm() {
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState<ScanMode>("quick");
  const { start, pending, error } = useStartScan();

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (url.trim()) void start(url.trim(), mode);
      }}
      className="w-full max-w-2xl mx-auto space-y-4"
    >
      <div className="flex flex-col sm:flex-row gap-3">
        <label className="relative flex-1">
          <span className="sr-only">Website address</span>
          <Search size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
          <input
            type="text"
            inputMode="url"
            autoComplete="url"
            required
            placeholder="yourbusiness.com"
            className="w-full pl-10 pr-4 py-4 rounded-lg bg-slate-900 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={pending}
          className="bg-blue-600 hover:bg-blue-500 text-white px-8 py-4 rounded-lg font-bold tracking-wide transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
        >
          {pending ? <Loader2 className="animate-spin" size={20} /> : <Eye size={20} />}
          {pending ? "Starting…" : "Scan site"}
        </button>
      </div>

      <fieldset>
        <legend className="text-xs uppercase tracking-wider text-slate-500 mb-2">Scan depth</legend>
        <div className="grid grid-cols-3 gap-2">
          {SCAN_MODES.map((m) => (
            <label
              key={m}
              className={cn(
                "cursor-pointer rounded-lg border px-3 py-2 text-left transition-colors has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-blue-400",
                mode === m ? "border-blue-500 bg-blue-500/10" : "border-slate-800 bg-slate-900/50 hover:border-slate-600",
              )}
            >
              <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="sr-only" />
              <span className="block text-sm font-semibold text-white">{MODE_INFO[m].label}</span>
              <span className="block text-xs text-slate-400">{MODE_INFO[m].pages}</span>
              <span className="block text-xs text-slate-500">{MODE_INFO[m].limit}</span>
            </label>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500">
          Multi-page exploration is still being built: for now every depth checks the homepage.
        </p>
      </fieldset>

      {error && (
        <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {error}
        </p>
      )}
    </form>
  );
}

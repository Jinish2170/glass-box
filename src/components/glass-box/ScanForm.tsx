"use client";

import { useState } from "react";
import { ArrowRight, Loader2 } from "lucide-react";
import { MODE_INFO, SCAN_MODES, type ScanMode } from "@/lib/api";
import { useStartScan } from "@/lib/use-scan";
import { cn } from "@/lib/utils";
import { button } from "./chrome";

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
      className="w-full rounded-2xl border border-border bg-surface p-2 shadow-card"
    >
      <div className="flex flex-col gap-2 sm:flex-row">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Website address</span>
          <input
            type="text"
            inputMode="url"
            autoComplete="url"
            autoCapitalize="none"
            spellCheck={false}
            required
            placeholder="yourbusiness.com"
            className="h-12 w-full rounded-xl bg-transparent px-4 text-base text-foreground outline-none placeholder:text-faint focus-visible:bg-subtle focus-visible:outline-none sm:h-14 sm:text-lg"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </label>
        <button type="submit" disabled={pending} className={cn(button.base, button.primary, "h-12 rounded-xl px-6 text-[15px] sm:h-14")}>
          {pending ? <Loader2 className="animate-spin" size={18} aria-hidden="true" /> : null}
          {pending ? "Starting" : "Scan site"}
          {pending ? null : <ArrowRight size={16} aria-hidden="true" />}
        </button>
      </div>

      <fieldset className="mt-2 border-t border-border px-2 pb-1 pt-3">
        <legend className="sr-only">Scan depth</legend>
        <div className="grid grid-cols-3 gap-1.5">
          {SCAN_MODES.map((m) => (
            <label
              key={m}
              className={cn(
                "cursor-pointer rounded-lg border px-3 py-2.5 transition-colors has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-accent",
                mode === m ? "border-accent bg-accent-soft" : "border-transparent hover:bg-subtle",
              )}
            >
              <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="sr-only" />
              <span className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                <span
                  aria-hidden="true"
                  className={cn("size-2 rounded-full border", mode === m ? "border-accent bg-accent" : "border-border-strong")}
                />
                {MODE_INFO[m].label}
              </span>
              <span className="mt-0.5 block text-xs text-muted">{MODE_INFO[m].pages}</span>
              <span className="hidden text-xs text-faint sm:block">{MODE_INFO[m].limit}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {error && (
        <p role="alert" className="m-2 rounded-lg bg-bad-soft px-3 py-2.5 text-sm text-bad">
          {error}
        </p>
      )}
    </form>
  );
}

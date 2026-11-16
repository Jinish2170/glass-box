import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const button = {
  base: "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50",
  primary: "bg-foreground text-background hover:bg-foreground/85",
  secondary: "border border-border-strong bg-surface text-foreground hover:bg-subtle",
  ghost: "text-muted hover:bg-subtle hover:text-foreground",
};

export function buttonClass(variant: "primary" | "secondary" | "ghost", size: "sm" | "md" = "md") {
  return cn(button.base, button[variant], size === "sm" ? "h-8 px-3 text-[13px]" : "h-10 px-4 text-sm");
}

export function Wordmark() {
  return (
    <Link href="/" className="inline-flex items-center gap-2 rounded-md text-[15px] font-semibold tracking-tight text-foreground">
      <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <rect x="1" y="1" width="16" height="16" rx="4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <rect x="5.5" y="5.5" width="7" height="7" rx="1.5" className="fill-accent" />
      </svg>
      Glass Box
    </Link>
  );
}

export function SiteHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background/80 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-4 px-4 sm:px-6">
        <Wordmark />
        <div className="ml-auto flex items-center gap-1">{children}</div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-8 text-[13px] text-muted sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <Wordmark />
        <p>Reports are kept only while the server runs, so save what you need.</p>
      </div>
    </footer>
  );
}

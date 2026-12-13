"use client";

import type { StatusDisplay } from "@/components/statusStyles";

export function StatusTag({ display }: { display: StatusDisplay }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium tracking-wider uppercase ${display.badgeClass}`}
    >
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full transition-colors duration-150 ${display.dotClass}`}
      />
      <span>{display.label}</span>
    </span>
  );
}

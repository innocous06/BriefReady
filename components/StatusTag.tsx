"use client";

import type { StatusDisplay } from "@/components/statusStyles";

export function StatusTag({ display }: { display: StatusDisplay }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-xs border px-1.5 py-0.5 font-mono text-[10px] font-medium tracking-wide ${display.badgeClass}`}
    >
      <span
        aria-hidden="true"
        className={`size-1.5 shrink-0 rounded-full ${display.dotClass}`}
      />
      <span>{display.label}</span>
    </span>
  );
}

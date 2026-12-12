"use client";

import * as React from "react";
import { MotionConfig } from "framer-motion";
import { Toaster } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useBriefReadyTheme } from "@/lib/theme";

export function Providers({ children }: { children: React.ReactNode }) {
  const { isDark } = useBriefReadyTheme();

  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delay={180}>
        {children}
        <Toaster
          theme={isDark ? "dark" : "light"}
          position="bottom-right"
          duration={2200}
          toastOptions={{
            style: {
              borderRadius: "0.875rem",
              border: "1px solid var(--border)",
              background: "var(--card)",
              color: "var(--foreground)",
              fontFamily: "var(--font-sans), system-ui, sans-serif",
            },
          }}
        />
      </TooltipProvider>
    </MotionConfig>
  );
}

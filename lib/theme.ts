"use client";

import * as React from "react";

export const THEME_STORAGE_KEY = "briefready_theme";
export const THEME_EVENT = "briefready-theme-change";

function subscribeTheme(callback: () => void): () => void {
  window.addEventListener("storage", callback);
  window.addEventListener(THEME_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(THEME_EVENT, callback);
  };
}

function getThemeSnapshot(): boolean {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === "dark";
  } catch {
    return false;
  }
}

function getServerThemeSnapshot(): boolean {
  return false;
}

export function useBriefReadyTheme(): {
  isDark: boolean;
  toggleTheme: () => void;
} {
  const isDark = React.useSyncExternalStore(
    subscribeTheme,
    getThemeSnapshot,
    getServerThemeSnapshot
  );

  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark);
  }, [isDark]);

  const toggleTheme = React.useCallback(() => {
    const next = !isDark;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next ? "dark" : "light");
      window.dispatchEvent(new Event(THEME_EVENT));
    } catch {
      // Ignore storage errors
    }
  }, [isDark]);

  return { isDark, toggleTheme };
}

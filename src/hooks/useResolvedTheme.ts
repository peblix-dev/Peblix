import { useEffect, useState } from "react";
import type { CompanionPrefs, UiThemeMode } from "../types/companion";

export function useResolvedTheme(prefs?: Partial<CompanionPrefs>): {
  isDark: boolean;
  resolvedTheme: "light" | "dark";
  osTheme: "light" | "dark";
  mode: UiThemeMode;
} {
  const [mqDark, setMqDark] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.matchMedia) return true;
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setMqDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const mode: UiThemeMode = prefs?.uiTheme || "auto";
  const osTheme: "light" | "dark" = prefs?.osTheme || (mqDark ? "dark" : "light");
  const resolvedTheme: "light" | "dark" =
    mode === "auto"
      ? prefs?.resolvedTheme || osTheme
      : mode === "light"
        ? "light"
        : "dark";

  return {
    isDark: resolvedTheme === "dark",
    resolvedTheme,
    osTheme,
    mode,
  };
}

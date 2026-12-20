import { useEffect, useState } from "react";
import {
  getResolvedTheme,
  toggleColorScheme,
  type ResolvedTheme,
} from "../lib/theme";
import { MoonIcon, SunIcon } from "./Icons";

interface ThemeToggleProps {
  className?: string;
  compact?: boolean;
  onAfterToggle?: () => void;
}

export function ThemeToggle({
  className = "",
  compact = false,
  onAfterToggle,
}: ThemeToggleProps) {
  const [theme, setTheme] = useState<ResolvedTheme>(() => getResolvedTheme());

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === "color-scheme" || event.key === null) {
        setTheme(getResolvedTheme());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const handleToggle = () => {
    const next = toggleColorScheme();
    setTheme(next);
    onAfterToggle?.();
  };

  const label = theme === "dark" ? "Açık Tema" : "Koyu Tema";

  return (
    <button
      type="button"
      onClick={handleToggle}
      data-testid="theme-toggle"
      aria-label={`Görünüm temasını değiştir (${label})`}
      className={`inline-flex items-center justify-center gap-1.5 rounded border font-medium cursor-pointer whitespace-nowrap ${
        compact ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"
      } ${className}`}
      style={{
        backgroundColor: "var(--farabi-surface)",
        borderColor: "var(--farabi-border)",
        color: "var(--farabi-text)",
      }}
    >
      {theme === "dark" ? (
        <SunIcon width={16} height={16} />
      ) : (
        <MoonIcon width={16} height={16} />
      )}
      <span>{label}</span>
    </button>
  );
}

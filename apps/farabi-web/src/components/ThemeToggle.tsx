import { useEffect, useState } from "react";
import {
  getResolvedTheme,
  toggleColorScheme,
  type ResolvedTheme,
} from "../lib/theme";

export function ThemeToggle() {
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
  };

  const label = theme === "dark" ? "Açık Tema" : "Koyu Tema";

  return (
    <button
      type="button"
      onClick={handleToggle}
      data-testid="theme-toggle"
      aria-label={`Görünüm temasını değiştir (${label})`}
      className="rounded border px-3 py-1.5 text-sm font-medium cursor-pointer"
      style={{
        backgroundColor: "var(--surface-card)",
        borderColor: "var(--border-default)",
        color: "var(--text-primary)",
      }}
    >
      {label}
    </button>
  );
}

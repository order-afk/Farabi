export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "color-scheme";

function getStoredOverride(): ResolvedTheme | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === "light" || raw === "dark") {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

function applyThemeToDocument(theme: ResolvedTheme): void {
  if (typeof document === "undefined") {
    return;
  }
  let meta = document.querySelector<HTMLMetaElement>(
    'meta[name="color-scheme"]',
  );
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "color-scheme";
    document.head.appendChild(meta);
  }
  meta.content = theme;
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle("dark", theme === "dark");
}

/**
 * Returns the active theme. Defaults to Warm Ivory Light when no preference
 * is stored in localStorage.
 */
export function getResolvedTheme(): ResolvedTheme {
  if (typeof window === "undefined") {
    return "light";
  }
  return getStoredOverride() ?? "light";
}

/**
 * Switches between Light (Warm Ivory) and Dark (Reading Room Anthracite)
 * themes, persists the choice, and synchronizes meta, data-theme, and .dark.
 */
export function toggleColorScheme(): ResolvedTheme {
  const current = getResolvedTheme();
  const next: ResolvedTheme = current === "dark" ? "light" : "dark";

  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Ignore storage quota/privacy mode errors and still update active DOM.
  }

  applyThemeToDocument(next);
  return next;
}

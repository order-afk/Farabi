export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "color-scheme";

function getSystemScheme(): ResolvedTheme {
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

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

function syncMetaElement(content: "light dark" | ResolvedTheme): void {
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
  meta.content = content;
}

export function getResolvedTheme(): ResolvedTheme {
  if (typeof window === "undefined") {
    return "light";
  }
  return getStoredOverride() ?? getSystemScheme();
}

/**
 * Switches between Light and Dark themes while reverting to system default
 * whenever the selected scheme matches the user's OS preference.
 */
export function toggleColorScheme(): ResolvedTheme {
  const current = getResolvedTheme();
  const next: ResolvedTheme = current === "dark" ? "light" : "dark";
  const system = getSystemScheme();

  try {
    if (next === system) {
      window.localStorage.removeItem(STORAGE_KEY);
      syncMetaElement("light dark");
    } else {
      window.localStorage.setItem(STORAGE_KEY, next);
      syncMetaElement(next);
    }
  } catch {
    syncMetaElement(next);
  }

  return next;
}

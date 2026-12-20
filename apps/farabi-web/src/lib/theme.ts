export type ResolvedTheme = "light" | "dark";
export type SurfaceMode = "paper" | "night" | "amoled";
export type AccentId =
  | "terracotta"
  | "blue"
  | "green"
  | "red"
  | "brown"
  | "petrol"
  | "plum"
  | "graphite";

export const SURFACE_STORAGE_KEY = "farabi-surface";
export const ACCENT_STORAGE_KEY = "farabi-accent";
const LEGACY_STORAGE_KEY = "color-scheme";

export interface SurfaceOption {
  readonly id: SurfaceMode;
  readonly label: string;
  readonly swatchBg: string;
  readonly swatchBorder: string;
}

export interface AccentOption {
  readonly id: AccentId;
  readonly label: string;
  readonly swatchLight: string;
  readonly swatchDark: string;
}

export const SURFACE_OPTIONS: ReadonlyArray<SurfaceOption> = [
  { id: "paper", label: "Kağıt", swatchBg: "#f7f3eb", swatchBorder: "#c7bdae" },
  { id: "night", label: "Gece", swatchBg: "#15171c", swatchBorder: "#3b4252" },
  { id: "amoled", label: "AMOLED", swatchBg: "#000000", swatchBorder: "#3b4252" },
];

export const ACCENT_OPTIONS: ReadonlyArray<AccentOption> = [
  { id: "terracotta", label: "Kiremit", swatchLight: "#a34323", swatchDark: "#b84f2b" },
  { id: "blue", label: "Mavi", swatchLight: "#1d4e89", swatchDark: "#2a64a8" },
  { id: "green", label: "Yeşil", swatchLight: "#256144", swatchDark: "#2c7350" },
  { id: "red", label: "Kırmızı", swatchLight: "#9b2226", swatchDark: "#b33034" },
  { id: "brown", label: "Kahverengi", swatchLight: "#6e472b", swatchDark: "#855635" },
  { id: "petrol", label: "Petrol", swatchLight: "#135a63", swatchDark: "#19727d" },
  { id: "plum", label: "Mürdüm", swatchLight: "#68356b", swatchDark: "#804584" },
  { id: "graphite", label: "Grafit", swatchLight: "#374151", swatchDark: "#4b5563" },
];

const VALID_SURFACES = new Set<string>(SURFACE_OPTIONS.map((o) => o.id));
const VALID_ACCENTS = new Set<string>(ACCENT_OPTIONS.map((o) => o.id));

function isSurfaceMode(value: string | null): value is SurfaceMode {
  return value !== null && VALID_SURFACES.has(value);
}

function isAccentId(value: string | null): value is AccentId {
  return value !== null && VALID_ACCENTS.has(value);
}

export function surfaceToResolvedTheme(surface: SurfaceMode): ResolvedTheme {
  return surface === "paper" ? "light" : "dark";
}

export function getSurfaceMode(): SurfaceMode {
  if (typeof window === "undefined") {
    return "paper";
  }
  try {
    const rawSurface = window.localStorage.getItem(SURFACE_STORAGE_KEY);
    if (isSurfaceMode(rawSurface)) {
      return rawSurface;
    }
    const legacy = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacy === "dark") {
      return "night";
    }
    return "paper";
  } catch {
    return "paper";
  }
}

export function getAccentId(): AccentId {
  if (typeof window === "undefined") {
    return "terracotta";
  }
  try {
    const rawAccent = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    if (isAccentId(rawAccent)) {
      return rawAccent;
    }
    return "terracotta";
  } catch {
    return "terracotta";
  }
}

export function getResolvedTheme(): ResolvedTheme {
  return surfaceToResolvedTheme(getSurfaceMode());
}

function applyAppearanceToDocument(surface: SurfaceMode, accent: AccentId): void {
  if (typeof document === "undefined") {
    return;
  }
  const resolved = surfaceToResolvedTheme(surface);
  let meta = document.querySelector<HTMLMetaElement>(
    'meta[name="color-scheme"]',
  );
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "color-scheme";
    document.head.appendChild(meta);
  }
  meta.content = resolved;
  document.documentElement.dataset.surface = surface;
  document.documentElement.dataset.accent = accent;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle("dark", resolved === "dark");
}

export function setSurfaceMode(surface: SurfaceMode): SurfaceMode {
  const accent = getAccentId();
  const resolved = surfaceToResolvedTheme(surface);
  try {
    window.localStorage.setItem(SURFACE_STORAGE_KEY, surface);
    window.localStorage.setItem(LEGACY_STORAGE_KEY, resolved);
  } catch {
    // Ignore storage quota/privacy mode errors and still update active DOM.
  }
  applyAppearanceToDocument(surface, accent);
  return surface;
}

export function setAccentId(accent: AccentId): AccentId {
  const surface = getSurfaceMode();
  try {
    window.localStorage.setItem(ACCENT_STORAGE_KEY, accent);
  } catch {
    // Ignore storage quota/privacy mode errors and still update active DOM.
  }
  applyAppearanceToDocument(surface, accent);
  return accent;
}

/**
 * Legacy helper: toggles between Kağıt (light) and Gece (dark).
 */
export function toggleColorScheme(): ResolvedTheme {
  const current = getSurfaceMode();
  const next: SurfaceMode = current === "paper" ? "night" : "paper";
  setSurfaceMode(next);
  return surfaceToResolvedTheme(next);
}

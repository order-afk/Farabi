import { useEffect, useRef, useState } from "react";
import {
  ACCENT_OPTIONS,
  ACCENT_STORAGE_KEY,
  SURFACE_OPTIONS,
  SURFACE_STORAGE_KEY,
  getAccentId,
  getSurfaceMode,
  setAccentId,
  setSurfaceMode,
  surfaceToResolvedTheme,
  type AccentId,
  type SurfaceMode,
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
  const [surface, setSurface] = useState<SurfaceMode>(() => getSurfaceMode());
  const [accent, setAccent] = useState<AccentId>(() => getAccentId());
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === SURFACE_STORAGE_KEY ||
        event.key === "color-scheme" ||
        event.key === null
      ) {
        setSurface(getSurfaceMode());
      }
      if (event.key === ACCENT_STORAGE_KEY || event.key === null) {
        setAccent(getAccentId());
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  const handleSurfaceSelect = (next: SurfaceMode) => {
    setSurfaceMode(next);
    setSurface(next);
    onAfterToggle?.();
  };

  const handleAccentSelect = (next: AccentId) => {
    setAccentId(next);
    setAccent(next);
    onAfterToggle?.();
  };

  const resolved = surfaceToResolvedTheme(surface);
  const activeSurfaceLabel =
    SURFACE_OPTIONS.find((item) => item.id === surface)?.label ?? "Kağıt";

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        data-testid="theme-toggle"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={`Görünüm ayarları (${activeSurfaceLabel})`}
        className={`inline-flex items-center justify-center gap-1.5 rounded border font-medium cursor-pointer whitespace-nowrap ${
          compact ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm"
        }`}
        style={{
          backgroundColor: "var(--farabi-surface)",
          borderColor: open ? "var(--farabi-primary)" : "var(--farabi-border)",
          color: "var(--farabi-text)",
        }}
      >
        <span
          aria-hidden="true"
          className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
          style={{ backgroundColor: "var(--farabi-primary)" }}
        />
        {resolved === "dark" ? (
          <MoonIcon width={14} height={14} />
        ) : (
          <SunIcon width={14} height={14} />
        )}
        <span>{activeSurfaceLabel}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Görünüm ve Tema Ayarları"
          data-testid="appearance-popover"
          className="absolute right-0 mt-1.5 z-50 w-64 max-w-[calc(100vw-2rem)] rounded-lg border p-3.5 space-y-3"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border-strong)",
            color: "var(--farabi-text)",
            boxShadow: "0 4px 12px rgba(0, 0, 0, 0.14)",
          }}
        >
          <div className="space-y-1.5">
            <p
              className="text-[11px] font-bold uppercase tracking-wider"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Yüzey Teması
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {SURFACE_OPTIONS.map((option) => {
                const selected = option.id === surface;
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-testid={`surface-${option.id}`}
                    aria-pressed={selected}
                    onClick={() => handleSurfaceSelect(option.id)}
                    className="flex flex-col items-center gap-1 rounded border px-1.5 py-2 text-[11px] font-semibold cursor-pointer"
                    style={{
                      backgroundColor: selected
                        ? "var(--farabi-primary-soft)"
                        : "var(--farabi-surface-subtle)",
                      borderColor: selected
                        ? "var(--farabi-primary)"
                        : "var(--farabi-border)",
                      color: selected
                        ? "var(--farabi-primary-text)"
                        : "var(--farabi-text)",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="inline-block h-4 w-7 rounded-sm border"
                      style={{
                        backgroundColor: option.swatchBg,
                        borderColor: option.swatchBorder,
                      }}
                    />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className="space-y-1.5 pt-2.5 border-t"
            style={{ borderColor: "var(--farabi-border)" }}
          >
            <p
              className="text-[11px] font-bold uppercase tracking-wider"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Vurgu Rengi
            </p>
            <div className="grid grid-cols-4 gap-2">
              {ACCENT_OPTIONS.map((option) => {
                const selected = option.id === accent;
                const swatch =
                  resolved === "dark" ? option.swatchDark : option.swatchLight;
                return (
                  <button
                    key={option.id}
                    type="button"
                    data-testid={`accent-${option.id}`}
                    aria-label={option.label}
                    aria-pressed={selected}
                    title={option.label}
                    onClick={() => handleAccentSelect(option.id)}
                    className="flex flex-col items-center gap-1 rounded py-1 cursor-pointer"
                    style={{
                      backgroundColor: selected
                        ? "var(--farabi-surface-subtle)"
                        : "transparent",
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className="inline-flex h-6 w-6 items-center justify-center rounded-full"
                      style={{
                        backgroundColor: swatch,
                        outline: selected
                          ? "2px solid var(--farabi-text)"
                          : "2px solid transparent",
                        outlineOffset: "2px",
                      }}
                    />
                    <span
                      className="text-[10px] leading-tight truncate max-w-full"
                      style={{
                        color: selected
                          ? "var(--farabi-text)"
                          : "var(--farabi-text-muted)",
                        fontWeight: selected ? 700 : 500,
                      }}
                    >
                      {option.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

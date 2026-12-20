interface SchoolLogoBadgeProps {
  schoolName: string;
  logoDataUrl?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
}

function deriveMonogram(schoolName: string): string {
  const words = schoolName
    .trim()
    .split(/\s+/)
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return "OK";
  }
  if (words.length === 1) {
    return words[0]!.slice(0, 2).toLocaleUpperCase("tr-TR");
  }
  return `${words[0]![0] ?? ""}${words[1]![0] ?? ""}`.toLocaleUpperCase("tr-TR");
}

function isSafeRasterDataUrl(value: string | null | undefined): value is string {
  if (!value) {
    return false;
  }
  return (
    value.startsWith("data:image/png;base64,") ||
    value.startsWith("data:image/jpeg;base64,") ||
    value.startsWith("data:image/webp;base64,")
  );
}

const SIZE_CLASSES: Readonly<Record<"sm" | "md" | "lg", string>> = {
  sm: "h-7 w-7 text-[10px]",
  md: "h-9 w-9 text-xs",
  lg: "h-14 w-14 text-sm",
};

/**
 * Renders a school's uploaded raster logo (PNG/JPEG/WebP) with a clean light backing
 * so transparent crests remain legible across Paper, Night, and AMOLED surfaces.
 * Falls back to a refined 2-letter Turkish monogram when no logo is configured.
 */
export function SchoolLogoBadge({
  schoolName,
  logoDataUrl,
  size = "sm",
  className = "",
}: SchoolLogoBadgeProps) {
  const sizeClass = SIZE_CLASSES[size];
  const hasLogo = isSafeRasterDataUrl(logoDataUrl);

  if (hasLogo) {
    return (
      <span
        data-testid="school-logo-badge"
        className={`inline-flex ${sizeClass} shrink-0 items-center justify-center rounded border overflow-hidden p-0.5 ${className}`}
        style={{
          backgroundColor: "#ffffff",
          borderColor: "var(--farabi-border-strong)",
        }}
        title={schoolName}
      >
        <img
          src={logoDataUrl}
          alt={`${schoolName} logosu`}
          data-testid="school-logo-img"
          className="h-full w-full object-contain"
        />
      </span>
    );
  }

  return (
    <span
      data-testid="school-logo-monogram"
      aria-label={`${schoolName} monogramı`}
      title={schoolName}
      className={`inline-flex ${sizeClass} shrink-0 items-center justify-center rounded border font-bold tracking-tight select-none ${className}`}
      style={{
        backgroundColor: "var(--farabi-primary-soft)",
        borderColor: "var(--farabi-border-strong)",
        color: "var(--farabi-primary-text)",
      }}
    >
      {deriveMonogram(schoolName)}
    </span>
  );
}

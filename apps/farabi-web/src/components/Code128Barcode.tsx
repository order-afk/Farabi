import { useMemo } from "react";
import { encodeCode128B } from "@farabi/shared";

interface Code128BarcodeProps {
  /** Printable ASCII value to encode (e.g., frb_card_ token or FRB- asset code). */
  value: string;
  /** Accessible Turkish description for screen readers. */
  ariaLabel?: string;
  /** Logical bar height inside the SVG viewBox. */
  barHeight?: number;
  /** Optional minimum rendered height in pixels (for reliable scanning). */
  minHeightPx?: number;
  /** Optional SVG test ID. */
  testId?: string;
  /** Optional quiet-zone wrapper test ID. */
  quietZoneTestId?: string;
  /** Optional class name for the outer white quiet-zone container. */
  className?: string;
}

/**
 * Pure offline ISO/IEC 15417 Code 128B SVG renderer.
 *
 * Dark-mode scanner safety: always renders inside an explicit solid pure-white
 * (#ffffff) quiet-zone container with pure-black (#000000) bars so USB HID
 * optical scanners and mobile cameras decode reliably regardless of UI theme.
 */
export function Code128Barcode({
  value,
  ariaLabel = "Code 128B barkod",
  barHeight = 68,
  minHeightPx = 56,
  testId = "digital-card-barcode-svg",
  quietZoneTestId = "digital-card-quiet-zone",
  className = "",
}: Code128BarcodeProps) {
  const encoded = useMemo(() => {
    try {
      return { data: encodeCode128B(value, 10), error: null };
    } catch (err) {
      return {
        data: null,
        error:
          err instanceof Error
            ? err.message
            : "Barkod oluşturulamadı. Geçersiz karakter.",
      };
    }
  }, [value]);

  if (encoded.error || !encoded.data) {
    return (
      <div
        role="alert"
        className="rounded border p-3 text-xs"
        style={{
          backgroundColor: "var(--alert-bg)",
          borderColor: "var(--alert-border)",
          color: "var(--alert-fg)",
        }}
      >
        {encoded.error ?? "Barkod oluşturulamadı."}
      </div>
    );
  }

  const { bars, totalModules, quietZoneModules } = encoded.data;
  const viewBoxWidth = totalModules + quietZoneModules * 2;

  return (
    <div
      data-testid={quietZoneTestId}
      className={`barcode-light-lock w-full rounded border px-3 py-4 flex items-center justify-center ${className}`}
      style={{
        backgroundColor: "#ffffff",
        borderColor: "#cbd5e1",
        color: "#000000",
        colorScheme: "only light",
        forcedColorAdjust: "none",
      }}
    >
      <svg
        role="img"
        aria-label={ariaLabel}
        data-testid={testId}
        xmlns="http://www.w3.org/2000/svg"
        viewBox={`0 0 ${viewBoxWidth} ${barHeight}`}
        preserveAspectRatio="xMidYMid meet"
        shapeRendering="crispEdges"
        className="block w-full h-auto"
        style={{
          minHeight: `${minHeightPx}px`,
          maxWidth: "100%",
          backgroundColor: "#ffffff",
          colorScheme: "only light",
          forcedColorAdjust: "none",
        }}
      >
        <rect
          x={0}
          y={0}
          width={viewBoxWidth}
          height={barHeight}
          fill="#ffffff"
        />
        {bars.map((bar) => (
          <rect
            key={bar.x}
            x={quietZoneModules + bar.x}
            y={0}
            width={bar.width}
            height={barHeight}
            fill="#000000"
          />
        ))}
      </svg>
    </div>
  );
}

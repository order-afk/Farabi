import { useCallback, useEffect, useRef, useState } from "react";
import {
  CARD_STATUS_LABELS_TR,
  type MyLibraryCardResponse,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { formatDateTr } from "../lib/date-format";
import { getMyLibraryCard } from "../lib/students-client";
import { Code128Barcode } from "./Code128Barcode";
import { CardIcon, FarabiMarkIcon } from "./Icons";
import { SchoolLogoBadge } from "./SchoolLogoBadge";

interface MyLibraryCardPageProps {
  schoolLogoDataUrl?: string | null;
}

/**
 * Student self-service digital library card view styled like a physical library card.
 *
 * Security & legacy-PC guardrails:
 * - Card token is kept strictly in React state (never localStorage/sessionStorage).
 * - Displays only maskedToken (last 4 chars) as text; raw token is only fed into SVG barcode.
 * - Zero backdrop-filter, zero CSS animations, instant solid high-contrast scan overlay.
 * - Preserves v1.0.1 .barcode-light-lock (#FFFFFF) quiet-zone isolation in Light & Dark modes.
 */
export default function MyLibraryCardPage({
  schoolLogoDataUrl = null,
}: MyLibraryCardPageProps) {
  const [cardState, setCardState] = useState<MyLibraryCardResponse | null>(
    null,
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [scanFocusOpen, setScanFocusOpen] = useState(false);

  // Synchronous ref lock prevents duplicate concurrent refresh requests
  const fetchInFlightRef = useRef(false);

  const loadCard = useCallback(async (isManualRefresh = false) => {
    if (fetchInFlightRef.current) {
      return;
    }
    fetchInFlightRef.current = true;
    if (isManualRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setErrorMessage(null);

    try {
      const response = await getMyLibraryCard();
      setCardState(response);
      if (response.status !== "active") {
        setScanFocusOpen(false);
      }
    } catch (err) {
      setErrorMessage(
        formatApiError(err, "Dijital kütüphane kartınız yüklenemedi."),
      );
    } finally {
      fetchInFlightRef.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadCard(false);
  }, [loadCard]);

  // Close full-viewport scan overlay with Escape key
  useEffect(() => {
    if (!scanFocusOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setScanFocusOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [scanFocusOpen]);

  return (
    <section
      aria-label="Dijital Kütüphane Kartım"
      className="space-y-4 w-full min-w-0 max-w-md mx-auto"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold leading-tight">Dijital Kartım</h1>
          <p
            className="text-xs mt-0.5"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Barkodu kütüphane görevlisine okutarak işlem yapabilirsiniz.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadCard(true)}
          disabled={loading || refreshing}
          data-testid="card-refresh-button"
          className="rounded border px-3 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60 min-h-[44px] shrink-0"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border-strong)",
            color: "var(--farabi-text)",
          }}
        >
          {refreshing ? "Yenileniyor..." : "Kartı Yenile"}
        </button>
      </div>

      {errorMessage && (
        <div
          role="alert"
          data-testid="digital-card-error-alert"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            borderColor: "var(--farabi-danger)",
            color: "var(--farabi-danger-text)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {loading && !cardState && (
        <p className="text-sm py-6 text-center" style={{ color: "var(--farabi-text-muted)" }}>
          Dijital kartınız yükleniyor...
        </p>
      )}

      {!loading && cardState && cardState.status === "active" && (
        <div className="space-y-3.5">
          {/* Physical-Ratio Digital Library Card */}
          <article
            data-testid="digital-card-active"
            className="rounded-xl border overflow-hidden w-full"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border-strong)",
            }}
          >
            {/* Academic Navy Editorial Header Band (fixed dark navy in both themes) */}
            <header
              className="px-4 py-3.5 sm:px-5 flex items-center justify-between gap-3"
              style={{
                backgroundColor: "#172b3a",
                color: "#ffffff",
                borderBottom: "2px solid #c18b4c",
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {schoolLogoDataUrl ? (
                  <SchoolLogoBadge
                    schoolName={cardState.student.schoolName}
                    logoDataUrl={schoolLogoDataUrl}
                    size="md"
                  />
                ) : (
                  <span
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md shrink-0"
                    style={{
                      backgroundColor: "rgba(255, 255, 255, 0.1)",
                      border: "1px solid rgba(255, 255, 255, 0.2)",
                      color: "#ffffff",
                    }}
                  >
                    <FarabiMarkIcon width={20} height={20} />
                  </span>
                )}
                <div className="min-w-0 leading-tight">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-white">
                    FARABİ KÜTÜPHANE KARTI
                  </p>
                  <p
                    className="text-xs truncate mt-0.5"
                    style={{ color: "#d6dde4" }}
                    title={cardState.student.schoolName}
                  >
                    {cardState.student.schoolName}
                  </p>
                </div>
              </div>
              <span
                data-testid="digital-card-status-badge"
                className="shrink-0 rounded px-2 py-0.5 text-[11px] font-bold"
                style={{
                  backgroundColor: "#e6f2f0",
                  color: "#23524c",
                }}
              >
                {CARD_STATUS_LABELS_TR.active}
              </span>
            </header>

            {/* Card Body: Student Identity + Barcode Plate */}
            <div className="p-4 sm:p-5 space-y-4">
              <div
                className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b"
                style={{ borderColor: "var(--farabi-border)" }}
              >
                <div className="min-w-0">
                  <p
                    className="text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Öğrenci Adı Soyadı
                  </p>
                  <h2
                    data-testid="digital-card-student-name"
                    className="text-lg font-bold mt-0.5 leading-snug break-words"
                    style={{ color: "var(--farabi-text)" }}
                  >
                    {cardState.student.fullName}
                  </h2>
                </div>
                <span
                  className="shrink-0 rounded border px-2.5 py-1 text-xs font-bold tabular-nums"
                  style={{
                    backgroundColor: "var(--farabi-primary-soft)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-primary-text)",
                  }}
                >
                  {cardState.student.grade}/{cardState.student.section}
                </span>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <dt
                    className="text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Okul No
                  </dt>
                  <dd
                    data-testid="digital-card-school-number"
                    className="font-bold font-mono tabular-nums mt-0.5"
                    style={{ color: "var(--farabi-text)" }}
                  >
                    {cardState.student.schoolNumber}
                  </dd>
                </div>
                <div className="text-right">
                  <dt
                    className="text-[11px] font-semibold uppercase tracking-wide"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Veriliş Tarihi
                  </dt>
                  <dd
                    className="font-semibold tabular-nums mt-0.5"
                    style={{ color: "var(--farabi-text)" }}
                  >
                    {formatDateTr(cardState.issuedAt)}
                  </dd>
                </div>
              </dl>

              {/* Strictly preserved .barcode-light-lock white quiet-zone plate */}
              <div className="space-y-1.5">
                <Code128Barcode
                  value={cardState.cardToken}
                  ariaLabel={`${cardState.student.fullName} dijital kütüphane kartı barkodu`}
                  barHeight={76}
                  minHeightPx={68}
                  testId="digital-card-barcode-svg"
                  quietZoneTestId="digital-card-quiet-zone"
                  className="px-4 py-4 rounded-lg"
                />

                <div
                  className="flex items-center justify-between gap-2 text-xs px-0.5"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  <span>
                    Kart Kodu:{" "}
                    <strong
                      data-testid="digital-card-masked-token"
                      className="font-mono tabular-nums"
                      style={{ color: "var(--farabi-text)" }}
                    >
                      {cardState.maskedToken}
                    </strong>
                  </span>
                  <span className="text-[11px] font-medium">Code 128</span>
                </div>
              </div>
            </div>
          </article>

          {/* Prominent full-width Scan Mode CTA directly below card */}
          <button
            type="button"
            onClick={() => setScanFocusOpen(true)}
            data-testid="card-scan-focus-toggle"
            aria-expanded={scanFocusOpen}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-bold cursor-pointer min-h-[48px]"
            style={{
              backgroundColor: "var(--farabi-primary)",
              color: "var(--farabi-on-primary)",
            }}
          >
            <CardIcon width={18} height={18} />
            <span>Okutma Modu (Büyüt)</span>
          </button>

          {scanFocusOpen && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Okutma Modu - Büyütülmüş Barkod"
              data-testid="card-scan-focus-overlay"
              className="barcode-light-lock fixed inset-0 z-50 flex flex-col items-center justify-center p-4 sm:p-8"
              style={{
                backgroundColor: "#ffffff",
                color: "#000000",
                colorScheme: "only light",
                forcedColorAdjust: "none",
              }}
            >
              <div className="w-full max-w-2xl flex flex-col items-center gap-5">
                <div className="text-center">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    {cardState.student.schoolName}
                  </p>
                  <p className="text-xl font-bold text-black mt-1">
                    {cardState.student.fullName}
                  </p>
                  <p className="text-sm font-mono tabular-nums text-slate-700 mt-0.5">
                    Okul No: {cardState.student.schoolNumber} •{" "}
                    {cardState.student.grade}/{cardState.student.section}
                  </p>
                </div>

                <Code128Barcode
                  value={cardState.cardToken}
                  ariaLabel="Büyütülmüş dijital kütüphane kartı barkodu"
                  barHeight={120}
                  minHeightPx={110}
                  testId="digital-card-barcode-overlay-svg"
                  quietZoneTestId="digital-card-overlay-quiet-zone"
                  className="py-6 px-4 border-2 border-black"
                />

                <p className="text-xs text-slate-700 font-mono tabular-nums">
                  Kart Kodu: {cardState.maskedToken}
                </p>

                <button
                  type="button"
                  onClick={() => setScanFocusOpen(false)}
                  data-testid="card-scan-focus-close"
                  className="rounded-lg border-2 border-black bg-black text-white px-8 py-3 text-sm font-bold cursor-pointer min-h-[48px]"
                >
                  Kapat
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {!loading &&
        cardState &&
        (cardState.status === "revoked" || cardState.status === "missing") && (
          <div
            role="alert"
            data-testid="digital-card-inactive-alert"
            className="rounded-xl border p-5 space-y-2 w-full"
            style={{
              backgroundColor:
                cardState.status === "revoked"
                  ? "var(--farabi-danger-soft)"
                  : "var(--farabi-gold-soft)",
              borderColor:
                cardState.status === "revoked"
                  ? "var(--farabi-danger)"
                  : "var(--farabi-gold)",
              color:
                cardState.status === "revoked"
                  ? "var(--farabi-danger-text)"
                  : "var(--farabi-gold-text)",
            }}
          >
            <p className="text-base font-bold">
              {cardState.status === "revoked"
                ? "Kütüphane Kartınız İptal Edildi"
                : "Tanımlı Kütüphane Kartı Bulunamadı"}
            </p>
            <p className="text-sm">{cardState.message}</p>
            {cardState.status === "revoked" && cardState.revokedAt && (
              <p className="text-xs font-semibold pt-1 tabular-nums">
                İptal Tarihi: {formatDateTr(cardState.revokedAt)}
              </p>
            )}
            {cardState.student && (
              <p className="text-xs pt-2 opacity-90 tabular-nums">
                {cardState.student.fullName} • Okul No:{" "}
                {cardState.student.schoolNumber}
              </p>
            )}
          </div>
        )}
    </section>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import {
  CARD_STATUS_LABELS_TR,
  type MyLibraryCardResponse,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { formatDateTr } from "../lib/date-format";
import { getMyLibraryCard } from "../lib/students-client";
import { Code128Barcode } from "./Code128Barcode";

/**
 * Student self-service digital library card view.
 *
 * Security & legacy-PC guardrails:
 * - Card token is kept strictly in React state (never localStorage/sessionStorage).
 * - Displays only maskedToken (last 4 chars) as text; raw token is only fed into SVG barcode.
 * - Zero backdrop-filter, zero CSS animations, instant solid high-contrast scan overlay.
 */
export default function MyLibraryCardPage() {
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
      className="space-y-4 w-full min-w-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg font-bold">Dijital Kartım</h1>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            Ödünç alma işlemlerinde bu barkodu kütüphane görevlisine
            okutabilirsiniz.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadCard(true)}
          disabled={loading || refreshing}
          data-testid="card-refresh-button"
          className="rounded border px-3 py-2 text-sm font-semibold cursor-pointer disabled:opacity-60 min-h-[44px]"
          style={{
            backgroundColor: "var(--surface-page)",
            borderColor: "var(--border-default)",
            color: "var(--text-primary)",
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
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {loading && !cardState && (
        <p className="text-sm py-4" style={{ color: "var(--text-secondary)" }}>
          Dijital kartınız yükleniyor...
        </p>
      )}

      {!loading && cardState && cardState.status === "active" && (
        <>
          <article
            data-testid="digital-card-active"
            className="rounded border p-4 sm:p-5 space-y-4 w-full max-w-md mx-auto"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-default)",
            }}
          >
            <div
              className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b"
              style={{ borderColor: "var(--border-default)" }}
            >
              <div className="min-w-0">
                <p
                  className="text-xs font-bold uppercase tracking-wide"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {cardState.student.schoolName}
                </p>
                <h2
                  data-testid="digital-card-student-name"
                  className="text-lg font-bold mt-0.5 break-words"
                >
                  {cardState.student.fullName}
                </h2>
              </div>
              <span
                data-testid="digital-card-status-badge"
                className="shrink-0 rounded px-2.5 py-1 text-xs font-bold"
                style={{
                  backgroundColor: "var(--success-bg)",
                  color: "var(--success-fg)",
                  border: "1px solid var(--success-border)",
                }}
              >
                {CARD_STATUS_LABELS_TR.active}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt
                  className="text-xs font-semibold"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Okul No
                </dt>
                <dd
                  data-testid="digital-card-school-number"
                  className="font-bold font-mono"
                >
                  {cardState.student.schoolNumber}
                </dd>
              </div>
              <div>
                <dt
                  className="text-xs font-semibold"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Sınıf / Şube
                </dt>
                <dd className="font-bold">
                  {cardState.student.grade}/{cardState.student.section}
                </dd>
              </div>
            </dl>

            <div className="space-y-2">
              <Code128Barcode
                value={cardState.cardToken}
                ariaLabel={`${cardState.student.fullName} dijital kütüphane kartı barkodu`}
                barHeight={72}
                minHeightPx={64}
                testId="digital-card-barcode-svg"
                quietZoneTestId="digital-card-quiet-zone"
              />

              <div
                className="flex flex-wrap items-center justify-between gap-2 text-xs"
                style={{ color: "var(--text-secondary)" }}
              >
                <span>
                  Kart Kodu:{" "}
                  <strong
                    data-testid="digital-card-masked-token"
                    className="font-mono"
                    style={{ color: "var(--text-primary)" }}
                  >
                    {cardState.maskedToken}
                  </strong>
                </span>
                <span>Veriliş: {formatDateTr(cardState.issuedAt)}</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setScanFocusOpen(true)}
              data-testid="card-scan-focus-toggle"
              aria-expanded={scanFocusOpen}
              className="w-full rounded px-4 py-3 text-sm font-bold cursor-pointer min-h-[48px]"
              style={{
                backgroundColor: "var(--brand-bg)",
                color: "var(--brand-fg)",
              }}
            >
              Okutma Modu (Büyüt)
            </button>
          </article>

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
              <div className="w-full max-w-2xl flex flex-col items-center gap-6">
                <div className="text-center">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    {cardState.student.schoolName}
                  </p>
                  <p className="text-xl font-bold text-black mt-1">
                    {cardState.student.fullName}
                  </p>
                  <p className="text-sm font-mono text-slate-700 mt-0.5">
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

                <p className="text-xs text-slate-700 font-mono">
                  Kart Kodu: {cardState.maskedToken}
                </p>

                <button
                  type="button"
                  onClick={() => setScanFocusOpen(false)}
                  data-testid="card-scan-focus-close"
                  className="rounded border-2 border-black bg-black text-white px-8 py-3 text-sm font-bold cursor-pointer min-h-[48px]"
                >
                  Kapat
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {!loading &&
        cardState &&
        (cardState.status === "revoked" || cardState.status === "missing") && (
          <div
            role="alert"
            data-testid="digital-card-inactive-alert"
            className="rounded border p-4 sm:p-5 space-y-2 max-w-md mx-auto"
            style={{
              backgroundColor:
                cardState.status === "revoked"
                  ? "var(--alert-bg)"
                  : "var(--warning-bg)",
              borderColor:
                cardState.status === "revoked"
                  ? "var(--alert-border)"
                  : "var(--warning-border)",
              color:
                cardState.status === "revoked"
                  ? "var(--alert-fg)"
                  : "var(--warning-fg)",
            }}
          >
            <p className="text-base font-bold">
              {cardState.status === "revoked"
                ? "Kütüphane Kartınız İptal Edildi"
                : "Tanımlı Kütüphane Kartı Bulunamadı"}
            </p>
            <p className="text-sm">{cardState.message}</p>
            {cardState.status === "revoked" && cardState.revokedAt && (
              <p className="text-xs font-semibold pt-1">
                İptal Tarihi: {formatDateTr(cardState.revokedAt)}
              </p>
            )}
            {cardState.student && (
              <p className="text-xs pt-2 opacity-90">
                {cardState.student.fullName} • Okul No:{" "}
                {cardState.student.schoolNumber}
              </p>
            )}
          </div>
        )}
    </section>
  );
}

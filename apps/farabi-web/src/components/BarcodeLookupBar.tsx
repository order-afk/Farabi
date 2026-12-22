import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  COPY_CONDITION_LABELS_TR,
  COPY_LOAN_STATUS_LABELS_TR,
  parseShelfQrPayload,
  type BarcodeLookupResponse,
} from "@farabi/shared";
import { useBarcodeScanner } from "../hooks/useBarcodeScanner";
import { lookupBarcode } from "../lib/inventory-client";
import CameraBarcodeScannerModal from "./CameraBarcodeScannerModal";
import { CameraIcon, CloseIcon, SearchIcon } from "./Icons";

interface BarcodeLookupBarProps {
  /** Omitted when the user may not open material details. */
  onOpenMaterial?: (schoolMaterialId: string) => void;
  /** Ends the current session, then opens the kiosk. */
  onOpenKiosk: (schoolCode: string, shelf: string) => Promise<void>;
  enabled?: boolean;
  variant?: "card" | "topbar";
  resetKey?: string;
}

export function BarcodeLookupBar({
  onOpenMaterial,
  onOpenKiosk,
  enabled = true,
  variant = "card",
  resetKey,
}: BarcodeLookupBarProps) {
  const [codeInput, setCodeInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BarcodeLookupResponse | null>(null);
  const [detectedShelf, setDetectedShelf] = useState<{
    schoolCode: string | null;
    shelfCode: string;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [openingKiosk, setOpeningKiosk] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const inFlightRef = useRef(false);
  const hasFeedback = Boolean(result || errorMessage || detectedShelf);

  const clearLookup = useCallback(() => {
    setResult(null);
    setDetectedShelf(null);
    setErrorMessage(null);
    setCodeInput("");
  }, []);

  const runLookup = useCallback(async (rawCode: string) => {
    const trimmed = rawCode.trim();
    if (!trimmed || inFlightRef.current) {
      return;
    }
    const shelfQr = parseShelfQrPayload(trimmed);
    if (shelfQr) {
      setErrorMessage(null);
      setResult(null);
      setDetectedShelf(shelfQr);
      return;
    }
    inFlightRef.current = true;
    setLoading(true);
    setErrorMessage(null);
    setResult(null);
    setDetectedShelf(null);
    try {
      const data = await lookupBarcode(trimmed);
      setResult(data);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Barkod sorgulanırken bir hata oluştu.",
      );
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, []);

  useBarcodeScanner({
    enabled: enabled && !cameraOpen,
    onScan: (scannedCode) => {
      setCodeInput(scannedCode);
      void runLookup(scannedCode);
    },
  });

  useEffect(() => {
    if (variant !== "topbar" || !hasFeedback) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setResult(null);
        setDetectedShelf(null);
        setErrorMessage(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [variant, hasFeedback]);

  useEffect(() => {
    if (variant === "topbar") {
      setResult(null);
      setDetectedShelf(null);
      setErrorMessage(null);
    }
  }, [variant, resetKey]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runLookup(codeInput);
  };

  const handleOpenAndDismiss = (schoolMaterialId: string) => {
    if (variant === "topbar") {
      setResult(null);
      setErrorMessage(null);
    }
    onOpenMaterial?.(schoolMaterialId);
  };

  const handleOpenKiosk = async (schoolCode: string, shelf: string) => {
    setOpeningKiosk(true);
    try {
      await onOpenKiosk(schoolCode, shelf);
    } finally {
      setOpeningKiosk(false);
    }
  };

  const renderResultContent = () => {
    if (detectedShelf) {
      return (
        <div
          role="status"
          data-testid="barcode-result"
          className="rounded border p-3 text-sm space-y-1.5"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-teal-text)",
          }}
        >
          <p className="font-bold">
            Fiziksel Raf QR Algılandı: {detectedShelf.shelfCode}
          </p>
          <p className="text-xs">
            Bu etiket {detectedShelf.shelfCode} rafına aittir. Raf içeriğini
            görmek için Teneffüs Raf Bulucu (Kiosk) ekranını açabilirsiniz.
          </p>
          {detectedShelf.schoolCode && (
            <>
              <p className="text-xs font-semibold">
                Kiosk açılırken oturumunuz kapatılır.
              </p>
              <button
                type="button"
                disabled={openingKiosk}
                onClick={() =>
                  void handleOpenKiosk(
                    detectedShelf.schoolCode!,
                    detectedShelf.shelfCode,
                  )
                }
                data-testid="barcode-open-kiosk"
                className="rounded px-2.5 py-1 text-xs font-bold underline cursor-pointer disabled:opacity-60"
                style={{ color: "var(--farabi-teal-text)" }}
              >
                {detectedShelf.shelfCode} Rafını Kiosk&apos;ta Aç
              </button>
            </>
          )}
        </div>
      );
    }

    if (errorMessage) {
      return (
        <div
          role="alert"
          data-testid="barcode-result"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            borderColor: "var(--farabi-danger)",
            color: "var(--farabi-danger-text)",
          }}
        >
          {errorMessage}
        </div>
      );
    }

    if (!result) {
      return null;
    }

    return (
      <div
        data-testid="barcode-result"
        className="rounded border p-3 text-sm"
        style={{
          backgroundColor: "var(--farabi-surface)",
          borderColor: "var(--farabi-border)",
          color: "var(--farabi-text)",
        }}
      >
        {result.kind === "ASSET_CODE" && (
          <div>
            <p
              className="text-xs font-bold uppercase mb-1 tabular-nums"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Demirbaş Nüsha ({result.normalizedCode})
            </p>
            {result.copy ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold">{result.copy.materialTitle}</p>
                  <p
                    className="text-xs mt-0.5 tabular-nums"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    Demirbaş: {result.copy.assetNumber} • Birim:{" "}
                    {result.copy.unitName}
                    {result.copy.shelfLocation
                      ? ` • Raf: ${result.copy.shelfLocation.code}`
                      : ""}{" "}
                    • Durum:{" "}
                    {COPY_LOAN_STATUS_LABELS_TR[result.copy.loanStatus]} •
                    Kondisyon: {COPY_CONDITION_LABELS_TR[result.copy.condition]}
                  </p>
                </div>
                {onOpenMaterial && (
                  <button
                    type="button"
                    onClick={() =>
                      handleOpenAndDismiss(result.copy!.schoolMaterialId)
                    }
                    className="rounded border px-3 py-1 text-xs font-semibold cursor-pointer"
                    style={{
                      backgroundColor: "var(--farabi-surface-subtle)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    Materyale Git
                  </button>
                )}
              </div>
            ) : (
              <p style={{ color: "var(--farabi-text-muted)" }}>
                Bu demirbaş numarasına ait aktif nüsha okulunuzda bulunamadı.
              </p>
            )}
          </div>
        )}

        {result.kind === "ISBN_13" && (
          <div>
            <p
              className="text-xs font-bold uppercase mb-1 tabular-nums"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              ISBN-13 Eşleşmeleri ({result.normalizedCode})
            </p>
            {result.materials.length === 0 ? (
              <p style={{ color: "var(--farabi-text-muted)" }}>
                Bu ISBN ile kayıtlı aktif materyal bulunamadı.
              </p>
            ) : (
              <ul className="space-y-2">
                {result.materials.map((mat) => (
                  <li
                    key={mat.schoolMaterialId}
                    className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 first:border-t-0 first:pt-0"
                    style={{ borderColor: "var(--farabi-border)" }}
                  >
                    <div>
                      <p className="font-bold">{mat.title}</p>
                      <p
                        className="text-xs tabular-nums"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        {mat.author ?? "Yazar belirtilmemiş"} • Müsait:{" "}
                        {mat.availableCopies}/{mat.totalCopies}
                      </p>
                    </div>
                    {onOpenMaterial && (
                      <button
                        type="button"
                        onClick={() => handleOpenAndDismiss(mat.schoolMaterialId)}
                        className="rounded border px-3 py-1 text-xs font-semibold cursor-pointer"
                        style={{
                          backgroundColor: "var(--farabi-surface-subtle)",
                          borderColor: "var(--farabi-border)",
                          color: "var(--farabi-text)",
                        }}
                      >
                        Detay
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {result.kind === "STUDENT_CARD" && (
          <div>
            <p
              className="text-xs font-bold uppercase mb-1"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Öğrenci Kütüphane Kartı
            </p>
            <p className="font-bold">{result.student.fullName}</p>
            <p
              className="text-xs mt-0.5 tabular-nums"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Okul No: {result.student.schoolNumber}
              {result.student.grade && result.student.section
                ? ` • Sınıf: ${result.student.grade}/${result.student.section}`
                : ""}{" "}
              • Durum:{" "}
              {result.student.isActive ? "Aktif" : "Pasif"}
            </p>
          </div>
        )}

        {result.kind === "UNKNOWN" && (
          <div
            role="alert"
            className="rounded border p-2 text-sm"
            style={{
              backgroundColor: "var(--farabi-danger-soft)",
              borderColor: "var(--farabi-danger)",
              color: "var(--farabi-danger-text)",
            }}
          >
            <strong>Uyarı:</strong> {result.message}
          </div>
        )}
      </div>
    );
  };

  if (variant === "topbar") {
    return (
      <section
        aria-label="Hızlı Barkod Sorgu"
        className="relative flex-1 min-w-0 max-w-2xl"
      >
        <form onSubmit={handleSubmit} className="flex items-center gap-1.5 min-w-0">
          <div className="relative flex-1 min-w-0">
            <span
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              <SearchIcon width={15} height={15} />
            </span>
            <input
              type="text"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
              placeholder="ISBN, demirbaş kodu (örn. FRB-000001) veya öğrenci kartı okutun..."
              aria-label="Barkod veya demirbaş kodu"
              data-testid="barcode-input"
              className="w-full min-w-0 rounded border pl-8 pr-3 py-1.5 text-sm"
              style={{
                backgroundColor: "var(--farabi-bg)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text)",
              }}
            />
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={() => setCameraOpen(true)}
            data-testid="barcode-camera-button"
            className="inline-flex items-center gap-1 rounded border px-2.5 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-60 shrink-0 whitespace-nowrap"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text)",
            }}
          >
            <CameraIcon width={15} height={15} />
            <span className="hidden sm:inline">Kamera</span>
          </button>
          <button
            type="submit"
            disabled={loading || codeInput.trim().length === 0}
            data-testid="barcode-submit"
            className="rounded px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-60 shrink-0 whitespace-nowrap"
            style={{
              backgroundColor: "var(--farabi-primary)",
              color: "var(--farabi-on-primary)",
            }}
          >
            {loading ? "..." : "Sorgula"}
          </button>
        </form>

        {hasFeedback && (
          <div
            data-testid="barcode-result-popover"
            className="absolute left-0 right-0 top-full mt-2 z-40 rounded border p-3 shadow-md"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border-strong)",
            }}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span
                className="text-xs font-bold uppercase tracking-wide"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Hızlı Barkod Sorgu Sonucu
              </span>
              <button
                type="button"
                onClick={clearLookup}
                aria-label="Barkod sonucunu kapat"
                data-testid="barcode-result-close"
                className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: "var(--farabi-surface-subtle)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              >
                <CloseIcon width={13} height={13} />
                <span>Kapat</span>
              </button>
            </div>
            {renderResultContent()}
          </div>
        )}

        <CameraBarcodeScannerModal
          open={cameraOpen}
          title="Hızlı Barkod / ISBN Okut"
          hint="ISBN, demirbaş barkodu (FRB-...) veya öğrenci kartını çerçeve içine hizalayın."
          onDetected={(value) => {
            setCameraOpen(false);
            setCodeInput(value);
            void runLookup(value);
          }}
          onClose={() => setCameraOpen(false)}
        />
      </section>
    );
  }

  return (
    <section
      aria-label="Hızlı Barkod Sorgu"
      className="rounded border p-4 mb-5"
      style={{
        backgroundColor: "var(--farabi-surface-subtle)",
        borderColor: "var(--farabi-border)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h2 className="text-sm font-bold">Hızlı Barkod Sorgu</h2>
        <span
          className="text-xs"
          style={{ color: "var(--farabi-text-muted)" }}
        >
          USB barkod okuyucu hazır (ISBN, Demirbaş veya Öğrenci Kartı)
        </span>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-wrap gap-2">
        <input
          type="text"
          value={codeInput}
          onChange={(e) => setCodeInput(e.target.value)}
          placeholder="ISBN, demirbaş kodu (örn. FRB-000001) veya öğrenci kartı okutun..."
          aria-label="Barkod veya demirbaş kodu"
          data-testid="barcode-input"
          className="flex-1 min-w-56 rounded border px-3 py-1.5 text-sm"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-text)",
          }}
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => setCameraOpen(true)}
          data-testid="barcode-camera-button"
          className="inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
            color: "var(--farabi-text)",
          }}
        >
          <CameraIcon width={16} height={16} />
          <span>Kamera</span>
        </button>
        <button
          type="submit"
          disabled={loading || codeInput.trim().length === 0}
          data-testid="barcode-submit"
          className="rounded px-4 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
          style={{
            backgroundColor: "var(--farabi-primary)",
            color: "var(--farabi-on-primary)",
          }}
        >
          {loading ? "Sorgulanıyor..." : "Sorgula"}
        </button>
        {hasFeedback && (
          <button
            type="button"
            onClick={clearLookup}
            className="rounded border px-3 py-1.5 text-sm font-medium cursor-pointer"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text)",
            }}
          >
            Temizle
          </button>
        )}
      </form>

      {hasFeedback && (
        <div className="mt-3">{renderResultContent()}</div>
      )}

      <CameraBarcodeScannerModal
        open={cameraOpen}
        title="Hızlı Barkod / ISBN Okut"
        hint="ISBN, demirbaş barkodu (FRB-...) veya öğrenci kartını çerçeve içine hizalayın."
        onDetected={(value) => {
          setCameraOpen(false);
          setCodeInput(value);
          void runLookup(value);
        }}
        onClose={() => setCameraOpen(false)}
      />
    </section>
  );
}

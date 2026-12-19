import { useCallback, useRef, useState, type FormEvent } from "react";
import {
  COPY_CONDITION_LABELS_TR,
  COPY_LOAN_STATUS_LABELS_TR,
  type BarcodeLookupResponse,
} from "@farabi/shared";
import { useBarcodeScanner } from "../hooks/useBarcodeScanner";
import { lookupBarcode } from "../lib/inventory-client";
import CameraBarcodeScannerModal from "./CameraBarcodeScannerModal";

interface BarcodeLookupBarProps {
  onOpenMaterial: (schoolMaterialId: string) => void;
  enabled?: boolean;
}

export function BarcodeLookupBar({
  onOpenMaterial,
  enabled = true,
}: BarcodeLookupBarProps) {
  const [codeInput, setCodeInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<BarcodeLookupResponse | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const inFlightRef = useRef(false);

  const runLookup = useCallback(async (rawCode: string) => {
    const trimmed = rawCode.trim();
    if (!trimmed || inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setLoading(true);
    setErrorMessage(null);
    setResult(null);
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

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runLookup(codeInput);
  };

  return (
    <section
      aria-label="Hızlı Barkod Sorgu"
      className="rounded border p-4 mb-5"
      style={{
        backgroundColor: "var(--surface-subtle)",
        borderColor: "var(--border-default)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h2 className="text-sm font-bold">Hızlı Barkod Sorgu</h2>
        <span className="text-xs" style={{ color: "var(--text-secondary)" }}>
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
            backgroundColor: "var(--surface-card)",
            borderColor: "var(--border-default)",
            color: "var(--text-primary)",
          }}
        />
        <button
          type="button"
          disabled={loading}
          onClick={() => setCameraOpen(true)}
          data-testid="barcode-camera-button"
          className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
          style={{
            backgroundColor: "var(--surface-card)",
            borderColor: "var(--border-default)",
            color: "var(--text-primary)",
          }}
        >
          Kamera
        </button>
        <button
          type="submit"
          disabled={loading || codeInput.trim().length === 0}
          data-testid="barcode-submit"
          className="rounded px-4 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
          style={{
            backgroundColor: "var(--brand-bg)",
            color: "var(--brand-fg)",
          }}
        >
          {loading ? "Sorgulanıyor..." : "Sorgula"}
        </button>
        {(result || errorMessage) && (
          <button
            type="button"
            onClick={() => {
              setResult(null);
              setErrorMessage(null);
              setCodeInput("");
            }}
            className="rounded border px-3 py-1.5 text-sm font-medium cursor-pointer"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            Temizle
          </button>
        )}
      </form>

      {errorMessage && (
        <div
          role="alert"
          data-testid="barcode-result"
          className="mt-3 rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {result && (
        <div
          data-testid="barcode-result"
          className="mt-3 rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--surface-card)",
            borderColor: "var(--border-default)",
          }}
        >
          {result.kind === "ASSET_CODE" && (
            <div>
              <p
                className="text-xs font-bold uppercase mb-1"
                style={{ color: "var(--text-secondary)" }}
              >
                Demirbaş Nüsha ({result.normalizedCode})
              </p>
              {result.copy ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-bold">{result.copy.materialTitle}</p>
                    <p
                      className="text-xs mt-0.5"
                      style={{ color: "var(--text-secondary)" }}
                    >
                      Demirbaş: {result.copy.assetNumber} • Birim:{" "}
                      {result.copy.unitName} • Durum:{" "}
                      {COPY_LOAN_STATUS_LABELS_TR[result.copy.loanStatus]} •
                      Kondisyon:{" "}
                      {COPY_CONDITION_LABELS_TR[result.copy.condition]}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenMaterial(result.copy!.schoolMaterialId)}
                    className="rounded border px-3 py-1 text-xs font-semibold cursor-pointer"
                    style={{
                      backgroundColor: "var(--surface-subtle)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  >
                    Materyale Git
                  </button>
                </div>
              ) : (
                <p style={{ color: "var(--text-secondary)" }}>
                  Bu demirbaş numarasına ait aktif nüsha okulunuzda bulunamadı.
                </p>
              )}
            </div>
          )}

          {result.kind === "ISBN_13" && (
            <div>
              <p
                className="text-xs font-bold uppercase mb-1"
                style={{ color: "var(--text-secondary)" }}
              >
                ISBN-13 Eşleşmeleri ({result.normalizedCode})
              </p>
              {result.materials.length === 0 ? (
                <p style={{ color: "var(--text-secondary)" }}>
                  Bu ISBN ile kayıtlı aktif materyal bulunamadı.
                </p>
              ) : (
                <ul className="space-y-2">
                  {result.materials.map((mat) => (
                    <li
                      key={mat.schoolMaterialId}
                      className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 first:border-t-0 first:pt-0"
                      style={{ borderColor: "var(--border-default)" }}
                    >
                      <div>
                        <p className="font-bold">{mat.title}</p>
                        <p
                          className="text-xs"
                          style={{ color: "var(--text-secondary)" }}
                        >
                          {mat.author ?? "Yazar belirtilmemiş"} • Müsait:{" "}
                          {mat.availableCopies}/{mat.totalCopies}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenMaterial(mat.schoolMaterialId)}
                        className="rounded border px-3 py-1 text-xs font-semibold cursor-pointer"
                        style={{
                          backgroundColor: "var(--surface-subtle)",
                          borderColor: "var(--border-default)",
                          color: "var(--text-primary)",
                        }}
                      >
                        Detay
                      </button>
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
                style={{ color: "var(--text-secondary)" }}
              >
                Öğrenci Kütüphane Kartı
              </p>
              <p className="font-bold">{result.student.fullName}</p>
              <p
                className="text-xs mt-0.5"
                style={{ color: "var(--text-secondary)" }}
              >
                Okul No: {result.student.schoolNumber} • Sınıf:{" "}
                {result.student.grade}/{result.student.section} • Durum:{" "}
                {result.student.isActive ? "Aktif" : "Pasif"}
              </p>
            </div>
          )}

          {result.kind === "UNKNOWN" && (
            <div
              role="alert"
              className="rounded border p-2 text-sm"
              style={{
                backgroundColor: "var(--alert-bg)",
                borderColor: "var(--alert-border)",
                color: "var(--alert-fg)",
              }}
            >
              <strong>Uyarı:</strong> {result.message}
            </div>
          )}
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

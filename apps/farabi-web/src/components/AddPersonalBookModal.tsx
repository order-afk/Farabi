import { useState, type FormEvent } from "react";
import {
  isValidIsbnChecksum,
  normalizeStudentIsbn,
  type ReadingShelf,
  type StudentIsbnMatchedMaterialDto,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { createReadingEntry, lookupStudentIsbn } from "../lib/reading-api";
import { materialCoverUrl } from "../lib/cover-url";
import { BookCover } from "./BookCover";
import CameraBarcodeScannerModal from "./CameraBarcodeScannerModal";
import { CameraIcon, CloseIcon } from "./Icons";

interface AddPersonalBookModalProps {
  open: boolean;
  defaultShelf?: ReadingShelf;
  onClose: () => void;
  onAdded: (shelf: ReadingShelf, message: string) => void;
}

export default function AddPersonalBookModal({
  open,
  defaultShelf = "currently_reading",
  onClose,
  onAdded,
}: AddPersonalBookModalProps) {
  const [isbnInput, setIsbnInput] = useState("");
  const [lookingUp, setLookingUp] = useState(false);
  const [matchedMaterial, setMatchedMaterial] =
    useState<StudentIsbnMatchedMaterialDto | null>(null);
  const [isbnMissNotice, setIsbnMissNotice] = useState<string | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);

  const [customTitle, setCustomTitle] = useState("");
  const [customAuthor, setCustomAuthor] = useState("");
  const [customIsbn, setCustomIsbn] = useState("");
  const [noIsbn, setNoIsbn] = useState(false);
  const [customTotalPages, setCustomTotalPages] = useState("");
  const [customShelf, setCustomShelf] = useState<ReadingShelf>(defaultShelf);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!open) {
    return null;
  }

  const trimmedCustomIsbn = customIsbn.trim();
  const isbnIsValid =
    trimmedCustomIsbn.length > 0 && isValidIsbnChecksum(trimmedCustomIsbn);

  const resetAndClose = () => {
    setCameraOpen(false);
    setIsbnInput("");
    setMatchedMaterial(null);
    setIsbnMissNotice(null);
    setCustomTitle("");
    setCustomAuthor("");
    setCustomIsbn("");
    setNoIsbn(false);
    setCustomTotalPages("");
    setCustomShelf(defaultShelf);
    setErrorMessage(null);
    onClose();
  };

  const runIsbnLookup = async (rawCode: string) => {
    const trimmed = rawCode.trim();
    if (!trimmed) {
      setErrorMessage("Lütfen bir ISBN numarası girin.");
      return;
    }
    setLookingUp(true);
    setErrorMessage(null);
    setMatchedMaterial(null);
    setIsbnMissNotice(null);
    try {
      const result = await lookupStudentIsbn(trimmed);
      setIsbnInput(result.normalizedIsbn);
      if (result.matchedMaterial) {
        setMatchedMaterial(result.matchedMaterial);
        setCustomIsbn("");
      } else {
        setCustomIsbn(result.normalizedIsbn);
        setNoIsbn(false);
        setIsbnMissNotice(
          "Okul kataloğunda bulunamadı — ISBN eklendi, başlık, yazar ve sayfa sayısını girerek kaydedebilirsin.",
        );
      }
    } catch (err) {
      setErrorMessage(formatApiError(err, "ISBN sorgusu yapılamadı."));
    } finally {
      setLookingUp(false);
    }
  };

  const handleAddMatchedMaterial = async () => {
    if (!matchedMaterial) return;
    setSaving(true);
    setErrorMessage(null);
    try {
      await createReadingEntry({
        schoolMaterialId: matchedMaterial.id,
        shelf: customShelf,
      });
      const targetShelf = customShelf;
      resetAndClose();
      onAdded(targetShelf, "Kütüphane kitabı kişisel rafına eklendi.");
    } catch (err) {
      setErrorMessage(formatApiError(err, "Kitap rafa eklenemedi."));
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitCustom = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const title = customTitle.trim();
    const author = customAuthor.trim();
    const total = Number(customTotalPages.trim());

    if (!title) {
      setErrorMessage("Kitap başlığı zorunludur.");
      return;
    }
    if (!author) {
      setErrorMessage("Yazar adı zorunludur.");
      return;
    }
    if (!Number.isInteger(total) || total < 1 || total > 20000) {
      setErrorMessage("Toplam sayfa sayısı 1 ile 20000 arasında olmalıdır.");
      return;
    }
    if (!noIsbn) {
      if (!trimmedCustomIsbn) {
        setErrorMessage(
          "Lütfen geçerli bir ISBN-10 veya ISBN-13 girin ya da 'ISBN'siz eski veya özel baskı' kutusunu işaretleyin.",
        );
        return;
      }
      if (!isValidIsbnChecksum(trimmedCustomIsbn)) {
        setErrorMessage("Geçersiz ISBN-10 veya ISBN-13 kontrol kodu.");
        return;
      }
    } else if (trimmedCustomIsbn && !isValidIsbnChecksum(trimmedCustomIsbn)) {
      setErrorMessage("Girilen ISBN kodu geçersiz görünüyor. Temizleyin veya düzeltin.");
      return;
    }

    setSaving(true);
    try {
      await createReadingEntry({
        customTitle: title,
        customAuthor: author,
        customIsbn: noIsbn
          ? trimmedCustomIsbn
            ? normalizeStudentIsbn(trimmedCustomIsbn)
            : null
          : normalizeStudentIsbn(trimmedCustomIsbn),
        totalPages: total,
        shelf: customShelf,
        currentPage: 0,
      });
      const targetShelf = customShelf;
      resetAndClose();
      onAdded(targetShelf, "Kitap kişisel kitaplığına eklendi.");
    } catch (err) {
      setErrorMessage(formatApiError(err, "Kitap eklenemedi."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Evden Kitap Ekle"
        data-testid="add-custom-book-modal"
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
        style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }}
      >
        <div
          className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-lg border p-5 space-y-4"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="font-editorial text-lg font-bold">
                Evden Kitap Ekle
              </h2>
              <p
                className="text-xs mt-0.5"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Barkod/ISBN ile okul kataloğunda ara veya bilgileri elle gir.
              </p>
            </div>
            <button
              type="button"
              onClick={resetAndClose}
              aria-label="Kapat"
              className="rounded border p-1.5 cursor-pointer"
              style={{
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text)",
              }}
            >
              <CloseIcon width={16} height={16} />
            </button>
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="rounded border p-2.5 text-xs"
              style={{
                backgroundColor: "var(--farabi-danger-soft)",
                borderColor: "var(--farabi-danger)",
                color: "var(--farabi-danger-text)",
              }}
            >
              {errorMessage}
            </div>
          )}

          {/* ISBN Barcode Scan / Lookup */}
          <div
            className="rounded border p-3 space-y-2.5"
            style={{
              backgroundColor: "var(--farabi-surface-subtle)",
              borderColor: "var(--farabi-border)",
            }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold">ISBN ile Hızlı Eşleştir</span>
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                data-testid="personal-book-isbn-scan-btn"
                className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer min-h-[36px]"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              >
                <CameraIcon width={14} height={14} />
                <span>Barkod / ISBN Tara</span>
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                value={isbnInput}
                onChange={(e) => setIsbnInput(e.target.value)}
                placeholder="978..."
                aria-label="ISBN numarası"
                data-testid="personal-book-isbn-input"
                className="flex-1 min-w-0 rounded border px-2.5 py-1.5 text-xs tabular-nums min-h-[40px] sm:min-h-0"
                style={{
                  backgroundColor: "var(--farabi-bg)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              />
              <button
                type="button"
                disabled={lookingUp}
                onClick={() => void runIsbnLookup(isbnInput)}
                data-testid="personal-book-isbn-lookup-btn"
                className="shrink-0 rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer min-h-[40px] sm:min-h-0 disabled:opacity-60"
                style={{
                  backgroundColor: "var(--farabi-primary)",
                  borderColor: "var(--farabi-primary)",
                  color: "var(--farabi-on-primary)",
                }}
              >
                {lookingUp ? "Aranıyor..." : "ISBN Ara"}
              </button>
            </div>

            {matchedMaterial && (
              <div
                data-testid="isbn-match-card"
                className="rounded border p-3 space-y-2.5"
                style={{
                  backgroundColor: "var(--farabi-teal-soft)",
                  borderColor: "var(--farabi-teal)",
                }}
              >
                <div className="flex gap-3 items-start min-w-0">
                  <BookCover
                    title={matchedMaterial.title}
                    author={matchedMaterial.author}
                    deweyCode={matchedMaterial.deweyCode}
                    materialType={matchedMaterial.materialType}
                    coverUrl={materialCoverUrl(matchedMaterial.id, matchedMaterial)}
                    size="sm"
                  />
                  <div className="min-w-0 space-y-0.5">
                    <p
                      className="text-[10px] font-bold uppercase tracking-wider"
                      style={{ color: "var(--farabi-teal-text)" }}
                    >
                      Okul Kütüphanesinde Bulundu
                    </p>
                    <p className="font-editorial text-sm font-bold leading-snug break-words">
                      {matchedMaterial.title}
                    </p>
                    <p
                      className="text-xs truncate"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {matchedMaterial.author ?? "Yazar belirtilmemiş"}
                    </p>
                    <p className="text-[11px] font-semibold tabular-nums">
                      {matchedMaterial.availableCopies > 0
                        ? `Rafta (${matchedMaterial.availableCopies}/${matchedMaterial.totalCopies})`
                        : `Ödünçte (0/${matchedMaterial.totalCopies})`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleAddMatchedMaterial()}
                  data-testid="isbn-match-add-btn"
                  className="w-full rounded px-3 py-2 text-xs font-semibold cursor-pointer min-h-[40px] disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
                  }}
                >
                  {saving ? "Ekleniyor..." : "Kütüphane Kitabını Rafıma Ekle"}
                </button>
              </div>
            )}

            {isbnMissNotice && (
              <p
                data-testid="isbn-miss-notice"
                className="text-xs rounded border p-2"
                style={{
                  backgroundColor: "var(--farabi-gold-soft)",
                  borderColor: "var(--farabi-gold)",
                  color: "var(--farabi-gold-text)",
                }}
              >
                {isbnMissNotice}
              </p>
            )}
          </div>

          <form onSubmit={(e) => void handleSubmitCustom(e)} className="space-y-3">
            <label className="block space-y-1 text-xs">
              <span className="font-semibold">Kitap Başlığı *</span>
              <input
                type="text"
                required
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                data-testid="custom-book-title-input"
                className="w-full rounded border px-3 py-2 text-sm"
                style={{
                  backgroundColor: "var(--farabi-bg)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              />
            </label>
            <label className="block space-y-1 text-xs">
              <span className="font-semibold">Yazar *</span>
              <input
                type="text"
                required
                value={customAuthor}
                onChange={(e) => setCustomAuthor(e.target.value)}
                data-testid="custom-book-author-input"
                className="w-full rounded border px-3 py-2 text-sm"
                style={{
                  backgroundColor: "var(--farabi-bg)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              />
            </label>

            <div className="space-y-1.5">
              <label className="block space-y-1 text-xs">
                <span className="font-semibold">
                  ISBN (ISBN-10 veya ISBN-13){noIsbn ? "" : " *"}
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  required={!noIsbn}
                  disabled={noIsbn}
                  value={customIsbn}
                  onChange={(e) => setCustomIsbn(e.target.value)}
                  placeholder="978..."
                  data-testid="custom-book-isbn-input"
                  className="w-full rounded border px-3 py-2 text-sm tabular-nums disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                />
              </label>
              {!noIsbn && trimmedCustomIsbn.length > 0 && (
                <p
                  data-testid="custom-book-isbn-feedback"
                  className="text-[11px] font-medium"
                  style={{
                    color: isbnIsValid
                      ? "var(--farabi-teal-text)"
                      : "var(--farabi-danger-text)",
                  }}
                >
                  {isbnIsValid
                    ? "Geçerli ISBN kontrol kodu."
                    : "Geçersiz ISBN-10 veya ISBN-13 kontrol kodu."}
                </p>
              )}
              <label className="flex items-center gap-2 text-xs cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={noIsbn}
                  onChange={(e) => {
                    setNoIsbn(e.target.checked);
                    if (e.target.checked) {
                      setCustomIsbn("");
                    }
                  }}
                  data-testid="personal-book-no-isbn-checkbox"
                  className="rounded border"
                />
                <span style={{ color: "var(--farabi-text-muted)" }}>
                  ISBN'siz eski veya özel baskı
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1 text-xs">
                <span className="font-semibold">Sayfa Sayısı *</span>
                <input
                  type="number"
                  required
                  min={1}
                  max={20000}
                  value={customTotalPages}
                  onChange={(e) => setCustomTotalPages(e.target.value)}
                  data-testid="custom-book-pages-input"
                  className="w-full rounded border px-3 py-2 text-sm tabular-nums"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-semibold">Raf</span>
                <select
                  value={customShelf}
                  onChange={(e) =>
                    setCustomShelf(e.target.value as ReadingShelf)
                  }
                  data-testid="custom-book-shelf-select"
                  className="w-full rounded border px-3 py-2 text-sm"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                >
                  <option value="currently_reading">Şu An Okuyorum</option>
                  <option value="want_to_read">Okumak İstediklerim</option>
                  <option value="read">Bitirdiklerim</option>
                  <option value="dnf">Yarım Bıraktıklarım</option>
                </select>
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={resetAndClose}
                className="rounded border px-3.5 py-2 text-xs font-semibold cursor-pointer"
                style={{
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              >
                Vazgeç
              </button>
              <button
                type="submit"
                disabled={saving}
                data-testid="custom-book-save-btn"
                className="rounded px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--farabi-primary)",
                  color: "var(--farabi-on-primary)",
                }}
              >
                {saving ? "Ekleniyor..." : "Kitaplığa Ekle"}
              </button>
            </div>
          </form>
        </div>
      </div>

      <CameraBarcodeScannerModal
        open={cameraOpen}
        title="Kitap ISBN Barkodunu Tara"
        hint="Kitabın arka kapağındaki EAN-13 / ISBN barkodunu çerçeveye hizalayın."
        onDetected={(value) => {
          setIsbnInput(value);
          void runIsbnLookup(value);
        }}
        onClose={() => setCameraOpen(false)}
      />
    </>
  );
}

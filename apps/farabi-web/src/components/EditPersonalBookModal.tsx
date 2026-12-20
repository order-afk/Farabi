import { useEffect, useState, type FormEvent } from "react";
import {
  isValidIsbnChecksum,
  normalizeStudentIsbn,
  type ReadingEntryDto,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { updateReadingEntry } from "../lib/reading-api";
import { CloseIcon } from "./Icons";

interface EditPersonalBookModalProps {
  entry: ReadingEntryDto | null;
  onClose: () => void;
  onSaved: (updated: ReadingEntryDto) => void;
}

export default function EditPersonalBookModal({
  entry,
  onClose,
  onSaved,
}: EditPersonalBookModalProps) {
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [isbn, setIsbn] = useState("");
  const [totalPages, setTotalPages] = useState("");
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!entry) {
      return;
    }
    setTitle(entry.title);
    setAuthor(entry.author ?? "");
    setIsbn(entry.isbn ?? "");
    setTotalPages(
      entry.effectiveTotalPages !== null
        ? String(entry.effectiveTotalPages)
        : "",
    );
    setErrorMessage(null);
  }, [entry]);

  useEffect(() => {
    if (!entry) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [entry, saving, onClose]);

  if (!entry) {
    return null;
  }

  const isCustom = entry.schoolMaterialId === null;
  const trimmedIsbn = isbn.trim();
  const isbnIsValid = trimmedIsbn.length > 0 && isValidIsbnChecksum(trimmedIsbn);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const parsedTotal = totalPages.trim() ? Number(totalPages.trim()) : null;
    if (
      parsedTotal !== null &&
      (!Number.isInteger(parsedTotal) || parsedTotal < 1 || parsedTotal > 20000)
    ) {
      setErrorMessage("Toplam sayfa sayısı 1 ile 20000 arasında olmalıdır.");
      return;
    }
    if (parsedTotal !== null && parsedTotal < entry.currentPage) {
      setErrorMessage(
        `Toplam sayfa sayısı mevcut sayfanızdan (${entry.currentPage}) küçük olamaz.`,
      );
      return;
    }

    if (isCustom) {
      if (!title.trim()) {
        setErrorMessage("Kitap başlığı boş olamaz.");
        return;
      }
      if (!author.trim()) {
        setErrorMessage("Yazar adı boş olamaz.");
        return;
      }
      if (trimmedIsbn && !isValidIsbnChecksum(trimmedIsbn)) {
        setErrorMessage("Geçersiz ISBN-10 veya ISBN-13 kontrol kodu.");
        return;
      }
    }

    setSaving(true);
    try {
      const updated = await updateReadingEntry(entry.id, {
        ...(isCustom
          ? {
              customTitle: title.trim(),
              customAuthor: author.trim(),
              customIsbn: trimmedIsbn
                ? normalizeStudentIsbn(trimmedIsbn)
                : null,
            }
          : {}),
        totalPages: parsedTotal,
      });
      onSaved(updated);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Kitap bilgileri güncellenemedi."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Kitabı Düzenle"
      data-testid="edit-personal-book-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }}
    >
      <div
        className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-lg border p-5 space-y-4"
        style={{
          backgroundColor: "var(--farabi-surface)",
          borderColor: "var(--farabi-border-strong)",
          color: "var(--farabi-text)",
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="font-editorial text-lg font-bold">Kitabı Düzenle</h2>
            <p
              className="text-xs mt-0.5"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              {isCustom
                ? "Kişisel kitap başlığı, yazar, ISBN ve sayfa sayısını güncelleyebilirsin."
                : "Okul kataloğundaki bu kitap için yalnızca kendi sayfa sayısı ayarını değiştirebilirsin."}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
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
            data-testid="edit-book-error"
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

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
          <label className="block space-y-1 text-xs">
            <span className="font-semibold">Kitap Başlığı *</span>
            <input
              type="text"
              required={isCustom}
              disabled={!isCustom}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              data-testid="edit-book-title-input"
              className="w-full rounded border px-3 py-2 text-sm disabled:opacity-60"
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
              required={isCustom}
              disabled={!isCustom}
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              data-testid="edit-book-author-input"
              className="w-full rounded border px-3 py-2 text-sm disabled:opacity-60"
              style={{
                backgroundColor: "var(--farabi-bg)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text)",
              }}
            />
          </label>

          {isCustom && (
            <label className="block space-y-1 text-xs">
              <span className="font-semibold">ISBN (ISBN-10 veya ISBN-13)</span>
              <input
                type="text"
                inputMode="numeric"
                value={isbn}
                onChange={(e) => setIsbn(e.target.value)}
                placeholder="978..."
                data-testid="edit-book-isbn-input"
                className="w-full rounded border px-3 py-2 text-sm tabular-nums"
                style={{
                  backgroundColor: "var(--farabi-bg)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              />
              {trimmedIsbn.length > 0 && (
                <span
                  className="block text-[11px] font-medium"
                  style={{
                    color: isbnIsValid
                      ? "var(--farabi-teal-text)"
                      : "var(--farabi-danger-text)",
                  }}
                >
                  {isbnIsValid
                    ? "Geçerli ISBN kontrol kodu."
                    : "Geçersiz ISBN-10 veya ISBN-13 kontrol kodu."}
                </span>
              )}
            </label>
          )}

          <label className="block space-y-1 text-xs">
            <span className="font-semibold">Toplam Sayfa Sayısı</span>
            <input
              type="number"
              min={1}
              max={20000}
              required={isCustom}
              value={totalPages}
              onChange={(e) => setTotalPages(e.target.value)}
              data-testid="edit-book-pages-input"
              className="w-full rounded border px-3 py-2 text-sm tabular-nums"
              style={{
                backgroundColor: "var(--farabi-bg)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text)",
              }}
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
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
              data-testid="edit-book-save-btn"
              className="rounded px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: "var(--farabi-primary)",
                color: "var(--farabi-on-primary)",
              }}
            >
              {saving ? "Kaydediliyor..." : "Kaydet"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

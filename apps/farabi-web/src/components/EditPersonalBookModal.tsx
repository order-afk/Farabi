import { useRef, useState, type FormEvent } from "react";
import type { ReadingEntryDto } from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { updateReadingEntry } from "../lib/reading-api";
import {
  findBookError,
  toCustomFields,
  usePersonalBookForm,
} from "../lib/use-personal-book-form";
import CameraBarcodeScannerModal from "./CameraBarcodeScannerModal";
import { CloseIcon } from "./Icons";
import { ModalDialog } from "./ModalDialog";
import { BookDetailFields, IsbnField } from "./PersonalBookFields";

interface EditPersonalBookDialogProps {
  entry: ReadingEntryDto;
  onClose: () => void;
  onSaved: (updated: ReadingEntryDto) => void;
}

export default function EditPersonalBookModal({
  entry,
  ...props
}: Omit<EditPersonalBookDialogProps, "entry"> & { entry: ReadingEntryDto | null }) {
  return entry ? (
    <EditPersonalBookDialog key={entry.id} entry={entry} {...props} />
  ) : null;
}

function EditPersonalBookDialog({
  entry,
  onClose,
  onSaved,
}: EditPersonalBookDialogProps) {
  const isCustom = entry.schoolMaterialId === null;
  // Entries from before the ISBN was required are asked for one, but not held up.
  const hasIsbn = entry.isbn !== null;
  const form = usePersonalBookForm({
    isbn: entry.isbn ?? "",
    values: {
      title: entry.title,
      author: entry.author ?? "",
      publisher: entry.publisher ?? "",
      publishedYear: entry.publishedYear?.toString() ?? "",
      totalPages: entry.effectiveTotalPages?.toString() ?? "",
    },
    isbnRequired: hasIsbn,
  });
  const isbnRef = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    if (isCustom && form.isbnError) {
      form.showIsbnError();
      isbnRef.current?.focus();
      return;
    }
    const pages = form.values.totalPages.trim();
    // A book of the library without its own page count uses the one in the catalog.
    const error = isCustom || pages ? findBookError(form, isCustom) : null;
    if (error) {
      setErrorMessage(error);
      return;
    }
    if (pages && Number(pages) < entry.currentPage) {
      setErrorMessage(
        `Toplam sayfa sayısı mevcut sayfanızdan (${entry.currentPage}) küçük olamaz.`,
      );
      return;
    }

    setSaving(true);
    try {
      const updated = await updateReadingEntry(
        entry.id,
        isCustom
          ? { ...toCustomFields(form), customIsbn: form.changedIsbn }
          : { totalPages: pages ? Number(pages) : null },
      );
      onSaved(updated);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Kitap bilgileri güncellenemedi."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ModalDialog
        label="Kitabı Düzenle"
        onClose={onClose}
        busy={saving}
        testId="edit-personal-book-modal"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="font-editorial text-lg font-bold">Kitabı Düzenle</h2>
            <p
              className="text-xs mt-0.5"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              {isCustom
                ? "ISBN'yi veya kitap bilgilerini güncelleyebilirsin."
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

        <form
          noValidate
          onSubmit={(e) => void handleSubmit(e)}
          className="space-y-3"
        >
          {isCustom && (
            <IsbnField
              form={form}
              idPrefix="edit-book"
              inputRef={isbnRef}
              required={hasIsbn}
                onScan={() => setCameraOpen(true)}
            >
              {!hasIsbn && (
                <p
                  data-testid="edit-book-isbn-prompt"
                  className="text-xs"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Bu kitap ISBN olmadan eklenmiş. Kitap elindeyse ISBN'sini ekle;
                  şimdilik boş bırakıp kaydedebilirsin.
                </p>
              )}
            </IsbnField>
          )}

          <BookDetailFields form={form} idPrefix="edit-book" pagesOnly={!isCustom} />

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
      </ModalDialog>

      <CameraBarcodeScannerModal
        open={cameraOpen}
        title="Kitap ISBN Barkodunu Tara"
        hint="Kitabın arka kapağındaki EAN-13 / ISBN barkodunu çerçeveye hizalayın."
        onDetected={(value) => {
          form.changeIsbn(value);
          form.searchNow(value);
        }}
        onClose={() => setCameraOpen(false)}
      />
    </>
  );
}

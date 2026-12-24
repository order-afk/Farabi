import { useRef, useState, type FormEvent } from "react";
import type { ReadingShelf } from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { materialCoverUrl } from "../lib/cover-url";
import { createReadingEntry } from "../lib/reading-api";
import {
  findBookError,
  toCustomFields,
  usePersonalBookForm,
} from "../lib/use-personal-book-form";
import { BookCover } from "./BookCover";
import CameraBarcodeScannerModal from "./CameraBarcodeScannerModal";
import { CloseIcon } from "./Icons";
import { ModalDialog } from "./ModalDialog";
import { BookDetailFields, IsbnField } from "./PersonalBookFields";

interface AddPersonalBookDialogProps {
  defaultShelf?: ReadingShelf;
  onClose: () => void;
  onAdded: (shelf: ReadingShelf, message: string) => void;
}

const EMPTY_BOOK = {
  title: "",
  author: "",
  publisher: "",
  publishedYear: "",
  totalPages: "",
};

/** Each opening mounts a new dialog, so nothing is left over from the last book. */
export default function AddPersonalBookModal({
  open,
  ...props
}: AddPersonalBookDialogProps & { open: boolean }) {
  return open ? <AddPersonalBookDialog {...props} /> : null;
}

function AddPersonalBookDialog({
  defaultShelf = "currently_reading",
  onClose,
  onAdded,
}: AddPersonalBookDialogProps) {
  const form = usePersonalBookForm({ isbn: "", values: EMPTY_BOOK, isbnRequired: true });
  const isbnRef = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [shelf, setShelf] = useState<ReadingShelf>(defaultShelf);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const matchedMaterial =
    form.lookup.status === "done" ? form.lookup.result.matchedMaterial : null;

  const save = async (
    input: Parameters<typeof createReadingEntry>[0],
    message: string,
  ) => {
    setSaving(true);
    setErrorMessage(null);
    try {
      await createReadingEntry(input);
      onClose();
      onAdded(shelf, message);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Kitap eklenemedi."));
      setSaving(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);
    if (form.isbnError) {
      form.showIsbnError();
      isbnRef.current?.focus();
      return;
    }
    const error = findBookError(form);
    if (error) {
      setErrorMessage(error);
      return;
    }
    void save(
      {
        ...toCustomFields(form),
        customIsbn: form.changedIsbn,
        shelf,
        currentPage: 0,
      },
      "Kitap kişisel kitaplığına eklendi.",
    );
  };

  return (
    <>
      <ModalDialog
        label="Evden Kitap Ekle"
        onClose={onClose}
        busy={saving}
        testId="add-custom-book-modal"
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
              Arka kapaktaki barkodu tara veya ISBN'yi yaz; bilgiler otomatik gelir.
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

        {/* The browser's own messages follow its language, so ours are used instead. */}
        <form noValidate onSubmit={handleSubmit} className="space-y-3">
          <IsbnField
            form={form}
            idPrefix="custom-book"
            inputRef={isbnRef}
            required
            onScan={() => setCameraOpen(true)}
          >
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
                  onClick={() =>
                    void save(
                      { schoolMaterialId: matchedMaterial.id, shelf },
                      "Kütüphane kitabı kişisel rafına eklendi.",
                    )
                  }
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
          </IsbnField>

          <BookDetailFields form={form} idPrefix="custom-book" />
          <label className="block space-y-1 text-xs">
            <span className="font-semibold">Raf</span>
            <select
              value={shelf}
              onChange={(e) => setShelf(e.target.value as ReadingShelf)}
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

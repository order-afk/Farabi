import type { HTMLAttributes, ReactNode, RefObject } from "react";
import { normalizeStudentIsbn, type BookMetadataSource } from "@farabi/shared";
import type {
  IsbnLookupState,
  PersonalBookForm,
  PersonalBookValues,
} from "../lib/use-personal-book-form";
import { CameraIcon } from "./Icons";

const SOURCE_LABELS: Record<BookMetadataSource, string> = {
  school_catalog: "okul kataloğundan",
  google_books: "Google Books'tan",
  open_library: "Open Library'den",
};

interface FieldsProps {
  form: PersonalBookForm;
  /** Start of the test ids, e.g. "custom-book". */
  idPrefix: string;
}

interface IsbnFieldProps extends FieldsProps {
  inputRef: RefObject<HTMLInputElement | null>;
  required: boolean;
  onScan: () => void;
  /** Shown below the search result. */
  children?: ReactNode;
}

export function IsbnField({
  form,
  idPrefix,
  inputRef,
  required,
  onScan,
  children,
}: IsbnFieldProps) {
  const { isbn, isbnError, lookup, changeIsbn, searchNow } = form;
  const typed = isbn.replace(/[\s-]/g, "");
  const complete =
    typed.length >= 13 ||
    (normalizeStudentIsbn(isbn) !== "" && !/^97[89]/.test(typed));
  const error =
    isbnError && (form.isbnErrorShown || complete) ? isbnError : null;
  const errorId = `${idPrefix}-isbn-error`;
  const search = () => {
    if (isbnError) {
      form.showIsbnError();
      inputRef.current?.focus();
    } else {
      searchNow(isbn);
    }
  };

  return (
    <div
      className="rounded border p-3 space-y-2.5"
      style={{
        backgroundColor: "var(--farabi-surface-subtle)",
        borderColor: "var(--farabi-border)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={`${idPrefix}-isbn`} className="text-xs font-bold">
          ISBN{required ? " *" : ""}
        </label>
        <button
          type="button"
          onClick={onScan}
          data-testid="personal-book-isbn-scan-btn"
          className="farabi-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs min-h-[36px]"
        >
          <CameraIcon width={14} height={14} />
          <span>Barkod / ISBN Tara</span>
        </button>
      </div>
      <div className="flex gap-2">
        <input
          ref={inputRef}
          id={`${idPrefix}-isbn`}
          // Not a numeric keypad: an ISBN-10 can end with X.
          type="text"
          autoComplete="off"
          value={isbn}
          onChange={(e) => changeIsbn(e.target.value)}
          onKeyDown={(e) => {
            // A USB barcode reader ends with Enter, which must not submit the form.
            if (e.key === "Enter") {
              e.preventDefault();
              search();
            }
          }}
          placeholder="978..."
          aria-required={required}
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          data-testid={`${idPrefix}-isbn-input`}
          className="farabi-input flex-1 min-w-0 px-2.5 py-1.5 text-sm font-mono tabular-nums min-h-[40px]"
        />
        <button
          type="button"
          onClick={search}
          data-testid="personal-book-isbn-lookup-btn"
          className="farabi-btn-primary shrink-0 px-3 py-1.5 text-xs min-h-[40px]"
        >
          Bilgileri Getir
        </button>
      </div>
      {error && (
        <p
          id={errorId}
          role="alert"
          data-testid={`${idPrefix}-isbn-feedback`}
          className="text-xs font-medium"
          style={{ color: "var(--farabi-danger-text)" }}
        >
          {error}
        </p>
      )}
      <div role="status">
        <LookupNotice lookup={lookup} />
      </div>
      {children}
    </div>
  );
}

function LookupNotice({ lookup }: { lookup: IsbnLookupState }) {
  if (lookup.status === "idle") {
    return null;
  }
  if (lookup.status === "searching") {
    return (
      <p className="text-xs" style={{ color: "var(--farabi-text-muted)" }}>
        Kitap bilgileri aranıyor...
      </p>
    );
  }
  if (lookup.status === "done" && lookup.result.source) {
    return (
      <p
        data-testid="isbn-found-notice"
        className="text-xs font-medium"
        style={{ color: "var(--farabi-teal-text)" }}
      >
        Kitap bilgileri {SOURCE_LABELS[lookup.result.source]} getirildi. Kontrol
        edip gerekirse düzeltebilirsiniz.
      </p>
    );
  }
  return (
    <p
      data-testid="isbn-miss-notice"
      className="text-xs rounded border p-2"
      style={{
        backgroundColor: "var(--farabi-gold-soft)",
        borderColor: "var(--farabi-gold)",
        color: "var(--farabi-gold-text)",
      }}
    >
      {lookup.status === "failed"
        ? `${lookup.message} Kitap bilgilerini elle de yazabilirsiniz.`
        : "Bu ISBN için bilgi bulunamadı veya internete ulaşılamadı. Kitabın adını ve yazarını kapağına bakarak yazabilirsiniz; kitap “ISBN doğrulanmadı” notuyla eklenir."}
    </p>
  );
}

const TEXT_FIELDS: ReadonlyArray<{
  key: keyof PersonalBookValues;
  label: string;
  testId: string;
  maxLength: number;
  required?: boolean;
  half?: boolean;
  inputMode?: HTMLAttributes<HTMLInputElement>["inputMode"];
}> = [
  {
    key: "title",
    label: "Kitap Başlığı",
    testId: "title",
    maxLength: 240,
    required: true,
  },
  {
    key: "author",
    label: "Yazar",
    testId: "author",
    maxLength: 160,
    required: true,
  },
  { key: "publisher", label: "Yayınevi", testId: "publisher", maxLength: 255 },
  {
    key: "publishedYear",
    label: "Basım Yılı",
    testId: "year",
    maxLength: 4,
    half: true,
    inputMode: "numeric",
  },
  {
    key: "totalPages",
    label: "Sayfa Sayısı",
    testId: "pages",
    maxLength: 5,
    required: true,
    half: true,
    inputMode: "numeric",
  },
];

export function BookDetailFields({
  form,
  idPrefix,
  pagesOnly = false,
}: FieldsProps & {
  /** For a book of the library: the catalog decides everything but the page count. */
  pagesOnly?: boolean;
}) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {TEXT_FIELDS.map(
        ({ key, label, testId, maxLength, required, half, inputMode }) => (
          <label
            key={key}
            className={`block space-y-1 text-xs ${half ? "" : "col-span-2"}`}
          >
            <span className="font-semibold">
              {label}
              {required && !pagesOnly ? " *" : ""}
            </span>
            <input
              type="text"
              disabled={pagesOnly && key !== "totalPages"}
              inputMode={inputMode}
              maxLength={maxLength}
              aria-required={required && !pagesOnly}
              value={form.values[key]}
              onChange={(e) => form.changeValue(key, e.target.value)}
              data-testid={`${idPrefix}-${testId}-input`}
              className={`farabi-input w-full px-3 py-2 text-sm${inputMode === "numeric" ? " tabular-nums" : ""}`}
            />
          </label>
        ),
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import {
  ISBN_INVALID_MESSAGE,
  ISBN_REQUIRED_MESSAGE,
  MAX_PUBLICATION_YEAR,
  normalizeStudentIsbn,
  toIsbn13,
  type IsbnLookupResponse,
} from "@farabi/shared";
import { formatApiError } from "./api-client";
import { lookupIsbn } from "./reading-api";

/** Waits for the rest of a number that is still being typed. */
const LOOKUP_DELAY_MS = 400;

export interface PersonalBookValues {
  title: string;
  author: string;
  publisher: string;
  publishedYear: string;
  totalPages: string;
}

export type IsbnLookupState =
  | { status: "idle" }
  | { status: "searching" }
  | { status: "done"; result: IsbnLookupResponse }
  | { status: "failed"; message: string };

interface PersonalBookFormOptions {
  isbn: string;
  values: PersonalBookValues;
  /** Entries from before the ISBN was required may be saved without one. */
  isbnRequired: boolean;
}

/** The book details of the add and edit dialogs, filled in from the ISBN. */
export function usePersonalBookForm({
  isbn: savedIsbn,
  values: savedValues,
  isbnRequired,
}: PersonalBookFormOptions) {
  // What the dialog was opened with; a reload behind the dialog must not change it.
  const [saved] = useState({ isbn: savedIsbn, values: savedValues });
  const [isbn, setIsbn] = useState(saved.isbn);
  const [values, setValues] = useState(saved.values);
  const [lookup, setLookup] = useState<IsbnLookupState>({ status: "idle" });
  const [isbnErrorShown, setIsbnErrorShown] = useState(false);
  /** What the form filled in by itself; anything else was typed and is left alone. */
  const filledIn = useRef(saved.values);
  /** The ISBN whose answer is wanted; late answers for another one are dropped. */
  const wantedIsbn = useRef(toIsbn13(saved.isbn));

  const isbn13 = toIsbn13(isbn);

  /** Fills in what was found, or takes back what an earlier search had filled in. */
  const fillIn = (result: IsbnLookupResponse | null) => {
    const next: PersonalBookValues = {
      title: result?.title ?? saved.values.title,
      author: result?.author ?? saved.values.author,
      publisher: result?.publisher ?? saved.values.publisher,
      publishedYear: result?.publishedYear?.toString() ?? saved.values.publishedYear,
      // The reading progress depends on the page count of an existing entry.
      totalPages: saved.values.totalPages || (result?.pageCount?.toString() ?? ""),
    };
    const previous = filledIn.current;
    filledIn.current = next;
    setValues((current) => {
      const pick = (key: keyof PersonalBookValues) =>
        current[key].trim() === "" || current[key] === previous[key]
          ? next[key]
          : current[key];
      return {
        title: pick("title"),
        author: pick("author"),
        publisher: pick("publisher"),
        publishedYear: pick("publishedYear"),
        totalPages: pick("totalPages"),
      };
    });
  };

  const search = async (wanted: string) => {
    wantedIsbn.current = wanted;
    setLookup({ status: "searching" });
    try {
      const result = await lookupIsbn(wanted);
      if (wantedIsbn.current !== wanted) return;
      fillIn(result);
      setLookup({ status: "done", result });
    } catch (err) {
      if (wantedIsbn.current !== wanted) return;
      setLookup({
        status: "failed",
        message: formatApiError(err, "ISBN sorgusu yapılamadı."),
      });
    }
  };

  const changeIsbn = (next: string) => {
    setIsbn(next);
    if (toIsbn13(next) !== wantedIsbn.current) {
      wantedIsbn.current = null;
      setLookup({ status: "idle" });
      // The details of one book must not end up with the ISBN of another.
      fillIn(null);
    }
  };

  useEffect(() => {
    // "978…" with ten characters is most likely an ISBN-13 that is not complete yet.
    const maybeIncomplete = /^97[89].{7}$/.test(normalizeStudentIsbn(isbn));
    if (!isbn13 || isbn13 === wantedIsbn.current || maybeIncomplete) return;
    const timer = setTimeout(() => {
      // The button may have been faster.
      if (wantedIsbn.current !== isbn13) void search(isbn13);
    }, LOOKUP_DELAY_MS);
    return () => clearTimeout(timer);
  });

  const isbnError = (() => {
    if (isbn.trim() === "") return isbnRequired ? ISBN_REQUIRED_MESSAGE : null;
    // Old entries may hold a number that would be refused today.
    if (isbn13 || (saved.isbn !== "" && isbn === saved.isbn)) return null;
    return ISBN_INVALID_MESSAGE;
  })();

  return {
    isbn,
    /** Undefined when it is unchanged. */
    changedIsbn: isbn === saved.isbn ? undefined : isbn13,
    changeIsbn,
    isbnError,
    isbnErrorShown,
    /** Says what is wrong with the ISBN even if it is not complete yet. */
    showIsbnError: () => setIsbnErrorShown(true),
    values,
    changeValue: (key: keyof PersonalBookValues, value: string) =>
      setValues((current) => ({ ...current, [key]: value })),
    lookup,
    /** Searches at once: for the button, Enter and the camera. */
    searchNow: (raw: string) => {
      const wanted = toIsbn13(raw);
      if (wanted) void search(wanted);
    },
  };
}

export type PersonalBookForm = ReturnType<typeof usePersonalBookForm>;

/** The first thing wrong with the details, or null. Only the page count of a library book is ours. */
export function findBookError(
  { values }: PersonalBookForm,
  isCustom = true,
): string | null {
  if (isCustom && !values.title.trim()) return "Kitap başlığı zorunludur.";
  if (isCustom && !values.author.trim()) return "Yazar adı zorunludur.";
  const year = values.publishedYear.trim();
  if (
    isCustom &&
    year &&
    !(Number(year) >= 1450 && Number(year) <= MAX_PUBLICATION_YEAR)
  ) {
    return "Basım yılı dört haneli geçerli bir yıl olmalıdır.";
  }
  const pages = Number(values.totalPages);
  if (!Number.isInteger(pages) || pages < 1 || pages > 20000) {
    return "Toplam sayfa sayısı 1 ile 20000 arasında olmalıdır.";
  }
  return null;
}

/** The details as the API takes them; call it only when findBookError() finds nothing. */
export function toCustomFields({ values }: PersonalBookForm) {
  return {
    customTitle: values.title.trim(),
    customAuthor: values.author.trim(),
    customPublisher: values.publisher.trim() || null,
    customPublishedYear: values.publishedYear.trim()
      ? Number(values.publishedYear)
      : null,
    totalPages: Number(values.totalPages),
  };
}

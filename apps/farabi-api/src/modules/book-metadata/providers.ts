import { MAX_PUBLICATION_YEAR, toIsbn13, type BookMetadataSource } from "@farabi/shared";
import { z } from "zod";

export interface BookMetadata {
  source: Exclude<BookMetadataSource, "school_catalog">;
  title: string;
  author: string | null;
  publisher: string | null;
  publishedYear: number | null;
  pageCount: number | null;
  /** The source has a cover image; see BookMetadataClient.fetchCover(). */
  coverAvailable: boolean;
}

/** One line of text that fits its column, or null if nothing readable is left. */
function cleanText(value: string | undefined, maxLength: number): string | null {
  const text = (value ?? "")
    // Control characters; PostgreSQL refuses NUL altogether.
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    // Half an emoji, which the cut may have left behind; PostgreSQL refuses it as well.
    .replace(/\p{Cs}/gu, "")
    .trim();
  return text || null;
}

/** The year in "2004", "2004-09-30", "September 30, 2004" and the like. */
export function parsePublishedYear(value: string | undefined): number | null {
  const year = Number(/(?:^|\D)(\d{4})(?!\d)/.exec(value ?? "")?.[1]);
  return year >= 1450 && year <= MAX_PUBLICATION_YEAR ? year : null;
}

function parsePageCount(value: number | undefined): number | null {
  return value !== undefined && Number.isInteger(value) && value >= 1 && value <= 20000
    ? value
    : null;
}

// Fields of the wrong type count as missing: the rest of the answer is still useful.
const text = z.string().optional().catch(undefined);
const number = z.number().optional().catch(undefined);

const googleVolumesSchema = z.object({
  items: z
    .array(
      z.object({
        volumeInfo: z.object({
          title: text,
          authors: z.array(z.string()).optional().catch(undefined),
          publisher: text,
          publishedDate: text,
          pageCount: number,
          industryIdentifiers: z
            .array(z.object({ identifier: z.string() }))
            .optional()
            .catch(undefined),
          imageLinks: z.object({ thumbnail: text }).optional().catch(undefined),
        }),
      }),
    )
    .optional(),
});

/** Throws if the answer is not a Google Books volume list. */
export function parseGoogleBooks(json: unknown, isbn13: string): BookMetadata | null {
  // The search is fuzzy, so only a volume that lists this very ISBN counts.
  const volume = googleVolumesSchema
    .parse(json)
    .items?.find((item) =>
      item.volumeInfo.industryIdentifiers?.some(
        ({ identifier }) => toIsbn13(identifier) === isbn13,
      ),
    )?.volumeInfo;
  const title = cleanText(volume?.title, 240);
  if (!volume || !title) {
    return null;
  }
  return {
    source: "google_books",
    title,
    author: cleanText(volume.authors?.join(", "), 160),
    publisher: cleanText(volume.publisher, 255),
    publishedYear: parsePublishedYear(volume.publishedDate),
    pageCount: parsePageCount(volume.pageCount),
    coverAvailable: Boolean(volume.imageLinks?.thumbnail),
  };
}

const names = z.array(z.object({ name: z.string() })).optional().catch(undefined);

const openLibraryBookSchema = z.object({
  title: text,
  authors: names,
  publishers: names,
  publish_date: text,
  number_of_pages: number,
  cover: z.object({ large: text, medium: text }).optional().catch(undefined),
});

/** Throws if the answer is not an Open Library "data" object. */
export function parseOpenLibrary(json: unknown, isbn13: string): BookMetadata | null {
  const book = z.record(z.string(), openLibraryBookSchema).parse(json)[
    `ISBN:${isbn13}`
  ];
  const title = cleanText(book?.title, 240);
  if (!book || !title) {
    return null;
  }
  return {
    source: "open_library",
    title,
    author: cleanText(book.authors?.map(({ name }) => name).join(", "), 160),
    publisher: cleanText(book.publishers?.[0]?.name, 255),
    publishedYear: parsePublishedYear(book.publish_date),
    pageCount: parsePageCount(book.number_of_pages),
    coverAvailable: Boolean(book.cover?.large ?? book.cover?.medium),
  };
}

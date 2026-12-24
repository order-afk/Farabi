import { MAX_PUBLICATION_YEAR, toIsbn13, type BookMetadataSource } from "@farabi/shared";
import { z } from "zod";
import type { CoverCandidate } from "./cover-match";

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
        id: text,
        volumeInfo: z.object({
          title: text,
          subtitle: text,
          language: text,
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

type GoogleVolume = NonNullable<z.infer<typeof googleVolumesSchema>["items"]>[number];

const hasIsbn = (volume: GoogleVolume, isbn13: string) =>
  volume.volumeInfo.industryIdentifiers?.some(
    ({ identifier }) => toIsbn13(identifier) === isbn13,
  );

/** Throws if the answer is not a Google Books volume list. */
export function parseGoogleBooks(json: unknown, isbn13: string): BookMetadata | null {
  // The search is fuzzy, so only a volume that lists this very ISBN counts.
  const volume = googleVolumesSchema
    .parse(json)
    .items?.find((item) => hasIsbn(item, isbn13))?.volumeInfo;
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

/** The volumes that have a cover image; with an ISBN, only those of that very edition. */
export function parseGoogleCovers(json: unknown, isbn13?: string): CoverCandidate[] {
  return (googleVolumesSchema.parse(json).items ?? []).flatMap((volume) => {
    const { id, volumeInfo: info } = volume;
    // The id becomes part of an address, the image's own address is never used.
    if (!id || !/^[\w-]{1,40}$/.test(id) || !info.title || !info.imageLinks?.thumbnail) {
      return [];
    }
    if (isbn13 && !hasIsbn(volume, isbn13)) {
      return [];
    }
    return {
      cover: { source: "google_books", id },
      title: info.title,
      subtitle: info.subtitle ?? null,
      authors: (info.authors ?? []).map((name) => ({ name, alsoKnownAs: [] })),
      publishers: info.publisher ? [info.publisher] : [],
      languages: info.language ? [info.language] : [],
    };
  });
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

/** The id of the cover in an Open Library "data" object, or null. */
export function parseOpenLibraryCoverId(json: unknown, isbn13: string): string | null {
  const cover = z.record(z.string(), openLibraryBookSchema).parse(json)[
    `ISBN:${isbn13}`
  ]?.cover;
  return /\/b\/id\/(\d{1,12})-[LM]\.jpg$/.exec(cover?.large ?? cover?.medium ?? "")?.[1] ?? null;
}

const texts = z.array(z.string()).optional().catch(undefined);

const openLibrarySearchSchema = z.object({
  docs: z.array(
    z.object({
      author_name: texts,
      author_alternative_name: texts,
      editions: z
        .object({
          docs: z.array(
            z.object({
              title: text,
              subtitle: text,
              cover_i: number,
              publisher: texts,
              language: texts,
            }),
          ),
        })
        .optional()
        .catch(undefined),
    }),
  ),
});

/**
 * The editions that have a cover image. The cover of the work itself is left out: for a
 * translation it usually shows the book in another language.
 */
export function parseOpenLibrarySearch(json: unknown): CoverCandidate[] {
  return openLibrarySearchSchema.parse(json).docs.flatMap((work) => {
    const known = work.author_name ?? [];
    // The other spellings are not listed per author, so they help only if there is one.
    const alsoKnownAs = known.length === 1 ? (work.author_alternative_name ?? []) : [];
    return (work.editions?.docs ?? []).flatMap((edition) =>
      edition.title && Number.isInteger(edition.cover_i) && edition.cover_i! > 0
        ? {
            cover: { source: "open_library" as const, id: String(edition.cover_i) },
            title: edition.title,
            subtitle: edition.subtitle ?? null,
            authors: known.map((name) => ({ name, alsoKnownAs })),
            publishers: edition.publisher ?? [],
            languages: edition.language ?? [],
          }
        : [],
    );
  });
}

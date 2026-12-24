import { MATERIAL_COVER_MAX_BYTES, type CoverSource } from "@farabi/shared";
import { AppError } from "../../errors";
import {
  validateAndCanonicalizeRasterDataUrl,
  type ValidatedRasterDataUrl,
} from "../../lib/image-data-url";
import {
  createHttpsTransport,
  OutboundRequestError,
  safeGet,
  type HttpTransport,
} from "../../lib/safe-fetch";
import {
  pickCoverMatches,
  type CoverCandidate,
  type CoverRef,
  type WantedBook,
} from "./cover-match";
import {
  parseGoogleBooks,
  parseGoogleCovers,
  parseOpenLibrary,
  parseOpenLibraryCoverId,
  parseOpenLibrarySearch,
  type BookMetadata,
} from "./providers";

/** The student waits for this, so both sources together get no more than TOTAL. */
const LOOKUP_TOTAL_MS = 4500;
const GOOGLE_MS = 2500;
/** For each request on the way to a cover. */
const COVER_MS = 8000;
/** If the best match has no usable image, the next one may. */
const COVERS_PER_SOURCE = 2;
const QUERY_MAX_LENGTH = 200;
const METADATA_MAX_BYTES = 256 * 1024;

/** The same for every school, so the sources learn nothing about who asks. */
const USER_AGENT = "FarabiLibrary (school library software)";

export type MetadataResult =
  | { status: "found"; metadata: BookMetadata }
  /** Every source answered, and none knows the book. */
  | { status: "not_found" }
  /** At least one source could not be asked, so asking again later may help. */
  | { status: "unavailable" };

export type CoverResult =
  | { status: "found"; image: ValidatedRasterDataUrl; source: CoverSource }
  /** Every source answered, and none has a cover that certainly belongs to the book. */
  | { status: "not_found" }
  /** There is an image, but it is too large or not a picture we accept. */
  | { status: "unusable" }
  /** At least one source could not be asked: no connection, or it refuses for now. */
  | { status: "unavailable"; reason: "offline" | "rate_limited" };

/** Book data from the internet. Only an ISBN, or a title with its author, ever leaves the server. */
export interface BookMetadataClient {
  /** False: never connects to the internet. */
  readonly online: boolean;
  fetchMetadata(isbn13: string): Promise<MetadataResult>;
  /** The cover of exactly this edition. */
  fetchCover(isbn13: string): Promise<CoverResult>;
  /** The cover of an edition of this book, if there is no doubt that it is this book. */
  findCover(book: WantedBook): Promise<CoverResult>;
}

/** The source answered, but not with 200. */
class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

export interface BookMetadataClientOptions {
  /** False: never connects to the internet. */
  online: boolean;
  /** Without a key Google refuses every request (daily quota 0), and Open Library answers alone. */
  googleApiKey?: string;
  transport?: HttpTransport;
  lookupTimeoutMs?: number;
}

/** Open Library resets a part of all connections, so one failure says nothing yet. */
async function patiently<T>(ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
  try {
    return await ask(AbortSignal.timeout(COVER_MS));
  } catch (err) {
    if (!(err instanceof OutboundRequestError) || err.reason !== "network") {
      throw err;
    }
    return ask(AbortSignal.timeout(COVER_MS));
  }
}

/** Open Library keeps its images at the Internet Archive and redirects there. */
const isOpenLibraryCoverHost = (hostname: string) =>
  hostname === "covers.openlibrary.org" ||
  hostname === "archive.org" ||
  hostname.endsWith(".archive.org");
const isGoogleCoverHost = (hostname: string) =>
  hostname === "books.google.com" || hostname === "books.googleusercontent.com";

/** Too many requests (Open Library says 403), or the source has a problem of its own. */
const isRefusedForNow = (status: number) =>
  status === 403 || status === 429 || status >= 500;

export function createBookMetadataClient({
  online,
  googleApiKey,
  transport = createHttpsTransport(),
  lookupTimeoutMs = LOOKUP_TOTAL_MS,
}: BookMetadataClientOptions): BookMetadataClient {
  const getJson = async (
    host: string,
    pathAndQuery: string,
    signal: AbortSignal,
    headers: Record<string, string> = {},
  ): Promise<unknown> => {
    const response = await safeGet(transport, `https://${host}${pathAndQuery}`, {
      isAllowedHost: (hostname) => hostname === host,
      headers: { accept: "application/json", "user-agent": USER_AGENT, ...headers },
      maxBytes: METADATA_MAX_BYTES,
      signal,
    });
    if (response.status !== 200) {
      throw new HttpStatusError(response.status);
    }
    return JSON.parse(response.body.toString("utf8"));
  };

  const searchGoogle = (q: string, signal: AbortSignal) => {
    const query = new URLSearchParams({
      q,
      // Google otherwise guesses it from the IP and refuses when it cannot.
      country: "TR",
      maxResults: "5",
      fields:
        "items(id,volumeInfo(title,subtitle,authors,publisher,publishedDate,pageCount,language,industryIdentifiers,imageLinks/thumbnail))",
    });
    return getJson(
      "www.googleapis.com",
      `/books/v1/volumes?${query}`,
      signal,
      // Not in the URL, which proxies write to their logs.
      googleApiKey ? { "x-goog-api-key": googleApiKey } : {},
    );
  };
  const askGoogle = async (isbn13: string, signal: AbortSignal) =>
    parseGoogleBooks(await searchGoogle(`isbn:${isbn13}`, signal), isbn13);

  const getOpenLibraryBook = (isbn13: string, signal: AbortSignal) =>
    getJson(
      "openlibrary.org",
      `/api/books?bibkeys=ISBN:${isbn13}&format=json&jscmd=data`,
      signal,
    );
  const askOpenLibrary = async (isbn13: string, signal: AbortSignal) =>
    parseOpenLibrary(await getOpenLibraryBook(isbn13, signal), isbn13);

  const searchOpenLibrary = async (
    { title, author }: WantedBook,
    signal: AbortSignal,
  ) => {
    const query = new URLSearchParams({
      title: title.slice(0, QUERY_MAX_LENGTH),
      author: author.slice(0, QUERY_MAX_LENGTH),
      // Which edition of a work to show first.
      lang: "tr",
      limit: "10",
      fields:
        // Without "key" the answer has no editions.
        "key,author_name,author_alternative_name,editions,editions.title,editions.subtitle,editions.cover_i,editions.publisher,editions.language",
    });
    return parseOpenLibrarySearch(
      await getJson("openlibrary.org", `/search.json?${query}`, signal),
    );
  };

  const downloadCover = async (
    cover: CoverRef,
  ): Promise<ValidatedRasterDataUrl | "missing" | "unusable"> => {
    let failure: "missing" | "unusable" = "missing";
    // By the id of the image: by ISBN, Open Library allows only 100 covers in five minutes.
    // The large image may be over the size limit; the medium one then fits.
    const urls =
      cover.source === "open_library"
        ? ["L", "M"].map(
            (size) =>
              `https://covers.openlibrary.org/b/id/${cover.id}-${size}.jpg?default=false`,
          )
        : [
            `https://books.google.com/books/content?id=${cover.id}&printsec=frontcover&img=1&zoom=1&source=gbs_api`,
          ];
    for (const url of urls) {
      try {
        const response = await patiently((signal) =>
          safeGet(transport, url, {
          isAllowedHost:
            cover.source === "open_library" ? isOpenLibraryCoverHost : isGoogleCoverHost,
          maxRedirects: 3,
          headers: {
            accept: "image/jpeg, image/png, image/webp",
            "user-agent": USER_AGENT,
          },
          maxBytes: MATERIAL_COVER_MAX_BYTES,
          signal,
        }),
        );
        if (response.status === 200) {
          const mime = ["image/png", "image/webp"].includes(response.contentType)
            ? response.contentType
            : "image/jpeg";
          return validateAndCanonicalizeRasterDataUrl(
            `data:${mime};base64,${response.body.toString("base64")}`,
            MATERIAL_COVER_MAX_BYTES,
          );
        }
        if (isRefusedForNow(response.status)) {
          throw new HttpStatusError(response.status);
        }
      } catch (err) {
        const unusable =
          err instanceof AppError ||
          (err instanceof OutboundRequestError && err.reason !== "network");
        if (!unusable) throw err;
        failure = "unusable";
      }
    }
    return failure;
  };

  /** Without a key Google always refuses, which would look like a source that is down. */
  const withGoogleKey = <T>(source: T): T[] => (googleApiKey ? [source] : []);
  const coversOf = (candidates: CoverCandidate[]) => candidates.map(({ cover }) => cover);

  /** Asks one source after the other until one has a usable cover. */
  const firstCover = async (
    sources: Array<() => Promise<CoverRef[]>>,
  ): Promise<CoverResult> => {
    let result: CoverResult = { status: "not_found" };
    for (const findCovers of sources) {
      try {
        for (const cover of (await findCovers()).slice(0, COVERS_PER_SOURCE)) {
          const image = await downloadCover(cover);
          if (typeof image === "object") {
            return { status: "found", image, source: cover.source };
          }
          if (image === "unusable" && result.status === "not_found") {
            result = { status: "unusable" };
          }
        }
      } catch (err) {
        if (err instanceof HttpStatusError && !isRefusedForNow(err.status)) {
          continue;
        }
        if (err instanceof OutboundRequestError && err.reason !== "network") {
          // It answered, with something that we do not take. It will do so again.
          if (result.status === "not_found") result = { status: "unusable" };
          continue;
        }
        // Asking again later may help, so this outweighs what the other source says.
        result = {
          status: "unavailable",
          // A page that is no JSON is usually the sign-in page of the school's network.
          reason: err instanceof HttpStatusError ? "rate_limited" : "offline",
        };
      }
    }
    return result;
  };

  return {
    online,

    async fetchMetadata(isbn13) {
      if (!online) {
        return { status: "unavailable" };
      }
      const deadline = AbortSignal.timeout(lookupTimeoutMs);
      let everyoneAnswered = true;
      for (const [ask, signal] of [
        [askGoogle, AbortSignal.any([deadline, AbortSignal.timeout(GOOGLE_MS)])],
        [askOpenLibrary, deadline],
      ] as const) {
        try {
          const metadata = await ask(isbn13, signal);
          if (metadata) {
            return { status: "found", metadata };
          }
        } catch {
          // Offline, slow, refused or not understood: the next source may do better.
          everyoneAnswered = false;
        }
      }
      return { status: everyoneAnswered ? "not_found" : "unavailable" };
    },

    async fetchCover(isbn13) {
      if (!online) {
        return { status: "unavailable", reason: "offline" };
      }
      return firstCover([
        async () => {
          const id = parseOpenLibraryCoverId(
            await patiently((signal) => getOpenLibraryBook(isbn13, signal)),
            isbn13,
          );
          return id ? [{ source: "open_library", id }] : [];
        },
        ...withGoogleKey(async () =>
          coversOf(
            parseGoogleCovers(
              await patiently((signal) => searchGoogle(`isbn:${isbn13}`, signal)),
              isbn13,
            ),
          ),
        ),
      ]);
    },

    async findCover(book) {
      if (!online) {
        return { status: "unavailable", reason: "offline" };
      }
      return firstCover([
        async () =>
          pickCoverMatches(
            book,
            await patiently((signal) => searchOpenLibrary(book, signal)),
          ),
        ...withGoogleKey(async () => {
          // Quotes would end the phrase early.
          const phrase = (text: string) =>
            `"${text.replace(/"/g, " ").slice(0, QUERY_MAX_LENGTH)}"`;
          return pickCoverMatches(
            book,
            parseGoogleCovers(
              await patiently((signal) =>
                searchGoogle(
                  `intitle:${phrase(book.title)} inauthor:${phrase(book.author)}`,
                  signal,
                ),
              ),
            ),
          );
        }),
      ]);
    },
  };
}

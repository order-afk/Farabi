import { MATERIAL_COVER_MAX_BYTES } from "@farabi/shared";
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
import { parseGoogleBooks, parseOpenLibrary, type BookMetadata } from "./providers";

/** The student waits for this, so both sources together get no more than TOTAL. */
const LOOKUP_TOTAL_MS = 4500;
const GOOGLE_MS = 2500;
const COVER_MS = 8000;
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
  | { status: "found"; image: ValidatedRasterDataUrl }
  | { status: "not_found" }
  /** There is an image, but it is too large or not a picture we accept. */
  | { status: "unusable" }
  | { status: "unavailable" };

/** Book data from the internet. Nothing but the ISBN ever leaves the server. */
export interface BookMetadataClient {
  fetchMetadata(isbn13: string): Promise<MetadataResult>;
  fetchCover(isbn: string): Promise<CoverResult>;
}

export interface BookMetadataClientOptions {
  /** False: never connects to the internet. */
  online: boolean;
  /** Without a key Google refuses every request (daily quota 0), and Open Library answers alone. */
  googleApiKey?: string;
  transport?: HttpTransport;
  lookupTimeoutMs?: number;
}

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
      throw new Error(`HTTP ${response.status}`);
    }
    return JSON.parse(response.body.toString("utf8"));
  };

  const askGoogle = async (isbn13: string, signal: AbortSignal) => {
    const query = new URLSearchParams({
      q: `isbn:${isbn13}`,
      // Google otherwise guesses it from the IP and refuses when it cannot.
      country: "TR",
      maxResults: "5",
      fields:
        "items/volumeInfo(title,authors,publisher,publishedDate,pageCount,industryIdentifiers,imageLinks/thumbnail)",
    });
    return parseGoogleBooks(
      await getJson(
        "www.googleapis.com",
        `/books/v1/volumes?${query}`,
        signal,
        // Not in the URL, which proxies write to their logs.
        googleApiKey ? { "x-goog-api-key": googleApiKey } : {},
      ),
      isbn13,
    );
  };

  const askOpenLibrary = async (isbn13: string, signal: AbortSignal) =>
    parseOpenLibrary(
      await getJson(
        "openlibrary.org",
        `/api/books?bibkeys=ISBN:${isbn13}&format=json&jscmd=data`,
        signal,
      ),
      isbn13,
    );

  return {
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

    async fetchCover(isbn) {
      if (!online) {
        return { status: "unavailable" };
      }
      let sawNotFound = false;
      // The large image may be over the size limit; the medium one then fits.
      for (const size of ["L", "M"]) {
        try {
          const response = await safeGet(
            transport,
            `https://covers.openlibrary.org/b/isbn/${encodeURIComponent(isbn)}-${size}.jpg?default=false`,
            {
              // Open Library keeps its images at the Internet Archive and redirects there.
              isAllowedHost: (hostname) =>
                hostname === "covers.openlibrary.org" ||
                hostname === "archive.org" ||
                hostname.endsWith(".archive.org"),
              maxRedirects: 3,
              headers: {
                accept: "image/jpeg, image/png, image/webp",
                "user-agent": USER_AGENT,
              },
              maxBytes: MATERIAL_COVER_MAX_BYTES,
              signal: AbortSignal.timeout(COVER_MS),
            },
          );
          if (response.status === 404) {
            sawNotFound = true;
          } else if (response.status === 200) {
            const mime = ["image/png", "image/webp"].includes(response.contentType)
              ? response.contentType
              : "image/jpeg";
            return {
              status: "found",
              image: validateAndCanonicalizeRasterDataUrl(
                `data:${mime};base64,${response.body.toString("base64")}`,
                MATERIAL_COVER_MAX_BYTES,
              ),
            };
          }
        } catch (err) {
          if (err instanceof OutboundRequestError && err.reason === "network") {
            return { status: "unavailable" };
          }
          if (!(err instanceof OutboundRequestError || err instanceof AppError)) {
            throw err;
          }
        }
      }
      return { status: sawNotFound ? "not_found" : "unusable" };
    },
  };
}

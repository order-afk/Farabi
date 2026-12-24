import type { HttpTransport } from "../../lib/safe-fetch";

/** Stands in for Google Books and Open Library in tests. */

type UpstreamReply =
  | {
      status?: number;
      headers?: Record<string, string | undefined>;
      json?: unknown;
      text?: string;
      bytes?: Buffer;
    }
  | "network"
  | "hang";

type ReplyTo = (url: URL) => UpstreamReply | Promise<UpstreamReply>;

interface Upstream {
  google?: UpstreamReply | ReplyTo;
  openLibrary?: UpstreamReply | ReplyTo;
  cover?: ReplyTo;
}

/** `replies` may be changed while a test runs. */
export function fakeUpstream(replies: Upstream) {
  const requests: Array<{ url: URL; headers: Record<string, string> }> = [];
  const transport: HttpTransport = async (url, { headers, signal }) => {
    requests.push({ url, headers });
    const source =
      url.hostname === "www.googleapis.com"
        ? replies.google
        : url.hostname === "openlibrary.org"
          ? replies.openLibrary
          : replies.cover;
    const reply = (typeof source === "function" ? await source(url) : source) ?? "network";
    if (reply === "network") {
      throw new Error("ENOTFOUND");
    }
    if (reply === "hang") {
      return new Promise((_done, fail) => {
        const stop = () => fail(new Error("aborted"));
        if (signal.aborted) stop();
        else signal.addEventListener("abort", stop);
      });
    }
    const body =
      reply.bytes ?? Buffer.from(reply.text ?? JSON.stringify(reply.json ?? null));
    return {
      status: reply.status ?? 200,
      headers: reply.headers ?? {},
      body: (async function* () {
        yield body;
      })(),
      discard: () => undefined,
    };
  };
  return { transport, requests, replies };
}

export function googleBody(isbn: string, volumeInfo: object) {
  return {
    items: [
      {
        id: "sentetik_ID-1",
        volumeInfo: {
          industryIdentifiers: [{ type: "ISBN", identifier: isbn }],
          ...volumeInfo,
        },
      },
    ],
  };
}

export function openLibraryBody(isbn13: string, book: object) {
  return { [`ISBN:${isbn13}`]: book };
}

/** The `cover` field of a book whose image has this id. */
export const openLibraryCover = (id: number) => ({
  large: `https://covers.openlibrary.org/b/id/${id}-L.jpg`,
});

export function openLibrarySearchBody(
  ...books: Array<{ title: string; author: string; coverId?: number; language?: string }>
) {
  return {
    docs: books.map(({ title, author, coverId, language = "tur" }) => ({
      author_name: [author],
      editions: { docs: [{ title, cover_i: coverId, language: [language] }] },
    })),
  };
}

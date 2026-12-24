import { describe, expect, it } from "vitest";
import { createBookMetadataClient } from "./client";
import { parseGoogleBooks, parseOpenLibrary, parsePublishedYear } from "./providers";
import { fakeUpstream, googleBody, openLibraryBody } from "./test-upstream";

const ISBN = "9789750719387";
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

describe("parsePublishedYear", () => {
  it("finds the year in the forms the sources use", () => {
    expect(parsePublishedYear("2004")).toBe(2004);
    expect(parsePublishedYear("2004-09-30")).toBe(2004);
    expect(parsePublishedYear("September 30, 2004")).toBe(2004);
    for (const value of [undefined, "", "Eylül", "0101", "9999", "20041"]) {
      expect(parsePublishedYear(value), String(value)).toBeNull();
    }
  });
});

describe("parseGoogleBooks", () => {
  it("reads the volume that has the ISBN, in either form", () => {
    expect(
      parseGoogleBooks(
        googleBody(ISBN, {
          title: " Kürk  Mantolu\u0000 Madonna ",
          authors: ["Sabahattin Ali", "Sentetik Ortak"],
          publisher: "Sentetik Yayınevi",
          publishedDate: "2019-03",
          pageCount: 160,
          imageLinks: { thumbnail: "http://books.google.com/x" },
        }),
        ISBN,
      ),
    ).toEqual({
      source: "google_books",
      title: "Kürk Mantolu Madonna",
      author: "Sabahattin Ali, Sentetik Ortak",
      publisher: "Sentetik Yayınevi",
      publishedYear: 2019,
      pageCount: 160,
      coverAvailable: true,
    });
    expect(
      parseGoogleBooks(googleBody("0306406152", { title: "Eski" }), "9780306406157"),
    ).toMatchObject({ title: "Eski", author: null, coverAvailable: false });
  });

  it("ignores other books that the fuzzy search returns", () => {
    expect(
      parseGoogleBooks(googleBody("9780306406157", { title: "Başka" }), ISBN),
    ).toBeNull();
    expect(parseGoogleBooks({}, ISBN)).toBeNull();
    expect(parseGoogleBooks(googleBody(ISBN, {}), ISBN)).toBeNull();
  });

  it("treats fields of a wrong type as missing and refuses a wrong document", () => {
    expect(
      parseGoogleBooks(
        googleBody(ISBN, { title: "Kitap", authors: "x", pageCount: 0, publisher: 5 }),
        ISBN,
      ),
    ).toMatchObject({ title: "Kitap", author: null, pageCount: null, publisher: null });
    expect(() => parseGoogleBooks([], ISBN)).toThrow();
  });

  it("cuts text to its column without leaving half a character", () => {
    const title = parseGoogleBooks(
      googleBody(ISBN, { title: `${"a".repeat(239)}📚 son` }),
      ISBN,
    )?.title;
    expect(title).toBe("a".repeat(239));
  });
});

describe("parseOpenLibrary", () => {
  it("reads the book under its ISBN key", () => {
    expect(
      parseOpenLibrary(
        openLibraryBody(ISBN, {
          title: "Kürk Mantolu Madonna",
          authors: [{ url: "x", name: "Sabahattin Ali" }],
          publishers: [{ name: "Sentetik Yayınevi" }],
          publish_date: "Mart 2019",
          number_of_pages: 160,
          cover: { large: "https://covers.openlibrary.org/b/id/1-L.jpg" },
        }),
        ISBN,
      ),
    ).toEqual({
      source: "open_library",
      title: "Kürk Mantolu Madonna",
      author: "Sabahattin Ali",
      publisher: "Sentetik Yayınevi",
      publishedYear: 2019,
      pageCount: 160,
      coverAvailable: true,
    });
    expect(parseOpenLibrary({}, ISBN)).toBeNull();
    expect(() => parseOpenLibrary("x", ISBN)).toThrow();
  });
});

describe("createBookMetadataClient", () => {
  it("asks Google first, sends only the ISBN, and keeps the key out of the URL", async () => {
    const upstream = fakeUpstream({ google: { json: googleBody(ISBN, { title: "A" }) } });
    const client = createBookMetadataClient({
      online: true,
      googleApiKey: "sentetik-anahtar",
      transport: upstream.transport,
    });
    expect(await client.fetchMetadata(ISBN)).toMatchObject({
      status: "found",
      metadata: { source: "google_books", title: "A" },
    });
    expect(upstream.requests).toHaveLength(1);
    const [{ url, headers }] = upstream.requests as [(typeof upstream.requests)[0]];
    expect(url.searchParams.get("q")).toBe(`isbn:${ISBN}`);
    expect(url.href).not.toContain("sentetik-anahtar");
    expect(Object.keys(headers).sort()).toEqual([
      "accept",
      "accept-encoding",
      "user-agent",
      "x-goog-api-key",
    ]);
  });

  it.each([
    ["does not know the book", { json: {} }],
    ["is out of quota", { status: 429 }],
    ["redirects", { status: 302, headers: { location: "https://openlibrary.org/" } }],
    ["sends no JSON", { text: "<html>" }],
    ["sends too much", { text: `"${"x".repeat(300_000)}"` }],
    ["cannot be reached", "network"],
  ] as const)("falls back to Open Library when Google %s", async (_name, google) => {
    const upstream = fakeUpstream({
      google,
      openLibrary: { json: openLibraryBody(ISBN, { title: "B" }) },
    });
    const client = createBookMetadataClient({
      online: true,
      transport: upstream.transport,
    });
    expect(await client.fetchMetadata(ISBN)).toMatchObject({
      status: "found",
      metadata: { source: "open_library", title: "B" },
    });
  });

  it("tells a book that nobody knows from sources that did not answer", async () => {
    const ask = (google: object | "network", online = true) => {
      const upstream = fakeUpstream({ google, openLibrary: { json: {} } });
      return createBookMetadataClient({ online, transport: upstream.transport })
        .fetchMetadata(ISBN)
        .then(({ status }) => [status, upstream.requests.length]);
    };
    expect(await ask({ json: {} })).toEqual(["not_found", 2]);
    expect(await ask("network")).toEqual(["unavailable", 2]);
    expect(await ask({ json: {} }, false)).toEqual(["unavailable", 0]);
  });

  it("answers within its time limit when nobody responds", async () => {
    const upstream = fakeUpstream({ google: "hang", openLibrary: "hang" });
    const client = createBookMetadataClient({
      online: true,
      transport: upstream.transport,
      lookupTimeoutMs: 100,
    });
    const started = Date.now();
    expect(await client.fetchMetadata(ISBN)).toEqual({ status: "unavailable" });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("fetches a cover through the Internet Archive, medium when large is too big", async () => {
    const upstream = fakeUpstream({
      cover: (url) =>
        url.hostname === "covers.openlibrary.org" && url.pathname.endsWith("-L.jpg")
          ? { bytes: Buffer.alloc(200 * 1024) }
          : url.hostname === "covers.openlibrary.org"
            ? { status: 302, headers: { location: "https://ia800.us.archive.org/m" } }
            : { bytes: PNG, headers: { "content-type": "image/png" } },
    });
    const client = createBookMetadataClient({
      online: true,
      transport: upstream.transport,
    });
    expect(await client.fetchCover(ISBN)).toMatchObject({
      status: "found",
      image: { mime: "image/png", byteLength: PNG.length },
    });
  });

  it.each([
    ["not_found", { status: 404 }],
    ["unusable", { bytes: Buffer.from("<svg>") }],
    ["unusable", { status: 302, headers: { location: "https://192.168.1.1/x.jpg" } }],
    ["unavailable", "network"],
  ] as const)("reports a cover as %s", async (status, reply) => {
    const upstream = fakeUpstream({ cover: () => reply });
    const client = createBookMetadataClient({
      online: true,
      transport: upstream.transport,
    });
    expect(await client.fetchCover(ISBN)).toEqual({ status });
    expect(upstream.requests.map(({ url }) => url.hostname)).not.toContain("192.168.1.1");
  });
});

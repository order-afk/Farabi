import { createBookMetadataClient } from "./modules/book-metadata/client";
import {
  fakeUpstream,
  openLibrarySearchBody,
} from "./modules/book-metadata/test-upstream";
import { startServer } from "./start-server";

/**
 * The real server, except that Google Books and Open Library are played by this file. Open Library
 * knows every book whose title starts with "Kapaklı Klasik", and nothing else.
 */

/** A picture 60 pixels wide and 90 high. */
const COVER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAADwAAABaCAIAAABrM6JiAAAAXklEQVR42u3OAQkAAAgDsCcxmEmMbwtBGCzAUj3vRFpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlpaWlr62gJDJseeP+x/AgAAAABJRU5ErkJggg==",
  "base64",
);

const upstream = fakeUpstream({
  google: { status: 429 },
  openLibrary: (url) => {
    const title = url.searchParams.get("title") ?? "";
    return {
      json: title.startsWith("Kapaklı Klasik")
        ? openLibrarySearchBody({
            title,
            author: url.searchParams.get("author") ?? "",
            coverId: 1,
          })
        : url.pathname === "/search.json"
          ? { docs: [] }
          : {},
    };
  },
  cover: () => ({ bytes: COVER, headers: { "content-type": "image/png" } }),
});

startServer({
  bookMetadata: createBookMetadataClient({ online: true, transport: upstream.transport }),
  coverWorker: { timing: { betweenBooksMs: 600 } },
}).catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

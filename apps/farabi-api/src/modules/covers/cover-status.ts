import { toIsbn13 } from "@farabi/shared";
import type { schoolMaterials } from "../../db/index";

type CoverColumns = Partial<typeof schoolMaterials.$inferInsert>;

/** Staff uploaded or removed the cover: the server leaves the title alone from now on. */
export const COVER_CHOSEN_BY_STAFF = {
  coverStatus: "manual",
  coverSource: null,
  coverNextAttemptAt: null,
} satisfies CoverColumns;

/**
 * For a title that is new or whose ISBN, title or author changed: what was found out about its cover
 * no longer counts. With an ISBN the server looks for it at once, without one a backfill job does.
 */
export function coverSearchFor(isbn: string | null | undefined): CoverColumns {
  return {
    coverStatus: "pending",
    coverAttempts: 0,
    coverNextAttemptAt: isbn && toIsbn13(isbn) ? new Date() : null,
  };
}

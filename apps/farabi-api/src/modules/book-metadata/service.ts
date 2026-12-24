import { and, eq, isNull, sql } from "drizzle-orm";
import { isbn13ToIsbn10 } from "@farabi/shared";
import {
  catalogRecords,
  isbnMetadataCache,
  schoolMaterials,
  type FarabiDatabase,
} from "../../db/index";
import type { BookMetadataClient, MetadataResult } from "./client";

/** SQL condition: the catalog record has this ISBN, in its ISBN-10 or ISBN-13 form. */
export function catalogIsbnMatches(isbn13: string) {
  const isbn10 = isbn13ToIsbn10(isbn13);
  return sql`upper(replace(replace(${catalogRecords.isbn}, '-', ''), ' ', '')) in (${isbn13}, ${isbn10 ?? isbn13})`;
}

/** Looks in the local cache, then online; what is found online is kept for next time. */
export async function findBookMetadata(
  db: FarabiDatabase,
  client: BookMetadataClient,
  isbn13: string,
): Promise<MetadataResult> {
  const [cached] = await db
    .select()
    .from(isbnMetadataCache)
    .where(eq(isbnMetadataCache.isbn13, isbn13));
  if (cached) {
    return { status: "found", metadata: cached };
  }
  const result = await client.fetchMetadata(isbn13);
  if (result.status === "found") {
    await db
      .insert(isbnMetadataCache)
      .values({ isbn13, ...result.metadata })
      .onConflictDoNothing();
  }
  return result;
}

/** Whether the school's catalog or an earlier online lookup knows the book. Never goes online. */
export async function isKnownIsbn(
  db: Pick<FarabiDatabase, "select">,
  schoolId: string,
  isbn13: string,
): Promise<boolean> {
  const [cached] = await db
    .select({ isbn13: isbnMetadataCache.isbn13 })
    .from(isbnMetadataCache)
    .where(eq(isbnMetadataCache.isbn13, isbn13));
  if (cached) {
    return true;
  }
  const [inCatalog] = await db
    .select({ id: schoolMaterials.id })
    .from(schoolMaterials)
    .innerJoin(catalogRecords, eq(catalogRecords.id, schoolMaterials.catalogRecordId))
    .where(
      and(
        eq(schoolMaterials.schoolId, schoolId),
        isNull(schoolMaterials.deletedAt),
        catalogIsbnMatches(isbn13),
      ),
    )
    .limit(1);
  return inCatalog !== undefined;
}

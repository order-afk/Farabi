import { and, eq, isNull, sql } from "drizzle-orm";
import type { IsbnLookupResponse } from "@farabi/shared";
import {
  catalogRecords,
  copies,
  schoolMaterials,
  type FarabiDatabase,
} from "../../db/index";
import type { BookMetadataClient } from "../book-metadata/client";
import { catalogIsbnMatches, findBookMetadata } from "../book-metadata/service";
import { coverFields } from "../inventory-helpers";
import type { ReadingActor } from "./service";

/**
 * What is known about an ISBN: first from the actor's own school, then from earlier online
 * lookups, then online. A book nobody knows is an answer as well, not an error.
 */
export async function lookupIsbn(
  db: FarabiDatabase,
  client: BookMetadataClient,
  actor: ReadingActor,
  isbn13: string,
): Promise<IsbnLookupResponse> {
  const [material] = await db
    .select({
      id: schoolMaterials.id,
      title: catalogRecords.title,
      author: catalogRecords.author,
      publisher: catalogRecords.publisher,
      publishedYear: catalogRecords.publicationYear,
      deweyCode: catalogRecords.deweyCode,
      materialType: catalogRecords.materialType,
      pageCount: catalogRecords.pageCount,
      coverVersion: schoolMaterials.coverVersion,
      totalCopies: sql<number>`count(${copies.id})::int`,
      availableCopies: sql<number>`count(*) filter (where ${copies.loanStatus} = 'available')::int`,
    })
    .from(schoolMaterials)
    .innerJoin(catalogRecords, eq(catalogRecords.id, schoolMaterials.catalogRecordId))
    .leftJoin(
      copies,
      and(
        eq(copies.schoolId, schoolMaterials.schoolId),
        eq(copies.schoolMaterialId, schoolMaterials.id),
        isNull(copies.deletedAt),
      ),
    )
    .where(
      and(
        eq(schoolMaterials.schoolId, actor.schoolId),
        isNull(schoolMaterials.deletedAt),
        catalogIsbnMatches(isbn13),
      ),
    )
    .groupBy(schoolMaterials.id, catalogRecords.id)
    .limit(1);

  if (material) {
    const { publisher, publishedYear, coverVersion, ...matched } = material;
    const cover = coverFields(coverVersion);
    return {
      isbn: isbn13,
      found: true,
      source: "school_catalog",
      title: matched.title,
      author: matched.author,
      publisher,
      publishedYear,
      pageCount: matched.pageCount,
      coverAvailable: cover.hasCover,
      offlineOrNotFound: false,
      matchedMaterial: { ...matched, ...cover },
    };
  }

  const result = await findBookMetadata(db, client, isbn13);
  if (result.status !== "found") {
    return {
      isbn: isbn13,
      found: false,
      source: null,
      title: null,
      author: null,
      publisher: null,
      publishedYear: null,
      pageCount: null,
      coverAvailable: false,
      offlineOrNotFound: true,
      matchedMaterial: null,
    };
  }
  const { source, title, author, publisher, publishedYear, pageCount, coverAvailable } =
    result.metadata;
  return {
    isbn: isbn13,
    found: true,
    source,
    title,
    author,
    publisher,
    publishedYear,
    pageCount,
    coverAvailable,
    offlineOrNotFound: false,
    matchedMaterial: null,
  };
}

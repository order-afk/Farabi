import type { MaterialCoverResponse } from "@farabi/shared";

type CoverInfo = Pick<MaterialCoverResponse, "hasCover" | "coverVersion">;

/** Where a title's cover image is, or null if it has none. The version makes a replaced cover a new URL. */
export function coverUrl(path: string, cover: CoverInfo): string | null {
  if (!cover.hasCover || !cover.coverVersion) return null;
  return `${path}/cover?v=${encodeURIComponent(cover.coverVersion)}`;
}

export function materialCoverUrl(
  materialId: string | null,
  cover: CoverInfo,
): string | null {
  if (!materialId) return null;
  return coverUrl(`/api/v1/materials/${encodeURIComponent(materialId)}`, cover);
}

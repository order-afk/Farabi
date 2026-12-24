import {
  coverBackfillResponseSchema,
  type CoverBackfillAction,
  type CoverBackfillResponse,
  barcodeLookupResponseSchema,
  batchCreateShelvesResponseSchema,
  copyDetailDtoSchema,
  libraryUnitDtoSchema,
  libraryUnitsListResponseSchema,
  materialCoverResponseSchema,
  materialDetailDtoSchema,
  materialSummaryDtoSchema,
  paginatedCatalogResponseSchema,
  paginatedCopiesResponseSchema,
  shelfBulkResponseSchema,
  shelfLocationDtoSchema,
  shelfLocationsListResponseSchema,
  type BarcodeLookupResponse,
  type BatchCreateShelvesGridInput,
  type BatchCreateShelvesResponse,
  type CopyDetailDto,
  type CreateCopyInput,
  type CreateLibraryUnitInput,
  type CreateMaterialInput,
  type CreateShelfLocationInput,
  type LibraryUnitDto,
  type LibraryUnitsListResponse,
  type MaterialCoverResponse,
  type MaterialDetailDto,
  type MaterialSummaryDto,
  type PaginatedCatalogResponse,
  type PaginatedCopiesResponse,
  type ShelfBulkRequest,
  type ShelfBulkResponse,
  type ShelfLocationDto,
  type ShelfLocationsListResponse,
  type UpdateCopyInput,
  type UpdateLibraryUnitInput,
  type UpdateMaterialInput,
  type UpdateShelfLocationInput,
} from "@farabi/shared";
import {
  ApiClientError,
  authorizedFetch,
  extractError,
  requestJson,
  toQueryString,
} from "./api-client";

export { ApiClientError };

// ============================================================================
// Units
// ============================================================================

export function listUnits(): Promise<LibraryUnitsListResponse> {
  return requestJson(
    "/api/v1/units",
    libraryUnitsListResponseSchema,
    "Kütüphane birimleri yüklenemedi.",
  );
}

export function createUnit(
  input: CreateLibraryUnitInput,
): Promise<LibraryUnitDto> {
  return requestJson(
    "/api/v1/units",
    libraryUnitDtoSchema,
    "Kütüphane birimi oluşturulamadı.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function updateUnit(
  id: string,
  input: UpdateLibraryUnitInput,
): Promise<LibraryUnitDto> {
  return requestJson(
    `/api/v1/units/${encodeURIComponent(id)}`,
    libraryUnitDtoSchema,
    "Kütüphane birimi güncellenemedi.",
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

// ============================================================================
// Catalog & Materials
// ============================================================================

export function searchCatalog(params: {
  page?: number;
  limit?: number;
  q?: string;
  materialType?: string;
  deweyCode?: string;
}): Promise<PaginatedCatalogResponse> {
  const qs = toQueryString(params);
  return requestJson(
    `/api/v1/catalog${qs}`,
    paginatedCatalogResponseSchema,
    "Katalog listesi yüklenemedi.",
  );
}

export function getMaterialDetail(id: string): Promise<MaterialDetailDto> {
  return requestJson(
    `/api/v1/materials/${encodeURIComponent(id)}`,
    materialDetailDtoSchema,
    "Materyal detayları yüklenemedi.",
  );
}

export function createMaterial(
  input: CreateMaterialInput,
): Promise<MaterialSummaryDto> {
  return requestJson(
    "/api/v1/materials",
    materialSummaryDtoSchema,
    "Yeni materyal oluşturulamadı.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function updateMaterial(
  id: string,
  input: UpdateMaterialInput,
): Promise<MaterialSummaryDto> {
  return requestJson(
    `/api/v1/materials/${encodeURIComponent(id)}`,
    materialSummaryDtoSchema,
    "Materyal güncellenemedi.",
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export async function deleteMaterial(id: string): Promise<void> {
  const res = await authorizedFetch(
    `/api/v1/materials/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    throw await extractError(res, "Materyal silinemedi.");
  }
}

export function uploadMaterialCover(
  materialId: string,
  dataUrl: string,
): Promise<MaterialCoverResponse> {
  return requestJson(
    `/api/v1/inventory/materials/${encodeURIComponent(materialId)}/cover`,
    materialCoverResponseSchema,
    "Kitap kapağı yüklenemedi.",
    {
      method: "PUT",
      body: JSON.stringify({ dataUrl }),
    },
  );
}

export function deleteMaterialCover(
  materialId: string,
): Promise<MaterialCoverResponse> {
  return requestJson(
    `/api/v1/inventory/materials/${encodeURIComponent(materialId)}/cover`,
    materialCoverResponseSchema,
    "Kitap kapağı kaldırılamadı.",
    {
      method: "DELETE",
    },
  );
}

export function fetchMaterialCoverByIsbn(
  materialId: string,
): Promise<MaterialCoverResponse> {
  return requestJson(
    `/api/v1/inventory/materials/${encodeURIComponent(materialId)}/cover/fetch-isbn`,
    materialCoverResponseSchema,
    "ISBN üzerinden kapak getirilemedi.",
    {
      method: "POST",
    },
  );
}

const COVER_BACKFILL_PATH = "/api/v1/inventory/cover-backfill";

export function fetchCoverBackfill(): Promise<CoverBackfillResponse> {
  return requestJson(
    COVER_BACKFILL_PATH,
    coverBackfillResponseSchema,
    "Eksik kapakların durumu yüklenemedi.",
    { method: "GET" },
  );
}

export function startCoverBackfill(): Promise<CoverBackfillResponse> {
  return requestJson(
    COVER_BACKFILL_PATH,
    coverBackfillResponseSchema,
    "Kapak tamamlama işlemi başlatılamadı.",
    { method: "POST" },
  );
}

export function changeCoverBackfill(
  action: CoverBackfillAction,
): Promise<CoverBackfillResponse> {
  return requestJson(
    COVER_BACKFILL_PATH,
    coverBackfillResponseSchema,
    "Kapak tamamlama işlemi değiştirilemedi.",
    { method: "PATCH", body: JSON.stringify({ action }) },
  );
}

// ============================================================================
// Physical Copies
// ============================================================================

export function listCopies(params: {
  page?: number;
  limit?: number;
  schoolMaterialId?: string;
  unitId?: string;
  loanStatus?: string;
  condition?: string;
  q?: string;
  includeDeleted?: boolean;
}): Promise<PaginatedCopiesResponse> {
  const qs = toQueryString(params);
  return requestJson(
    `/api/v1/copies${qs}`,
    paginatedCopiesResponseSchema,
    "Nüsha listesi yüklenemedi.",
  );
}

export function createCopy(input: CreateCopyInput): Promise<CopyDetailDto> {
  return requestJson(
    "/api/v1/copies",
    copyDetailDtoSchema,
    "Yeni fiziksel nüsha eklenemedi.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function updateCopy(
  id: string,
  input: UpdateCopyInput,
): Promise<CopyDetailDto> {
  return requestJson(
    `/api/v1/copies/${encodeURIComponent(id)}`,
    copyDetailDtoSchema,
    "Nüsha bilgileri güncellenemedi.",
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export async function deleteCopy(id: string): Promise<void> {
  const res = await authorizedFetch(
    `/api/v1/copies/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  if (!res.ok) {
    throw await extractError(res, "Nüsha pasife alınamadı.");
  }
}

// ============================================================================
// Unified Barcode Lookup
// ============================================================================

export function lookupBarcode(code: string): Promise<BarcodeLookupResponse> {
  return requestJson(
    "/api/v1/barcode/lookup",
    barcodeLookupResponseSchema,
    "Barkod sorgulama başarısız oldu.",
    {
      method: "POST",
      body: JSON.stringify({ code }),
    },
  );
}

// ============================================================================
// Physical Shelves (D&R Grid Coding & QR Stickers)
// ============================================================================

export function listShelves(params?: {
  unitId?: string;
  includeInactive?: boolean;
}): Promise<ShelfLocationsListResponse> {
  const qs = toQueryString({
    unitId: params?.unitId,
    includeInactive: params?.includeInactive ? "true" : undefined,
  });
  return requestJson(
    `/api/v1/inventory/shelves${qs}`,
    shelfLocationsListResponseSchema,
    "Fiziksel raflar yüklenemedi.",
  );
}

export function createShelf(
  input: CreateShelfLocationInput,
): Promise<ShelfLocationDto> {
  return requestJson(
    "/api/v1/inventory/shelves",
    shelfLocationDtoSchema,
    "Raf konumu oluşturulamadı.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function batchCreateShelvesGrid(
  input: BatchCreateShelvesGridInput,
): Promise<BatchCreateShelvesResponse> {
  return requestJson(
    "/api/v1/inventory/shelves/batch-grid",
    batchCreateShelvesResponseSchema,
    "Toplu raf dizisi oluşturulamadı.",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export function updateShelf(
  id: string,
  input: UpdateShelfLocationInput,
): Promise<ShelfLocationDto> {
  return requestJson(
    `/api/v1/inventory/shelves/${encodeURIComponent(id)}`,
    shelfLocationDtoSchema,
    "Raf konumu güncellenemedi.",
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

/** One action for several shelves. Shelves that had to be left alone are in `blocked`. */
export function runShelfBulkAction(
  request: ShelfBulkRequest,
): Promise<ShelfBulkResponse> {
  return requestJson(
    "/api/v1/inventory/shelves/bulk",
    shelfBulkResponseSchema,
    "Toplu raf işlemi tamamlanamadı.",
    {
      method: "POST",
      body: JSON.stringify(request),
    },
  );
}

export async function downloadShelfStickersPdf(params?: {
  unitId?: string;
  baseUrl?: string;
}): Promise<{ blob: Blob; filename: string }> {
  const qs = toQueryString({
    unitId: params?.unitId,
    baseUrl: params?.baseUrl,
  });
  const res = await authorizedFetch(
    `/api/v1/inventory/shelves/stickers-pdf${qs}`,
    {
      method: "GET",
      headers: { Accept: "application/pdf" },
    },
  );
  if (!res.ok) {
    throw await extractError(res, "Raf QR etiket PDF dosyası üretilemedi.");
  }
  const blob = await res.blob();
  const disposition = res.headers.get("Content-Disposition") ?? "";
  const match = /filename="([^"]+)"/i.exec(disposition);
  const filename = match?.[1] ?? "raf-qr-etiketleri.pdf";
  return { blob, filename };
}

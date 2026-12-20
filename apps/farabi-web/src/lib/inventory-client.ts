import {
  barcodeLookupResponseSchema,
  copyDetailDtoSchema,
  libraryUnitDtoSchema,
  libraryUnitsListResponseSchema,
  materialCoverResponseSchema,
  materialDetailDtoSchema,
  materialSummaryDtoSchema,
  paginatedCatalogResponseSchema,
  paginatedCopiesResponseSchema,
  type BarcodeLookupResponse,
  type CopyDetailDto,
  type CreateCopyInput,
  type CreateLibraryUnitInput,
  type CreateMaterialInput,
  type LibraryUnitDto,
  type LibraryUnitsListResponse,
  type MaterialCoverResponse,
  type MaterialDetailDto,
  type MaterialSummaryDto,
  type PaginatedCatalogResponse,
  type PaginatedCopiesResponse,
  type UpdateCopyInput,
  type UpdateLibraryUnitInput,
  type UpdateMaterialInput,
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
  const qs = toQueryString({ code });
  return requestJson(
    `/api/v1/barcode/lookup${qs}`,
    barcodeLookupResponseSchema,
    "Barkod sorgulama başarısız oldu.",
  );
}

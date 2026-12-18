import {
  apiErrorEnvelopeSchema,
  barcodeLookupResponseSchema,
  copyDetailDtoSchema,
  libraryUnitDtoSchema,
  libraryUnitsListResponseSchema,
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
  type MaterialDetailDto,
  type MaterialSummaryDto,
  type PaginatedCatalogResponse,
  type PaginatedCopiesResponse,
  type UpdateCopyInput,
  type UpdateLibraryUnitInput,
  type UpdateMaterialInput,
} from "@farabi/shared";
import { getAccessToken, restoreSession } from "./auth-client";

interface ParseableSchema<T> {
  parse(data: unknown): T;
}

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

async function extractError(
  res: Response,
  fallbackMessage: string,
): Promise<ApiClientError> {
  try {
    const json: unknown = await res.json();
    const parsed = apiErrorEnvelopeSchema.safeParse(json);
    if (parsed.success) {
      return new ApiClientError(
        res.status,
        parsed.data.error.code,
        parsed.data.error.message,
      );
    }
  } catch {
    // Ignore malformed JSON responses and fall back to Turkish message.
  }
  return new ApiClientError(res.status, "REQUEST_FAILED", fallbackMessage);
}

async function authorizedFetch(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const buildHeaders = (): Headers => {
    const headers = new Headers(init.headers);
    const token = getAccessToken();
    if (token) {
      headers.set("authorization", `Bearer ${token}`);
    }
    if (init.body !== undefined && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return headers;
  };

  let res = await fetch(url, {
    ...init,
    credentials: "include",
    headers: buildHeaders(),
  });

  if (res.status === 401) {
    const refreshedUser = await restoreSession();
    if (refreshedUser && getAccessToken()) {
      res = await fetch(url, {
        ...init,
        credentials: "include",
        headers: buildHeaders(),
      });
    }
  }

  return res;
}

async function requestJson<T>(
  url: string,
  schema: ParseableSchema<T>,
  fallbackError: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await authorizedFetch(url, init);
  if (!res.ok) {
    throw await extractError(res, fallbackError);
  }
  const json: unknown = await res.json();
  return schema.parse(json);
}

function toQueryString(
  params: Record<string, string | number | boolean | undefined>,
): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      qs.set(key, String(value));
    }
  }
  const serialized = qs.toString();
  return serialized ? `?${serialized}` : "";
}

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

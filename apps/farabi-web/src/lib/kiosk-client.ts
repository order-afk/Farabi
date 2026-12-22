import {
  kioskOverviewDtoSchema,
  kioskSearchResponseSchema,
  type KioskMaterialItem,
  type KioskOverviewDto,
  type KioskSearchResponse,
} from "@farabi/shared";
import { toQueryString } from "./api-client";
import { coverUrl } from "./cover-url";

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() || "";

export class KioskClientError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = "KioskClientError";
  }
}

export async function fetchKioskOverview(
  schoolCode: string,
): Promise<KioskOverviewDto> {
  const res = await fetch(
    `${API_BASE}/api/v1/kiosk/${encodeURIComponent(schoolCode.trim())}/overview`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
    },
  );
  if (!res.ok) {
    let msg = "Kiosk raf bulucu bu okul için aktif değil.";
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) msg = body.error.message;
    } catch {
      // ignore parse error
    }
    throw new KioskClientError(msg, res.status);
  }
  const data = await res.json();
  return kioskOverviewDtoSchema.parse(data);
}

export async function searchKioskMaterials(
  schoolCode: string,
  params: { q?: string; shelf?: string; limit?: number },
): Promise<KioskSearchResponse> {
  const qs = toQueryString({
    q: params.q?.trim() || undefined,
    shelf: params.shelf?.trim() || undefined,
    limit: params.limit ?? 24,
  });
  const res = await fetch(
    `${API_BASE}/api/v1/kiosk/${encodeURIComponent(schoolCode.trim())}/search${qs}`,
    {
      method: "GET",
      headers: { Accept: "application/json" },
    },
  );
  if (!res.ok) {
    let msg = "Kiosk araması gerçekleştirilemedi.";
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      if (body.error?.message) msg = body.error.message;
    } catch {
      // ignore parse error
    }
    throw new KioskClientError(msg, res.status);
  }
  const data = await res.json();
  return kioskSearchResponseSchema.parse(data);
}

export function kioskCoverUrl(
  schoolCode: string,
  item: KioskMaterialItem,
): string | null {
  return coverUrl(
    `${API_BASE}/api/v1/kiosk/${encodeURIComponent(schoolCode.trim())}/materials/${encodeURIComponent(item.materialId)}`,
    item,
  );
}

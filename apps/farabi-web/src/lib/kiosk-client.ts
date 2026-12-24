import {
  kioskOverviewDtoSchema,
  kioskSearchResponseSchema,
  kioskShelfResponseSchema,
  type KioskOverviewDto,
  type KioskSearchResponse,
  type KioskShelfCopy,
  type KioskShelfResponse,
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

/** Titles of the school that match the text; without a text, the newest ones. */
export async function searchKioskMaterials(
  schoolCode: string,
  params: { q?: string; limit?: number },
): Promise<KioskSearchResponse> {
  return kioskSearchResponseSchema.parse(
    await getKioskSearch(schoolCode, {
      q: params.q?.trim() || undefined,
      limit: params.limit ?? 24,
    }),
  );
}

/** The books that belong on a shelf, apart by whether they are there or lent out. */
export async function fetchKioskShelf(
  schoolCode: string,
  shelfCode: string,
  params: { q?: string } = {},
): Promise<KioskShelfResponse> {
  return kioskShelfResponseSchema.parse(
    await getKioskSearch(schoolCode, {
      shelf: shelfCode,
      q: params.q?.trim() || undefined,
      limit: 48,
    }),
  );
}

async function getKioskSearch(
  schoolCode: string,
  params: { q?: string; shelf?: string; limit: number },
): Promise<unknown> {
  const qs = toQueryString(params);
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
  return res.json();
}

export function kioskCoverUrl(
  schoolCode: string,
  item: Pick<KioskShelfCopy, "materialId" | "hasCover" | "coverVersion">,
): string | null {
  return coverUrl(
    `${API_BASE}/api/v1/kiosk/${encodeURIComponent(schoolCode.trim())}/materials/${encodeURIComponent(item.materialId)}`,
    item,
  );
}

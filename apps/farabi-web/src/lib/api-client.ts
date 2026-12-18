import { apiErrorEnvelopeSchema } from "@farabi/shared";
import { getAccessToken, restoreSession } from "./auth-client";

export interface ParseableSchema<T> {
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

export async function extractError(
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

/**
 * Fetches an authenticated endpoint using the in-memory Bearer token
 * and performs at most one silent refresh retry on 401.
 */
export async function authorizedFetch(
  url: string,
  init: RequestInit = {},
): Promise<Response> {
  const buildHeaders = (): Headers => {
    const headers = new Headers(init.headers);
    const token = getAccessToken();
    if (token) {
      headers.set("authorization", `Bearer ${token}`);
    }
    if (
      init.body !== undefined &&
      !(init.body instanceof FormData) &&
      !headers.has("content-type")
    ) {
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

export async function requestJson<T>(
  url: string,
  schema: ParseableSchema<T>,
  fallbackError: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await authorizedFetch(url, init);
  if (!res.ok) {
    throw await extractError(res, fallbackError);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    throw new ApiClientError(res.status, "INVALID_RESPONSE", fallbackError);
  }
  return schema.parse(json);
}

export function toQueryString(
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

/**
 * Formats an API error with its Turkish message and optional error code.
 */
export function formatApiError(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError) {
    return err.code && err.code !== "REQUEST_FAILED"
      ? `${err.message} (${err.code})`
      : err.message;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

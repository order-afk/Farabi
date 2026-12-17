import {
  apiErrorEnvelopeSchema,
  authResponseSchema,
  type AuthResponse,
  type AuthUser,
  type LoginRequest,
} from "@farabi/shared";

/**
 * Access token is held strictly in JavaScript memory (never localStorage or sessionStorage).
 */
let inMemoryAccessToken: string | null = null;
let inflightRefreshPromise: Promise<AuthUser | null> | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function clearAccessToken(): void {
  inMemoryAccessToken = null;
}

async function parseErrorMessage(
  res: Response,
  fallbackMessage: string,
): Promise<string> {
  try {
    const json: unknown = await res.json();
    const parsed = apiErrorEnvelopeSchema.safeParse(json);
    if (parsed.success) {
      return parsed.data.error.message;
    }
  } catch {
    // Ignore malformed JSON responses and return Turkish fallback message.
  }
  return fallbackMessage;
}

export async function loginWithPassword(
  credentials: LoginRequest,
): Promise<AuthUser> {
  const res = await fetch("/api/v1/auth/login", {
    method: "POST",
    credentials: "include",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(credentials),
  });

  if (!res.ok) {
    const message = await parseErrorMessage(
      res,
      "Giriş işlemi başarısız oldu. Lütfen bilgilerinizi kontrol edin.",
    );
    throw new Error(message);
  }

  const data: AuthResponse = authResponseSchema.parse(await res.json());
  inMemoryAccessToken = data.accessToken;
  return data.user;
}

/**
 * Restores an authenticated session via the HttpOnly refresh cookie.
 * Deduplicates concurrent calls so React StrictMode double-mounts never trigger token reuse detection.
 */
export function restoreSession(): Promise<AuthUser | null> {
  if (inflightRefreshPromise) {
    return inflightRefreshPromise;
  }

  inflightRefreshPromise = (async () => {
    try {
      const res = await fetch("/api/v1/auth/refresh", {
        method: "POST",
        credentials: "include",
      });

      if (!res.ok) {
        inMemoryAccessToken = null;
        return null;
      }

      const data: AuthResponse = authResponseSchema.parse(await res.json());
      inMemoryAccessToken = data.accessToken;
      return data.user;
    } catch {
      inMemoryAccessToken = null;
      return null;
    } finally {
      inflightRefreshPromise = null;
    }
  })();

  return inflightRefreshPromise;
}

export async function logoutSession(): Promise<void> {
  inMemoryAccessToken = null;
  try {
    await fetch("/api/v1/auth/logout", {
      method: "POST",
      credentials: "include",
    });
  } catch {
    // Even if network disconnects, local memory token is already cleared.
  }
}

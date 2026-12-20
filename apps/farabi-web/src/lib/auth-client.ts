import {
  apiErrorEnvelopeSchema,
  authResponseSchema,
  type AuthResponse,
  type AuthUser,
  type ChangePasswordRequest,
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

const REFRESH_LOCK_NAME = "farabi-auth-refresh";
const REFRESH_LOCK_STORAGE_KEY = "farabi_auth_refresh_lock";
const REFRESH_LOCK_TTL_MS = 5_000;
const REFRESH_LOCK_WAIT_MS = 3_000;
const REFRESH_LOCK_POLL_MS = 50;

interface RefreshLockRecord {
  readonly owner: string;
  readonly expiresAt: number;
}

function readRefreshLock(): RefreshLockRecord | null {
  try {
    const raw = window.localStorage.getItem(REFRESH_LOCK_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "owner" in parsed &&
      "expiresAt" in parsed &&
      typeof parsed.owner === "string" &&
      typeof parsed.expiresAt === "number"
    ) {
      return { owner: parsed.owner, expiresAt: parsed.expiresAt };
    }
  } catch {
    // Ignore malformed lock records or storage access errors.
  }
  return null;
}

async function runWithCrossTabRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && "locks" in navigator && navigator.locks) {
    return navigator.locks.request(REFRESH_LOCK_NAME, () => task());
  }

  if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
    return task();
  }

  const owner =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  const deadline = Date.now() + REFRESH_LOCK_WAIT_MS;
  let acquired = false;

  while (Date.now() < deadline) {
    const now = Date.now();
    const existing = readRefreshLock();
    if (!existing || existing.expiresAt <= now) {
      try {
        window.localStorage.setItem(
          REFRESH_LOCK_STORAGE_KEY,
          JSON.stringify({ owner, expiresAt: now + REFRESH_LOCK_TTL_MS }),
        );
        const confirmed = readRefreshLock();
        if (confirmed?.owner === owner) {
          acquired = true;
          break;
        }
      } catch {
        // If localStorage is unavailable/quota-full, proceed without cross-tab lock.
        break;
      }
    }

    await new Promise<void>((resolve) => {
      setTimeout(resolve, REFRESH_LOCK_POLL_MS);
    });
  }

  try {
    return await task();
  } finally {
    if (acquired) {
      try {
        const current = readRefreshLock();
        if (current?.owner === owner) {
          window.localStorage.removeItem(REFRESH_LOCK_STORAGE_KEY);
        }
      } catch {
        // Ignore storage cleanup errors.
      }
    }
  }
}

/**
 * Restores an authenticated session via the HttpOnly refresh cookie.
 * Deduplicates concurrent calls in-tab and serializes across tabs so cookie rotation never triggers reuse detection.
 */
export function restoreSession(): Promise<AuthUser | null> {
  if (inflightRefreshPromise) {
    return inflightRefreshPromise;
  }

  inflightRefreshPromise = runWithCrossTabRefreshLock(async () => {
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
    }
  }).finally(() => {
    inflightRefreshPromise = null;
  });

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

export async function changePassword(
  input: ChangePasswordRequest,
): Promise<AuthUser> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }

  const res = await fetch("/api/v1/auth/change-password", {
    method: "POST",
    credentials: "include",
    headers,
    body: JSON.stringify(input),
  });

  if (!res.ok) {
    const message = await parseErrorMessage(
      res,
      "Parola değiştirme işlemi başarısız oldu.",
    );
    throw new Error(message);
  }

  const data: AuthResponse = authResponseSchema.parse(await res.json());
  inMemoryAccessToken = data.accessToken;
  return data.user;
}

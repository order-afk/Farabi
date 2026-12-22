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

let inflightLogoutPromise: Promise<void> | null = null;

/**
 * Set before every logout request and removed once the server confirms it (or the user signs in again).
 * While it is set the refresh cookie may still be valid, so no session may be restored from it.
 */
const LOGOUT_PENDING_STORAGE_KEY = "farabi_logout_pending";
const LOGOUT_TIMEOUT_MS = 10_000;
let logoutPendingInMemory = false;

export function isLogoutPending(): boolean {
  try {
    return (
      logoutPendingInMemory ||
      window.localStorage.getItem(LOGOUT_PENDING_STORAGE_KEY) !== null
    );
  } catch {
    return logoutPendingInMemory;
  }
}

function setLogoutPending(pending: boolean): void {
  logoutPendingInMemory = pending;
  try {
    if (pending) {
      window.localStorage.setItem(LOGOUT_PENDING_STORAGE_KEY, "1");
    } else {
      window.localStorage.removeItem(LOGOUT_PENDING_STORAGE_KEY);
    }
  } catch {
    // Without storage the in-memory flag still protects this page.
  }
}

/** Calls back when another tab starts logging out: the refresh cookie is shared, so this tab must close too. */
export function onLogoutInOtherTab(callback: () => void): () => void {
  const listener = (event: StorageEvent) => {
    if (event.key === LOGOUT_PENDING_STORAGE_KEY && event.newValue !== null) {
      inMemoryAccessToken = null;
      callback();
    }
  };
  window.addEventListener("storage", listener);
  return () => window.removeEventListener("storage", listener);
}

const sessionExpiredListeners = new Set<() => void>();

/** Calls back when the server refuses to renew the session, so only a new sign-in can continue it. */
export function onSessionExpired(callback: () => void): () => void {
  sessionExpiredListeners.add(callback);
  return () => {
    sessionExpiredListeners.delete(callback);
  };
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
  // A logout answered after this login would clear the new session's cookie.
  await inflightLogoutPromise?.catch(() => undefined);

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
  setLogoutPending(false);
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
 * If an earlier logout is still unconfirmed it is retried instead, and nobody is signed in either way.
 */
export function restoreSession(): Promise<AuthUser | null> {
  if (isLogoutPending()) {
    return logoutSession().then(
      () => null,
      () => null,
    );
  }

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
        // Any other status is a server problem; the session may still be good, so a later call tries again.
        if (res.status === 401 && !isLogoutPending()) {
          for (const listener of sessionExpiredListeners) listener();
        }
        return null;
      }

      const data: AuthResponse = authResponseSchema.parse(await res.json());
      if (isLogoutPending()) {
        // The user logged out while this refresh was on its way.
        return null;
      }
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

/**
 * Forgets the access token at once, then asks the server to revoke the session.
 * Rejects if the server did not confirm: the session then stays blocked in this browser, across reloads,
 * until a retry succeeds or someone signs in.
 */
export function logoutSession(): Promise<void> {
  inMemoryAccessToken = null;
  if (inflightLogoutPromise) {
    return inflightLogoutPromise;
  }
  setLogoutPending(true);

  // Runs after any refresh in progress, so the cookie revoked here is the latest one.
  inflightLogoutPromise = runWithCrossTabRefreshLock(async () => {
    const res = await fetch("/api/v1/auth/logout", {
      method: "POST",
      credentials: "include",
      signal: AbortSignal.timeout(LOGOUT_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Logout failed with status ${res.status}.`);
    }
    setLogoutPending(false);
  }).finally(() => {
    inflightLogoutPromise = null;
  });

  return inflightLogoutPromise;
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
    if (inMemoryAccessToken) {
      headers.set("authorization", `Bearer ${inMemoryAccessToken}`);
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
    if (refreshedUser && inMemoryAccessToken) {
      res = await fetch(url, {
        ...init,
        credentials: "include",
        headers: buildHeaders(),
      });
    }
  }

  return res;
}

export async function changePassword(
  input: ChangePasswordRequest,
): Promise<AuthUser> {
  const res = await authorizedFetch("/api/v1/auth/change-password", {
    method: "POST",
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

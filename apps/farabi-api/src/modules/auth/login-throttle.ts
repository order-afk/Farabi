/** Attempts allowed per username before each further failure has to wait. */
export const LOGIN_THROTTLE_FREE_FAILURES = 5;
export const LOGIN_THROTTLE_BASE_DELAY_MS = 30_000;
/** Kept short so that someone guessing passwords cannot lock the owner out for long. */
export const LOGIN_THROTTLE_MAX_DELAY_MS = 5 * 60_000;
/** Failures are forgotten after this long without a new attempt. */
export const LOGIN_THROTTLE_RESET_MS = 60 * 60_000;

const DEFAULT_MAX_ENTRIES = 10_000;

interface ThrottleEntry {
  failures: number;
  blockedUntil: number;
  lastAttemptAt: number;
}

export type LoginAttempt =
  | {
      readonly allowed: true;
      /** The password was correct: clears the username's failure history. */
      readonly succeed: () => void;
      /** The attempt never got an answer (e.g. a database error): do not count it. */
      readonly release: () => void;
    }
  | { readonly allowed: false; readonly retryAfterMs: number };

/**
 * Slows down repeated failed logins per username, whatever IP they come from.
 *
 * An attempt counts as failed from the moment it begins, so parallel requests cannot all pass
 * the check before the first one is recorded. State lives in memory because FARABİ runs a
 * single API process; a restart clears it.
 */
export class LoginThrottle {
  private readonly entries = new Map<string, ThrottleEntry>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly maxEntries: number = DEFAULT_MAX_ENTRIES,
  ) {}

  get size(): number {
    return this.entries.size;
  }

  begin(username: string): LoginAttempt {
    const now = this.now();
    let entry = this.entries.get(username);

    if (entry && now - entry.lastAttemptAt >= LOGIN_THROTTLE_RESET_MS) {
      this.entries.delete(username);
      entry = undefined;
    }

    if (entry && entry.blockedUntil > now) {
      return { allowed: false, retryAfterMs: entry.blockedUntil - now };
    }

    if (!entry) {
      this.makeRoom(now);
      entry = { failures: 0, blockedUntil: 0, lastAttemptAt: now };
    }

    // Re-insert so the map stays ordered from least to most recently attempted.
    this.entries.delete(username);
    this.entries.set(username, entry);

    entry.failures += 1;
    entry.lastAttemptAt = now;
    const startedBlock = entry.failures >= LOGIN_THROTTLE_FREE_FAILURES;
    if (startedBlock) {
      entry.blockedUntil =
        now +
        Math.min(
          LOGIN_THROTTLE_BASE_DELAY_MS *
            2 ** (entry.failures - LOGIN_THROTTLE_FREE_FAILURES),
          LOGIN_THROTTLE_MAX_DELAY_MS,
        );
    }

    const current = entry;
    return {
      allowed: true,
      succeed: () => {
        this.entries.delete(username);
      },
      release: () => {
        current.failures = Math.max(0, current.failures - 1);
        if (startedBlock) {
          current.blockedUntil = 0;
        }
      },
    };
  }

  private makeRoom(now: number): void {
    if (this.entries.size < this.maxEntries) {
      return;
    }
    for (const [username, entry] of this.entries) {
      const expired = now - entry.lastAttemptAt >= LOGIN_THROTTLE_RESET_MS;
      if (!expired && this.entries.size < this.maxEntries) {
        return;
      }
      this.entries.delete(username);
    }
  }
}

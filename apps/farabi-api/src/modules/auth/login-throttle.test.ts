import { describe, expect, it } from "vitest";
import {
  LOGIN_THROTTLE_BASE_DELAY_MS,
  LOGIN_THROTTLE_FREE_FAILURES,
  LOGIN_THROTTLE_MAX_DELAY_MS,
  LOGIN_THROTTLE_RESET_MS,
  LoginThrottle,
} from "./login-throttle";

function createClock(startMs = 1_000_000) {
  let current = startMs;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

/** Records failures until the account is blocked and returns the wait in ms. */
function failUntilBlocked(throttle: LoginThrottle, username: string): number {
  for (let i = 0; i < 50; i += 1) {
    const attempt = throttle.begin(username);
    if (!attempt.allowed) {
      return attempt.retryAfterMs;
    }
  }
  throw new Error("Account was never blocked");
}

describe("LoginThrottle", () => {
  it("allows the free failures and then blocks only that username", () => {
    const throttle = new LoginThrottle(createClock().now);
    for (let i = 0; i < LOGIN_THROTTLE_FREE_FAILURES; i += 1) {
      expect(throttle.begin("sentetik.a").allowed).toBe(true);
    }
    expect(throttle.begin("sentetik.a")).toEqual({
      allowed: false,
      retryAfterMs: LOGIN_THROTTLE_BASE_DELAY_MS,
    });
    expect(throttle.begin("sentetik.b").allowed).toBe(true);
  });

  it("doubles the wait after each further failure up to the cap", () => {
    const clock = createClock();
    const throttle = new LoginThrottle(clock.now);
    const waits: number[] = [];
    for (let i = 0; i < 7; i += 1) {
      const wait = failUntilBlocked(throttle, "sentetik.a");
      waits.push(wait);
      clock.advance(wait);
    }
    expect(waits.slice(0, 3)).toEqual([
      LOGIN_THROTTLE_BASE_DELAY_MS,
      LOGIN_THROTTLE_BASE_DELAY_MS * 2,
      LOGIN_THROTTLE_BASE_DELAY_MS * 4,
    ]);
    expect(waits.at(-1)).toBe(LOGIN_THROTTLE_MAX_DELAY_MS);
  });

  it("does not extend the wait when blocked attempts keep arriving", () => {
    const clock = createClock();
    const throttle = new LoginThrottle(clock.now);
    failUntilBlocked(throttle, "sentetik.a");
    clock.advance(LOGIN_THROTTLE_BASE_DELAY_MS - 1);
    expect(throttle.begin("sentetik.a")).toEqual({
      allowed: false,
      retryAfterMs: 1,
    });
    clock.advance(1);
    expect(throttle.begin("sentetik.a").allowed).toBe(true);
  });

  it("clears the history after a successful login", () => {
    const throttle = new LoginThrottle(createClock().now);
    for (let i = 0; i < LOGIN_THROTTLE_FREE_FAILURES - 1; i += 1) {
      throttle.begin("sentetik.a");
    }
    const lastTry = throttle.begin("sentetik.a");
    expect(lastTry.allowed).toBe(true);
    if (lastTry.allowed) {
      lastTry.succeed();
    }
    for (let i = 0; i < LOGIN_THROTTLE_FREE_FAILURES; i += 1) {
      expect(throttle.begin("sentetik.a").allowed).toBe(true);
    }
  });

  it("does not count attempts that ended in a server error", () => {
    const throttle = new LoginThrottle(createClock().now);
    for (let i = 0; i < LOGIN_THROTTLE_FREE_FAILURES * 3; i += 1) {
      const attempt = throttle.begin("sentetik.a");
      expect(attempt.allowed).toBe(true);
      if (attempt.allowed) {
        attempt.release();
      }
    }
  });

  it("forgets failures after the reset period", () => {
    const clock = createClock();
    const throttle = new LoginThrottle(clock.now);
    failUntilBlocked(throttle, "sentetik.a");
    clock.advance(LOGIN_THROTTLE_RESET_MS);
    for (let i = 0; i < LOGIN_THROTTLE_FREE_FAILURES; i += 1) {
      expect(throttle.begin("sentetik.a").allowed).toBe(true);
    }
  });

  it("keeps memory bounded when many different usernames are tried", () => {
    const throttle = new LoginThrottle(createClock().now, 100);
    for (let i = 0; i < 1_000; i += 1) {
      throttle.begin(`sentetik.${i}`);
    }
    expect(throttle.size).toBe(100);
  });
});

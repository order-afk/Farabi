import crypto from "node:crypto";
import argon2 from "argon2";
import { jwtVerify, SignJWT } from "jose";
import { USER_ROLES, type UserRole } from "@farabi/shared";

export const ACCESS_TOKEN_TTL = "15m";
export const REFRESH_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const REFRESH_TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
/** How long a just-rotated refresh token may be retried, for a browser that lost the first answer. */
export const REFRESH_RETRY_WINDOW_MS = 15_000;

const JWT_ISSUER = "farabi-api";
const JWT_AUDIENCE = "farabi-client";

/**
 * OWASP-aligned Argon2id parameters suitable for on-premise school servers.
 */
export const ARGON2_HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  raw: false,
} as const;

let dummyPasswordHashPromise: Promise<string> | null = null;

function getDummyPasswordHash(): Promise<string> {
  if (dummyPasswordHashPromise === null) {
    dummyPasswordHashPromise = argon2.hash(
      "farabi-timing-defense-dummy-secret-2026!",
      ARGON2_HASH_OPTIONS,
    );
  }
  return dummyPasswordHashPromise;
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return argon2.hash(plainPassword, ARGON2_HASH_OPTIONS);
}

/**
 * Verifies a password against an Argon2id hash, always running a full Argon2id computation
 * even when the user record does not exist to prevent timing-based username enumeration.
 */
export async function verifyPasswordTimingSafe(
  storedHash: string | null | undefined,
  plainPassword: string,
): Promise<boolean> {
  const hashToVerify =
    storedHash && storedHash.startsWith("$argon2id$")
      ? storedHash
      : await getDummyPasswordHash();

  try {
    const matched = await argon2.verify(hashToVerify, plainPassword);
    return Boolean(storedHash && hashToVerify === storedHash && matched);
  } catch {
    // If a legacy placeholder or malformed hash caused verify() to reject, perform dummy hash check.
    const fallbackDummy = await getDummyPasswordHash();
    await argon2.verify(fallbackDummy, plainPassword).catch(() => false);
    return false;
  }
}

export interface AccessTokenClaims {
  readonly userId: string;
  readonly schoolId: string;
  readonly role: UserRole;
}

export async function signAccessToken(
  claims: AccessTokenClaims,
  accessSecret: string,
): Promise<string> {
  const key = new TextEncoder().encode(accessSecret);
  return new SignJWT({
    schoolId: claims.schoolId,
    role: claims.role,
  })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(claims.userId)
    .setIssuer(JWT_ISSUER)
    .setAudience(JWT_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(ACCESS_TOKEN_TTL)
    .sign(key);
}

function isUserRole(value: unknown): value is UserRole {
  return (
    typeof value === "string" &&
    (USER_ROLES as readonly string[]).includes(value)
  );
}

export async function verifyAccessToken(
  token: string,
  accessSecret: string,
): Promise<AccessTokenClaims | null> {
  try {
    const key = new TextEncoder().encode(accessSecret);
    const { payload } = await jwtVerify(token, key, {
      algorithms: ["HS256"],
      issuer: JWT_ISSUER,
      audience: JWT_AUDIENCE,
    });

    if (
      typeof payload.sub !== "string" ||
      payload.sub.length === 0 ||
      typeof payload.schoolId !== "string" ||
      payload.schoolId.length === 0 ||
      !isUserRole(payload.role)
    ) {
      return null;
    }

    return {
      userId: payload.sub,
      schoolId: payload.schoolId,
      role: payload.role,
    };
  } catch {
    return null;
  }
}

/**
 * Generates a high-entropy 32-byte cryptographically random refresh token.
 */
export function generateRefreshToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

/**
 * Computes a keyed SHA-256 (HMAC-SHA-256) hex digest of a raw refresh token using JWT_REFRESH_SECRET.
 */
export function hashRefreshToken(
  rawRefreshToken: string,
  refreshSecret: string,
): string {
  return crypto
    .createHmac("sha256", refreshSecret)
    .update(rawRefreshToken, "utf8")
    .digest("hex");
}

export function generateRotationSalt(): string {
  return crypto.randomBytes(16).toString("base64url");
}

/**
 * The refresh token that replaces `rawRefreshToken`. Deriving it lets a retry get the same successor
 * again although only its hash is stored; it takes the raw token, the stored salt and the secret.
 */
export function deriveSuccessorToken(
  rawRefreshToken: string,
  rotationSalt: string,
  refreshSecret: string,
): string {
  return crypto
    .createHmac("sha256", refreshSecret)
    .update(`successor:${rotationSalt}:${rawRefreshToken}`, "utf8")
    .digest("base64url");
}

const TEMP_UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const TEMP_LOWER = "abcdefghijkmnopqrstuvwxyz";
const TEMP_DIGITS = "23456789";
const TEMP_SYMBOLS = "!@#$%&*?";
const TEMP_ALL = `${TEMP_UPPER}${TEMP_LOWER}${TEMP_DIGITS}`;

function pickRandomChar(alphabet: string): string {
  return alphabet[crypto.randomInt(0, alphabet.length)]!;
}

/**
 * Generates a readable, unambiguous 14-character temporary password guaranteed
 * to contain uppercase, lowercase, digit, and symbol characters.
 * Format: XXXX-XXXX-XXX! (e.g., K7mP-4xQ9-Rn2!)
 */
export function generateTemporaryPassword(): string {
  const chars: string[] = [
    pickRandomChar(TEMP_UPPER),
    pickRandomChar(TEMP_ALL),
    pickRandomChar(TEMP_LOWER),
    pickRandomChar(TEMP_UPPER),
    pickRandomChar(TEMP_DIGITS),
    pickRandomChar(TEMP_LOWER),
    pickRandomChar(TEMP_UPPER),
    pickRandomChar(TEMP_DIGITS),
    pickRandomChar(TEMP_UPPER),
    pickRandomChar(TEMP_LOWER),
    pickRandomChar(TEMP_DIGITS),
  ];

  // Fisher-Yates shuffle over the 11 alphanumeric characters using CSPRNG
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }

  const symbol = pickRandomChar(TEMP_SYMBOLS);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4, 8).join("")}-${chars.slice(8, 11).join("")}${symbol}`;
}


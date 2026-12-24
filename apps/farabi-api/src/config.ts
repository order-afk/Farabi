import { z } from "zod";

export const LOGGER_REDACT_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  "password",
  "passwordHash",
  "accessToken",
  "refreshToken",
  "cardToken",
  "*.password",
  "*.passwordHash",
  "*.accessToken",
  "*.refreshToken",
  "*.cardToken",
] as const;

const optionalBooleanSchema = z
  .enum(["true", "false", "1", "0"])
  .transform((val) => val === "true" || val === "1")
  .optional();

function parsePositiveIntegerString(label: string) {
  return z
    .string({ error: `${label} is required.` })
    .trim()
    .regex(/^\d+$/, `${label} must be a positive integer.`)
    .transform((val) => Number(val));
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"], {
    error: "NODE_ENV must be one of: development, test, production.",
  }),
  DATABASE_URL: z
    .string({ error: "DATABASE_URL is required." })
    .trim()
    .min(1, "DATABASE_URL cannot be empty."),
  JWT_ACCESS_SECRET: z
    .string({ error: "JWT_ACCESS_SECRET is required." })
    .min(32, "JWT_ACCESS_SECRET must be at least 32 characters."),
  JWT_REFRESH_SECRET: z
    .string({ error: "JWT_REFRESH_SECRET is required." })
    .min(32, "JWT_REFRESH_SECRET must be at least 32 characters."),
  CORS_ORIGINS: z
    .string({ error: "CORS_ORIGINS is required." })
    .trim()
    .min(1, "CORS_ORIGINS must specify at least one allowed origin.")
    .transform((raw, ctx) => {
      const origins = raw
        .split(",")
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      if (origins.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "CORS_ORIGINS must include at least one valid origin.",
        });
        return z.NEVER;
      }
      return origins;
    }),
  API_PORT: parsePositiveIntegerString("API_PORT").refine(
    (port) => port >= 1 && port <= 65535,
    "API_PORT must be between 1 and 65535.",
  ),
  API_HOST: z.string().trim().min(1).default("0.0.0.0"),
  TRUST_PROXY: optionalBooleanSchema,
  COOKIE_SECURE: optionalBooleanSchema,
  AUTH_RATE_LIMIT_MAX: parsePositiveIntegerString("AUTH_RATE_LIMIT_MAX")
    .refine((n) => n >= 1, "AUTH_RATE_LIMIT_MAX must be >= 1.")
    .optional(),
  AUTH_RATE_LIMIT_WINDOW_MS: parsePositiveIntegerString("AUTH_RATE_LIMIT_WINDOW_MS")
    .refine((n) => n >= 100, "AUTH_RATE_LIMIT_WINDOW_MS must be >= 100.")
    .optional(),
  BOOK_METADATA_ONLINE: optionalBooleanSchema,
  // Compose passes an unset variable on as an empty string.
  GOOGLE_BOOKS_API_KEY: z
    .string()
    .trim()
    .transform((key) => key || undefined)
    .optional(),
}).refine((d) => d.JWT_ACCESS_SECRET !== d.JWT_REFRESH_SECRET, {
  message: "JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct",
  path: ["JWT_REFRESH_SECRET"],
});

export interface ApiConfig {
  readonly nodeEnv: "development" | "test" | "production";
  readonly databaseUrl: string;
  readonly jwtAccessSecret: string;
  readonly jwtRefreshSecret: string;
  readonly corsOrigins: readonly string[];
  readonly apiPort: number;
  readonly apiHost: string;
  readonly trustProxy: boolean;
  readonly cookieSecure: boolean | undefined;
  readonly authRateLimitMax: number;
  readonly authRateLimitWindowMs: number;
  /** Whether the server may ask Google Books and Open Library about an ISBN. */
  readonly bookMetadataOnline: boolean;
  readonly googleBooksApiKey: string | undefined;
}

/**
 * Validates required environment variables and fails fast on missing or weak configuration.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid FARABİ API environment configuration: ${details}`);
  }

  return Object.freeze({
    nodeEnv: parsed.data.NODE_ENV,
    databaseUrl: parsed.data.DATABASE_URL,
    jwtAccessSecret: parsed.data.JWT_ACCESS_SECRET,
    jwtRefreshSecret: parsed.data.JWT_REFRESH_SECRET,
    corsOrigins: Object.freeze([...parsed.data.CORS_ORIGINS]),
    apiPort: parsed.data.API_PORT,
    apiHost: parsed.data.API_HOST,
    trustProxy: parsed.data.TRUST_PROXY ?? false,
    cookieSecure: parsed.data.COOKIE_SECURE,
    authRateLimitMax: parsed.data.AUTH_RATE_LIMIT_MAX ?? 10,
    authRateLimitWindowMs: parsed.data.AUTH_RATE_LIMIT_WINDOW_MS ?? 60_000,
    bookMetadataOnline: parsed.data.BOOK_METADATA_ONLINE ?? true,
    googleBooksApiKey: parsed.data.GOOGLE_BOOKS_API_KEY,
  });
}

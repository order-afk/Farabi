import type { CookieSerializeOptions } from "@fastify/cookie";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { and, eq, isNull } from "drizzle-orm";
import {
  authMeResponseSchema,
  authResponseSchema,
  changePasswordRequestSchema,
  loginRequestSchema,
  type AuthUser,
} from "@farabi/shared";
import type { ApiConfig } from "../../config";
import {
  auditLogs,
  memberships,
  refreshTokens,
  schools,
  users,
  type FarabiDatabase,
} from "../../db/index";
import { AppError, zodErrorToAppError } from "../../errors";
import type { createAuthGuards } from "../../plugins/auth-guard";
import {
  generateRefreshToken,
  hashPassword,
  hashRefreshToken,
  REFRESH_TOKEN_TTL_MS,
  REFRESH_TOKEN_TTL_SECONDS,
  signAccessToken,
  verifyPasswordTimingSafe,
} from "./crypto";
import { LoginThrottle } from "./login-throttle";

export const REFRESH_COOKIE_NAME = "farabi_refresh_token";
export const REFRESH_COOKIE_PATH = "/api/v1/auth";

function shouldUseSecureCookie(req: FastifyRequest, config: ApiConfig): boolean {
  if (config.cookieSecure !== undefined) {
    return config.cookieSecure;
  }
  return config.nodeEnv === "production" && req.protocol === "https";
}

function buildRefreshCookieOptions(
  req: FastifyRequest,
  config: ApiConfig,
): CookieSerializeOptions {
  return {
    path: REFRESH_COOKIE_PATH,
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(req, config),
    maxAge: REFRESH_TOKEN_TTL_SECONDS,
  };
}

function buildClearCookieOptions(
  req: FastifyRequest,
  config: ApiConfig,
): CookieSerializeOptions {
  return {
    path: REFRESH_COOKIE_PATH,
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookie(req, config),
  };
}

type RefreshTransactionResult =
  | {
      readonly ok: true;
      readonly accessToken: string;
      readonly rawRefreshToken: string;
      readonly user: AuthUser;
    }
  | {
      readonly ok: false;
      readonly code: "INVALID_REFRESH_TOKEN" | "REFRESH_TOKEN_REUSED";
      readonly message: string;
    };

export async function registerAuthRoutes(
  app: FastifyInstance,
  deps: {
    db: FarabiDatabase;
    config: ApiConfig;
    guards: ReturnType<typeof createAuthGuards>;
  },
): Promise<void> {
  const authRateLimitConfig = {
    max: deps.config.authRateLimitMax,
    timeWindow: deps.config.authRateLimitWindowMs,
  };
  const loginThrottle = new LoginThrottle();

  app.post(
    "/api/v1/auth/login",
    {
      config: {
        rateLimit: authRateLimitConfig,
      },
    },
    async (req, reply) => {
      const parsedBody = loginRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        throw zodErrorToAppError(parsedBody.error);
      }

      const { username, password, schoolCode } = parsedBody.data;

      const attempt = loginThrottle.begin(username);
      if (!attempt.allowed) {
        const retryAfterSeconds = Math.ceil(attempt.retryAfterMs / 1000);
        reply.header("Retry-After", String(retryAfterSeconds));
        throw new AppError(
          429,
          "RATE_LIMITED",
          `Bu kullanıcı adı için çok fazla başarısız giriş denemesi yapıldı. Lütfen ${retryAfterSeconds} saniye sonra tekrar deneyin.`,
        );
      }

      let userRow;
      let passwordValid: boolean;
      try {
        [userRow] = await deps.db
          .select({
            id: users.id,
            username: users.username,
            passwordHash: users.passwordHash,
            fullName: users.fullName,
            isActive: users.isActive,
          })
          .from(users)
          .where(eq(users.username, username))
          .limit(1);

        // Always execute Argon2id verification to mitigate timing-based username enumeration.
        passwordValid = await verifyPasswordTimingSafe(
          userRow?.passwordHash,
          password,
        );
      } catch (err) {
        attempt.release();
        throw err;
      }

      if (!userRow || !userRow.isActive || !passwordValid) {
        throw new AppError(
          401,
          "INVALID_CREDENTIALS",
          "Kullanıcı adı veya şifre hatalı.",
        );
      }

      attempt.succeed();

      const activeMemberships = await deps.db
        .select({
          schoolId: schools.id,
          schoolCode: schools.code,
          schoolName: schools.name,
          schoolLogoDataUrl: schools.logoDataUrl,
          role: memberships.role,
          permissionsJson: memberships.permissionsJson,
        })
        .from(memberships)
        .innerJoin(schools, eq(schools.id, memberships.schoolId))
        .where(
          and(
            eq(memberships.userId, userRow.id),
            eq(memberships.isActive, true),
          ),
        );

      let targetMembership = activeMemberships[0];

      if (schoolCode !== undefined) {
        const normalizedCode = schoolCode.trim().toUpperCase();
        targetMembership = activeMemberships.find(
          (m) => m.schoolCode.toUpperCase() === normalizedCode,
        );
      } else if (activeMemberships.length > 1) {
        throw new AppError(
          400,
          "SCHOOL_CODE_REQUIRED",
          "Birden fazla aktif okul üyeliğiniz var; lütfen okul kodunu girin.",
        );
      }

      if (!targetMembership) {
        throw new AppError(
          401,
          "INVALID_CREDENTIALS",
          "Kullanıcı adı veya şifre hatalı.",
        );
      }

      const rawRefreshToken = generateRefreshToken();
      const tokenHash = hashRefreshToken(
        rawRefreshToken,
        deps.config.jwtRefreshSecret,
      );
      const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_MS);

      await deps.db.transaction(async (tx) => {
        const [insertedToken] = await tx
          .insert(refreshTokens)
          .values({
            schoolId: targetMembership.schoolId,
            userId: userRow.id,
            tokenHash,
            expiresAt,
          })
          .returning({ id: refreshTokens.id });

        await tx.insert(auditLogs).values({
          schoolId: targetMembership.schoolId,
          actorUserId: userRow.id,
          action: "AUTH_LOGIN",
          entityType: "session",
          entityId: insertedToken?.id ?? null,
          metadataJson: {
            role: targetMembership.role,
          },
        });
      });

      const accessToken = await signAccessToken(
        {
          userId: userRow.id,
          schoolId: targetMembership.schoolId,
          role: targetMembership.role,
        },
        deps.config.jwtAccessSecret,
      );

      const payload = authResponseSchema.parse({
        accessToken,
        user: {
          id: userRow.id,
          username: userRow.username,
          fullName: userRow.fullName,
          schoolId: targetMembership.schoolId,
          schoolCode: targetMembership.schoolCode,
          schoolName: targetMembership.schoolName,
          schoolLogoDataUrl: targetMembership.schoolLogoDataUrl ?? null,
          role: targetMembership.role,
          permissions: { ...(targetMembership.permissionsJson ?? {}) },
        },
      });

      reply.setCookie(
        REFRESH_COOKIE_NAME,
        rawRefreshToken,
        buildRefreshCookieOptions(req, deps.config),
      );
      return reply.code(200).send(payload);
    },
  );

  app.post(
    "/api/v1/auth/refresh",
    {
      config: {
        rateLimit: authRateLimitConfig,
      },
    },
    async (req, reply) => {
      const rawCookie = req.cookies[REFRESH_COOKIE_NAME];
      if (!rawCookie || rawCookie.trim().length === 0) {
        reply.clearCookie(
          REFRESH_COOKIE_NAME,
          buildClearCookieOptions(req, deps.config),
        );
        throw new AppError(
          401,
          "INVALID_REFRESH_TOKEN",
          "Oturum bilgisi bulunamadı. Lütfen giriş yapın.",
        );
      }

      const presentedHash = hashRefreshToken(
        rawCookie,
        deps.config.jwtRefreshSecret,
      );

      const txResult = await deps.db.transaction<RefreshTransactionResult>(
        async (tx) => {
          const lockedTokens = await tx
            .select({
              id: refreshTokens.id,
              schoolId: refreshTokens.schoolId,
              userId: refreshTokens.userId,
              expiresAt: refreshTokens.expiresAt,
              revokedAt: refreshTokens.revokedAt,
            })
            .from(refreshTokens)
            .where(eq(refreshTokens.tokenHash, presentedHash))
            .for("update")
            .limit(1);

          const tokenRow = lockedTokens[0];
          if (!tokenRow) {
            return {
              ok: false,
              code: "INVALID_REFRESH_TOKEN",
              message: "Oturum süresi doldu veya geçersiz. Lütfen tekrar giriş yapın.",
            };
          }

          const now = new Date();

          // Reuse detection: a previously rotated/revoked token was replayed.
          if (tokenRow.revokedAt !== null) {
            await tx
              .update(refreshTokens)
              .set({ revokedAt: now })
              .where(
                and(
                  eq(refreshTokens.userId, tokenRow.userId),
                  eq(refreshTokens.schoolId, tokenRow.schoolId),
                  isNull(refreshTokens.revokedAt),
                ),
              );

            await tx.insert(auditLogs).values({
              schoolId: tokenRow.schoolId,
              actorUserId: tokenRow.userId,
              action: "AUTH_REFRESH_REUSE_DETECTED",
              entityType: "session",
              entityId: tokenRow.id,
              metadataJson: {
                revokedActiveSessions: true,
              },
            });

            return {
              ok: false,
              code: "REFRESH_TOKEN_REUSED",
              message:
                "Güvenlik nedeniyle oturumunuz sonlandırıldı. Lütfen tekrar giriş yapın.",
            };
          }

          if (tokenRow.expiresAt.getTime() <= now.getTime()) {
            await tx
              .update(refreshTokens)
              .set({ revokedAt: now })
              .where(eq(refreshTokens.id, tokenRow.id));

            return {
              ok: false,
              code: "INVALID_REFRESH_TOKEN",
              message: "Oturum süresi doldu. Lütfen tekrar giriş yapın.",
            };
          }

          const memberRows = await tx
            .select({
              userId: users.id,
              username: users.username,
              fullName: users.fullName,
              userActive: users.isActive,
              schoolId: schools.id,
              schoolCode: schools.code,
              schoolName: schools.name,
              schoolLogoDataUrl: schools.logoDataUrl,
              role: memberships.role,
              permissionsJson: memberships.permissionsJson,
              membershipActive: memberships.isActive,
            })
            .from(memberships)
            .innerJoin(users, eq(users.id, memberships.userId))
            .innerJoin(schools, eq(schools.id, memberships.schoolId))
            .where(
              and(
                eq(memberships.userId, tokenRow.userId),
                eq(memberships.schoolId, tokenRow.schoolId),
              ),
            )
            .limit(1);

          const member = memberRows[0];
          if (!member || !member.userActive || !member.membershipActive) {
            await tx
              .update(refreshTokens)
              .set({ revokedAt: now })
              .where(
                and(
                  eq(refreshTokens.userId, tokenRow.userId),
                  eq(refreshTokens.schoolId, tokenRow.schoolId),
                  isNull(refreshTokens.revokedAt),
                ),
              );

            return {
              ok: false,
              code: "INVALID_REFRESH_TOKEN",
              message: "Kullanıcı hesabı veya okul üyeliği aktif değil.",
            };
          }

          // Atomic rotation: revoke consumed token and insert a fresh hashed token.
          await tx
            .update(refreshTokens)
            .set({ revokedAt: now })
            .where(eq(refreshTokens.id, tokenRow.id));

          const nextRawRefreshToken = generateRefreshToken();
          const nextHash = hashRefreshToken(
            nextRawRefreshToken,
            deps.config.jwtRefreshSecret,
          );
          const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

          await tx.insert(refreshTokens).values({
            schoolId: member.schoolId,
            userId: member.userId,
            tokenHash: nextHash,
            expiresAt: nextExpiresAt,
          });

          const nextAccessToken = await signAccessToken(
            {
              userId: member.userId,
              schoolId: member.schoolId,
              role: member.role,
            },
            deps.config.jwtAccessSecret,
          );

          return {
            ok: true,
            accessToken: nextAccessToken,
            rawRefreshToken: nextRawRefreshToken,
            user: {
              id: member.userId,
              username: member.username,
              fullName: member.fullName,
              schoolId: member.schoolId,
              schoolCode: member.schoolCode,
              schoolName: member.schoolName,
              schoolLogoDataUrl: member.schoolLogoDataUrl ?? null,
              role: member.role,
              permissions: { ...(member.permissionsJson ?? {}) },
            },
          };
        },
      );

      if (!txResult.ok) {
        reply.clearCookie(
          REFRESH_COOKIE_NAME,
          buildClearCookieOptions(req, deps.config),
        );
        throw new AppError(401, txResult.code, txResult.message);
      }

      const payload = authResponseSchema.parse({
        accessToken: txResult.accessToken,
        user: txResult.user,
      });

      reply.setCookie(
        REFRESH_COOKIE_NAME,
        txResult.rawRefreshToken,
        buildRefreshCookieOptions(req, deps.config),
      );
      return reply.code(200).send(payload);
    },
  );

  app.post("/api/v1/auth/logout", async (req, reply) => {
    const rawCookie = req.cookies[REFRESH_COOKIE_NAME];

    if (rawCookie && rawCookie.trim().length > 0) {
      const tokenHash = hashRefreshToken(
        rawCookie,
        deps.config.jwtRefreshSecret,
      );

      await deps.db.transaction(async (tx) => {
        const found = await tx
          .select({
            id: refreshTokens.id,
            schoolId: refreshTokens.schoolId,
            userId: refreshTokens.userId,
            revokedAt: refreshTokens.revokedAt,
          })
          .from(refreshTokens)
          .where(eq(refreshTokens.tokenHash, tokenHash))
          .for("update")
          .limit(1);

        const tokenRow = found[0];
        if (!tokenRow) {
          return;
        }

        if (tokenRow.revokedAt === null) {
          await tx
            .update(refreshTokens)
            .set({ revokedAt: new Date() })
            .where(eq(refreshTokens.id, tokenRow.id));
        }

        await tx.insert(auditLogs).values({
          schoolId: tokenRow.schoolId,
          actorUserId: tokenRow.userId,
          action: "AUTH_LOGOUT",
          entityType: "session",
          entityId: tokenRow.id,
          metadataJson: {},
        });
      });
    }

    reply.clearCookie(
      REFRESH_COOKIE_NAME,
      buildClearCookieOptions(req, deps.config),
    );
    return reply.code(204).send();
  });

  app.get(
    "/api/v1/auth/me",
    {
      preHandler: [deps.guards.requireAuth],
    },
    async (req, reply) => {
      if (!req.authUser) {
        throw new AppError(
          401,
          "UNAUTHORIZED",
          "Bu işlem için oturum açmanız gerekmektedir.",
        );
      }

      const payload = authMeResponseSchema.parse({
        user: req.authUser,
      });
      return reply.code(200).send(payload);
    },
  );

  app.post(
    "/api/v1/auth/change-password",
    {
      preHandler: [deps.guards.requireAuth],
      config: {
        rateLimit: authRateLimitConfig,
      },
    },
    async (req, reply) => {
      if (!req.auth || !req.authUser) {
        throw new AppError(
          401,
          "UNAUTHORIZED",
          "Bu işlem için oturum açmanız gerekmektedir.",
        );
      }

      const parsedBody = changePasswordRequestSchema.safeParse(req.body);
      if (!parsedBody.success) {
        throw zodErrorToAppError(parsedBody.error);
      }

      const { currentPassword, newPassword } = parsedBody.data;
      const { userId, schoolId, role } = req.auth;

      const userRows = await deps.db
        .select({
          id: users.id,
          passwordHash: users.passwordHash,
          isActive: users.isActive,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      const userRow = userRows[0];
      const currentValid = await verifyPasswordTimingSafe(
        userRow?.passwordHash,
        currentPassword,
      );

      if (!userRow || !userRow.isActive || !currentValid) {
        throw new AppError(
          400,
          "INVALID_CURRENT_PASSWORD",
          "Mevcut parola hatalı.",
        );
      }

      const newPasswordHash = await hashPassword(newPassword);
      const nextRawRefreshToken = generateRefreshToken();
      const nextTokenHash = hashRefreshToken(
        nextRawRefreshToken,
        deps.config.jwtRefreshSecret,
      );
      const now = new Date();
      const nextExpiresAt = new Date(now.getTime() + REFRESH_TOKEN_TTL_MS);

      await deps.db.transaction(async (tx) => {
        await tx
          .update(users)
          .set({
            passwordHash: newPasswordHash,
            updatedAt: now,
          })
          .where(eq(users.id, userId));

        // Revoke all previous refresh tokens across sessions/devices.
        await tx
          .update(refreshTokens)
          .set({ revokedAt: now })
          .where(
            and(
              eq(refreshTokens.userId, userId),
              isNull(refreshTokens.revokedAt),
            ),
          );

        // Issue a fresh refresh token so the active session stays logged in cleanly.
        await tx.insert(refreshTokens).values({
          schoolId,
          userId,
          tokenHash: nextTokenHash,
          expiresAt: nextExpiresAt,
        });

        await tx.insert(auditLogs).values({
          schoolId,
          actorUserId: userId,
          action: "auth.password_changed",
          entityType: "user",
          entityId: userId,
          metadataJson: {},
        });
      });

      const nextAccessToken = await signAccessToken(
        { userId, schoolId, role },
        deps.config.jwtAccessSecret,
      );

      const payload = authResponseSchema.parse({
        accessToken: nextAccessToken,
        user: req.authUser,
      });

      reply.setCookie(
        REFRESH_COOKIE_NAME,
        nextRawRefreshToken,
        buildRefreshCookieOptions(req, deps.config),
      );
      return reply.code(200).header("Cache-Control", "no-store").send(payload);
    },
  );
}

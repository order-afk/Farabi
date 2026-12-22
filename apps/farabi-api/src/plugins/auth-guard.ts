import type { FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import {
  PASSWORD_CHANGE_REQUIRED,
  type AuthUser,
  type UserRole,
} from "@farabi/shared";
import type { ApiConfig } from "../config";
import {
  memberships,
  schools,
  users,
  type FarabiDatabase,
} from "../db/index";
import { AppError } from "../errors";
import { verifyAccessToken } from "../modules/auth/crypto";

export interface RequestAuthContext {
  readonly userId: string;
  readonly schoolId: string;
  readonly role: UserRole;
  readonly permissions: Readonly<Record<string, boolean>>;
}

declare module "fastify" {
  interface FastifyRequest {
    auth?: RequestAuthContext;
    authUser?: Readonly<AuthUser>;
  }
}

/**
 * The only authenticated routes a duty student may call: checkout, return, scan and their own account.
 * Enforced in `requireAuth`, so a new route is closed to this role until it is added here.
 */
const STUDENT_ASSISTANT_ROUTES: ReadonlySet<string> = new Set([
  "GET /api/v1/auth/me",
  "POST /api/v1/auth/change-password",
  "POST /api/v1/barcode/lookup",
  "POST /api/v1/circulation/checkout",
  "POST /api/v1/circulation/return",
]);

/** What an account with a temporary password may call; refresh and logout only need the cookie. */
const TEMPORARY_PASSWORD_ROUTES: ReadonlySet<string> = new Set([
  "GET /api/v1/auth/me",
  "POST /api/v1/auth/change-password",
]);

function forbiddenError(): AppError {
  return new AppError(
    403,
    "FORBIDDEN",
    "Bu işlem için yetkiniz bulunmamaktadır.",
  );
}

function extractBearerToken(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const match = /^Bearer\s+(\S+)$/i.exec(authorizationHeader.trim());
  return match?.[1] ?? null;
}

export function createAuthGuards(deps: {
  db: FarabiDatabase;
  config: ApiConfig;
}) {
  const requireAuth = async (
    req: FastifyRequest,
    _reply: FastifyReply,
  ): Promise<void> => {
    if (req.auth && req.authUser) {
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      throw new AppError(
        401,
        "UNAUTHORIZED",
        "Bu işlem için oturum açmanız gerekmektedir.",
      );
    }

    const claims = await verifyAccessToken(token, deps.config.jwtAccessSecret);
    if (!claims) {
      throw new AppError(
        401,
        "UNAUTHORIZED",
        "Oturum anahtarı geçersiz veya süresi dolmuş.",
      );
    }

    const rows = await deps.db
      .select({
        userId: users.id,
        username: users.username,
        fullName: users.fullName,
        userActive: users.isActive,
        mustChangePassword: users.mustChangePassword,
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
          eq(memberships.userId, claims.userId),
          eq(memberships.schoolId, claims.schoolId),
        ),
      )
      .limit(1);

    const row = rows[0];
    if (!row || !row.userActive || !row.membershipActive) {
      throw new AppError(
        401,
        "UNAUTHORIZED",
        "Kullanıcı hesabı veya okul üyeliği aktif değil.",
      );
    }

    const route = `${req.method} ${req.routeOptions.url}`;
    if (row.mustChangePassword && !TEMPORARY_PASSWORD_ROUTES.has(route)) {
      throw new AppError(
        403,
        PASSWORD_CHANGE_REQUIRED,
        "Devam etmek için önce geçici parolanızı değiştirmeniz gerekiyor.",
      );
    }

    if (
      row.role === "student_assistant" &&
      !STUDENT_ASSISTANT_ROUTES.has(route)
    ) {
      throw forbiddenError();
    }

    const frozenPermissions = Object.freeze({ ...(row.permissionsJson ?? {}) });

    req.auth = Object.freeze({
      userId: row.userId,
      schoolId: row.schoolId,
      role: row.role,
      permissions: frozenPermissions,
    });

    req.authUser = Object.freeze({
      id: row.userId,
      username: row.username,
      fullName: row.fullName,
      schoolId: row.schoolId,
      schoolCode: row.schoolCode,
      schoolName: row.schoolName,
      schoolLogoDataUrl: row.schoolLogoDataUrl ?? null,
      role: row.role,
      permissions: { ...frozenPermissions },
      mustChangePassword: row.mustChangePassword,
    });
  };

  const requireRole = (allowedRoles: readonly UserRole[]) => {
    return async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
      if (!req.auth) {
        await requireAuth(req, reply);
      }
      if (!req.auth || !allowedRoles.includes(req.auth.role)) {
        throw forbiddenError();
      }
    };
  };

  return { requireAuth, requireRole };
}

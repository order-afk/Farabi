import { describe, expect, it } from "vitest";
import {
  authResponseSchema,
  authUserSchema,
  loginRequestSchema,
  USER_ROLE_LABELS_TR,
} from "./index";

describe("auth-schemas", () => {
  it("validates and trims loginRequestSchema", () => {
    const parsed = loginRequestSchema.parse({
      username: "  synthetic.librarian  ",
      password: "FarabiDev2026!",
    });

    expect(parsed).toEqual({
      username: "synthetic.librarian",
      password: "FarabiDev2026!",
    });
  });

  it("rejects short username or short password with Turkish messages", () => {
    const shortUser = loginRequestSchema.safeParse({
      username: "ab",
      password: "FarabiDev2026!",
    });
    expect(shortUser.success).toBe(false);
    if (!shortUser.success) {
      expect(shortUser.error.issues[0]?.message).toContain("en az 3");
    }

    const shortPass = loginRequestSchema.safeParse({
      username: "librarian",
      password: "short",
    });
    expect(shortPass.success).toBe(false);
    if (!shortPass.success) {
      expect(shortPass.error.issues[0]?.message).toContain("en az 8");
    }
  });

  it("validates authUserSchema and authResponseSchema", () => {
    const user = {
      id: "11111111-1111-4111-8111-111111111111",
      username: "synthetic.librarian",
      fullName: "Sentetik Kütüphaneci (Demo)",
      schoolId: "22222222-2222-4222-8222-222222222222",
      schoolCode: "DZC-FARABI-AL",
      schoolName: "Farabi Anadolu Lisesi",
      role: "librarian" as const,
      permissions: { canManageCatalog: true },
    };

    expect(authUserSchema.parse(user)).toEqual(user);
    expect(
      authResponseSchema.parse({
        accessToken: "eyJhbGciOiJIUzI1NiJ9.payload.sig",
        user,
      }),
    ).toEqual({
      accessToken: "eyJhbGciOiJIUzI1NiJ9.payload.sig",
      user,
    });
    expect(USER_ROLE_LABELS_TR[user.role]).toBe("Kütüphaneci");
  });
});

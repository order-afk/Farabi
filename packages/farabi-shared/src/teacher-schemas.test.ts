import { describe, expect, it } from "vitest";
import {
  createTeacherSchema,
  teacherAccountsListQuerySchema,
  updateTeacherSchema,
} from "./teacher-schemas";

const valid = { fullName: "Sentetik Öğretmen", username: "sentetik.ogretmen" };

describe("teacher-schemas", () => {
  it("tidies the name and the username of a new teacher", () => {
    expect(
      createTeacherSchema.parse({
        fullName: "  Sentetik   Işık  Öğretmen ",
        username: "  Sentetik.Ogretmen-1 ",
      }),
    ).toEqual({
      fullName: "Sentetik Işık Öğretmen",
      username: "sentetik.ogretmen-1",
    });
  });

  it("refuses usernames that cannot be typed at the login or are not ASCII", () => {
    for (const username of ["ab", "öğretmen", "iki kelime", ".nokta", "a".repeat(65), ""]) {
      expect(
        createTeacherSchema.safeParse({ ...valid, username }).success,
        username,
      ).toBe(false);
    }
  });

  it("refuses a national ID number as the username or inside the name", () => {
    for (const input of [
      { ...valid, username: "12345678901" },
      { ...valid, username: "ogr.12345678901" },
      { ...valid, fullName: "Sentetik Öğretmen 12345678901" },
      { ...valid, fullName: "Sentetik Öğretmen 123 456 789 01" },
    ]) {
      const result = createTeacherSchema.safeParse(input);
      expect(result.success, JSON.stringify(input)).toBe(false);
      expect(result.error?.issues[0]?.message).toContain("T.C. kimlik numarası");
    }
  });

  it("refuses control characters in the name, and unknown fields", () => {
    expect(
      createTeacherSchema.safeParse({ ...valid, fullName: "Sentetik\u0000Öğretmen" })
        .success,
    ).toBe(false);
    expect(
      createTeacherSchema.safeParse({ ...valid, role: "school_admin" }).success,
    ).toBe(false);
  });

  it("changes nothing but whether the account is active", () => {
    expect(updateTeacherSchema.parse({ isActive: false })).toEqual({
      isActive: false,
    });
    for (const input of [{}, { isActive: "false" }, { isActive: true, role: "librarian" }]) {
      expect(updateTeacherSchema.safeParse(input).success).toBe(false);
    }
  });

  it("lists active and inactive teachers unless asked otherwise", () => {
    expect(teacherAccountsListQuerySchema.parse({}).isActive).toBe("all");
    expect(teacherAccountsListQuerySchema.parse({ isActive: "false" }).isActive).toBe(
      "false",
    );
    expect(
      teacherAccountsListQuerySchema.safeParse({ isActive: "belki" }).success,
    ).toBe(false);
  });
});

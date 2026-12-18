import { describe, expect, it } from "vitest";
import {
  STUDENT_CARDS_PDF_MAX_CARDS,
  createStudentSchema,
  joinFullName,
  maskCardToken,
  myLibraryCardResponseSchema,
  revokeCardSchema,
  splitFullName,
  studentCardsPdfRequestSchema,
  studentsListQuerySchema,
  updateStudentSchema,
} from "./index";

describe("student-schemas", () => {
  it("validates createStudentSchema with Turkish characters and normalizes whitespace", () => {
    const parsed = createStudentSchema.parse({
      schoolNumber: " 2026-104 ",
      fullName: "  Ayşe   Fatma  Çelik ",
      grade: " 10 ",
      section: " B ",
    });

    expect(parsed).toEqual({
      schoolNumber: "2026-104",
      fullName: "Ayşe Fatma Çelik",
      grade: "10",
      section: "B",
    });

    expect(splitFullName(parsed.fullName)).toEqual({
      firstName: "Ayşe Fatma",
      lastName: "Çelik",
    });
    expect(joinFullName("Ayşe Fatma", "Çelik")).toBe("Ayşe Fatma Çelik");
  });

  it("handles single-word names cleanly in splitFullName", () => {
    expect(splitFullName("Deniz")).toEqual({
      firstName: "Deniz",
      lastName: "",
    });
    expect(joinFullName("Deniz", "")).toBe("Deniz");
  });

  it("rejects empty or too-short createStudentSchema inputs with Turkish errors", () => {
    const result = createStudentSchema.safeParse({
      schoolNumber: " ",
      fullName: "A",
      grade: "9",
      section: "A",
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.message.includes("Okul numarası"))).toBe(true);
      expect(result.error.issues.some((i) => i.message.includes("Ad soyad"))).toBe(true);
    }
  });

  it("requires at least one field in updateStudentSchema", () => {
    expect(updateStudentSchema.safeParse({}).success).toBe(false);
    expect(updateStudentSchema.parse({ isActive: false })).toEqual({
      isActive: false,
    });
    expect(updateStudentSchema.parse({ grade: "11", section: "C" })).toEqual({
      grade: "11",
      section: "C",
    });
  });

  it("defaults pagination and normalizes filters in studentsListQuerySchema", () => {
    const parsed = studentsListQuerySchema.parse({
      q: "  Ayşe  ",
      grade: " ",
      isActive: "TRUE",
    });

    expect(parsed).toEqual({
      page: 1,
      limit: 25,
      q: "Ayşe",
      grade: undefined,
      section: undefined,
      isActive: "true",
    });

    expect(studentsListQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(studentsListQuerySchema.safeParse({ isActive: "invalid" }).success).toBe(false);
  });

  it("masks card tokens to trailing 4 characters only", () => {
    expect(maskCardToken("frb_card_abcdefghijklmnopqrstuvwxyz1234")).toBe("••••1234");
    expect(maskCardToken("abc")).toBe("••••");
  });

  it("validates revokeCardSchema optional reason", () => {
    expect(revokeCardSchema.parse({})).toEqual({ reason: undefined });
    expect(revokeCardSchema.parse({ reason: "   " })).toEqual({ reason: undefined });
    expect(revokeCardSchema.parse({ reason: " Kart kayboldu " })).toEqual({
      reason: "Kart kayboldu",
    });
    expect(revokeCardSchema.safeParse({ reason: "x".repeat(201) }).success).toBe(false);
  });

  it("enforces max 100 studentIds in studentCardsPdfRequestSchema", () => {
    const validUuid = "11111111-1111-4111-8111-111111111111";
    expect(
      studentCardsPdfRequestSchema.parse({
        studentIds: [validUuid],
        grade: "9",
        section: "A",
      }),
    ).toEqual({
      studentIds: [validUuid],
      grade: "9",
      section: "A",
    });

    const tooMany = Array.from(
      { length: STUDENT_CARDS_PDF_MAX_CARDS + 1 },
      () => validUuid,
    );
    expect(
      studentCardsPdfRequestSchema.safeParse({ studentIds: tooMany }).success,
    ).toBe(false);
    expect(
      studentCardsPdfRequestSchema.safeParse({ studentIds: ["not-a-uuid"] }).success,
    ).toBe(false);
  });

  it("validates discriminated myLibraryCardResponseSchema states", () => {
    const studentInfo = {
      schoolName: "Farabi Anadolu Lisesi",
      schoolCode: "DZC-FARABI-AL",
      fullName: "Ayşe Çelik",
      schoolNumber: "101",
      grade: "10",
      section: "A",
    };

    expect(
      myLibraryCardResponseSchema.parse({
        status: "active",
        student: studentInfo,
        cardId: "22222222-2222-4222-8222-222222222222",
        issuedAt: "2026-12-18T10:00:00.000Z",
        maskedToken: "••••WXYZ",
        cardToken: "frb_card_12345678901234567890WXYZ",
      }).status,
    ).toBe("active");

    expect(
      myLibraryCardResponseSchema.parse({
        status: "revoked",
        student: studentInfo,
        revokedAt: "2026-12-18T11:00:00.000Z",
        message: "Kütüphane kartınız iptal edilmiştir.",
      }).status,
    ).toBe("revoked");

    expect(
      myLibraryCardResponseSchema.parse({
        status: "missing",
        student: null,
        message: "Kayıtlı öğrenci profili bulunamadı.",
      }).status,
    ).toBe("missing");
  });
});

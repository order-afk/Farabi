import { describe, expect, it } from "vitest";
import {
  barcodeLookupRequestSchema,
  barcodeLookupResponseSchema,
  catalogSearchQuerySchema,
  copiesListQuerySchema,
  createCopySchema,
  createLibraryUnitSchema,
  createMaterialSchema,
  paginatedMetaSchema,
  updateCopySchema,
  updateLibraryUnitSchema,
  updateMaterialSchema,
} from "./inventory-schemas";

const SAMPLE_UUID_1 = "11111111-1111-4111-8111-111111111111";
const SAMPLE_UUID_2 = "22222222-2222-4222-8222-222222222222";

describe("inventory-schemas", () => {
  describe("library unit schemas", () => {
    it("defaults unitType to main and trims name", () => {
      const parsed = createLibraryUnitSchema.parse({ name: "  Ana Kütüphane  " });
      expect(parsed).toEqual({ name: "Ana Kütüphane", unitType: "main" });
    });

    it("rejects empty updateLibraryUnitSchema payload", () => {
      const result = updateLibraryUnitSchema.safeParse({});
      expect(result.success).toBe(false);
    });
  });

  describe("createMaterialSchema & updateMaterialSchema", () => {
    it("normalizes valid ISBN-10 to ISBN-13 and defaults isLoanable=true for books", () => {
      const parsed = createMaterialSchema.parse({
        isbn: "0-306-40615-2",
        title: "Matematik 10",
        author: "MEB Komisyon",
        materialType: "book",
      });

      expect(parsed.isbn).toBe("9780306406157");
      expect(parsed.language).toBe("tr");
      expect(parsed.isLoanable).toBe(true);
    });

    it("defaults isLoanable=false for reference and periodical materials", () => {
      const refParsed = createMaterialSchema.parse({
        title: "Türkçe Büyük Sözlük",
        author: "TDK",
        materialType: "reference",
      });
      expect(refParsed.isLoanable).toBe(false);

      const perParsed = createMaterialSchema.parse({
        title: "Bilim ve Teknik",
        author: "TÜBİTAK",
        materialType: "periodical",
      });
      expect(perParsed.isLoanable).toBe(false);

      const overrideParsed = createMaterialSchema.parse({
        title: "Özel Başvuru",
        author: "Komisyon",
        materialType: "reference",
        isLoanable: true,
      });
      expect(overrideParsed.isLoanable).toBe(true);
    });

    it("rejects corrupted ISBN-13 checksum", () => {
      const result = createMaterialSchema.safeParse({
        isbn: "9780306406158",
        title: "Bozuk ISBN Kitabı",
        author: "Test Yazar",
        materialType: "book",
      });
      expect(result.success).toBe(false);
    });

    it("treats blank optional ISBN as undefined on create and null on update", () => {
      const created = createMaterialSchema.parse({
        isbn: "   ",
        title: "ISBNsiz Kitap",
        author: "Yazar",
        materialType: "book",
      });
      expect(created.isbn).toBeUndefined();

      const updated = updateMaterialSchema.parse({ isbn: "" });
      expect(updated.isbn).toBeNull();
    });
  });

  describe("catalogSearchQuerySchema & copiesListQuerySchema", () => {
    it("enforces pagination defaults and limit <= 100", () => {
      const parsed = catalogSearchQuerySchema.parse({});
      expect(parsed.page).toBe(1);
      expect(parsed.limit).toBe(25);

      const tooLarge = catalogSearchQuerySchema.safeParse({ limit: "101" });
      expect(tooLarge.success).toBe(false);
    });

    it("coerces includeDeleted query param cleanly", () => {
      expect(copiesListQuerySchema.parse({}).includeDeleted).toBe(false);
      expect(
        copiesListQuerySchema.parse({ includeDeleted: "true" }).includeDeleted,
      ).toBe(true);
      expect(
        copiesListQuerySchema.parse({ includeDeleted: "false" }).includeDeleted,
      ).toBe(false);
    });
  });

  describe("createCopySchema & updateCopySchema", () => {
    it("normalizes valid alphanumeric assetNumber to uppercase", () => {
      const parsed = createCopySchema.parse({
        schoolMaterialId: SAMPLE_UUID_1,
        unitId: SAMPLE_UUID_2,
        assetNumber: " frb-2026-001 ",
      });
      expect(parsed.assetNumber).toBe("FRB-2026-001");
    });

    it("treats omitted or blank assetNumber as undefined for auto-generation", () => {
      const parsed = createCopySchema.parse({
        schoolMaterialId: SAMPLE_UUID_1,
        unitId: SAMPLE_UUID_2,
        assetNumber: "   ",
      });
      expect(parsed.assetNumber).toBeUndefined();
    });

    it("rejects ISBN or student card token as assetNumber", () => {
      const isbnAttempt = createCopySchema.safeParse({
        schoolMaterialId: SAMPLE_UUID_1,
        unitId: SAMPLE_UUID_2,
        assetNumber: "9780306406157",
      });
      expect(isbnAttempt.success).toBe(false);

      const cardAttempt = createCopySchema.safeParse({
        schoolMaterialId: SAMPLE_UUID_1,
        unitId: SAMPLE_UUID_2,
        assetNumber: "frb_card_1234567890abcdef",
      });
      expect(cardAttempt.success).toBe(false);
    });

    it("rejects empty updateCopySchema", () => {
      expect(updateCopySchema.safeParse({}).success).toBe(false);
    });
  });

  describe("barcodeLookup schemas & paginatedMetaSchema", () => {
    it("validates lookup request and all discriminated union branches", () => {
      expect(barcodeLookupRequestSchema.parse({ code: "  FRB-000001 " })).toEqual({
        code: "FRB-000001",
      });

      const unknownResp = barcodeLookupResponseSchema.parse({
        kind: "UNKNOWN",
        rawCode: "???",
        message: "Tanımlanamayan barkod formatı.",
      });
      expect(unknownResp.kind).toBe("UNKNOWN");

      const studentResp = barcodeLookupResponseSchema.parse({
        kind: "STUDENT_CARD",
        student: {
          id: SAMPLE_UUID_1,
          schoolNumber: "1042",
          fullName: "Sentetik Öğrenci",
          grade: "10",
          section: "A",
          isActive: true,
        },
      });
      expect(studentResp.kind).toBe("STUDENT_CARD");

      const meta = paginatedMetaSchema.parse({
        page: 1,
        limit: 25,
        total: 52,
        totalPages: 3,
      });
      expect(meta.totalPages).toBe(3);
    });
  });
});

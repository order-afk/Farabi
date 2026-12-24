import { describe, expect, it } from "vitest";
import { AUDIT_ACTION_LABELS_TR, updateSchoolPolicySchema } from "./reports-schemas";
import {
  batchCreateShelvesGridInputSchema,
  createShelfLocationInputSchema,
  kioskShelfResponseSchema,
  normalizeShelfCode,
  parseShelfQrPayload,
  SHELF_BATCH_MAX_COUNT,
} from "./shelf-kiosk-schemas";

const UNIT_ID = "11111111-1111-4111-8111-111111111111";

describe("shelf-kiosk-schemas", () => {
  it("normalizes shelf codes cleanly", () => {
    expect(normalizeShelfCode("  a1 ")).toBe("A1");
    expect(normalizeShelfCode("tarih 1")).toBe("TARIH-1");
  });

  it("validates single shelf creation", () => {
    const parsed = createShelfLocationInputSchema.parse({
      libraryUnitId: UNIT_ID,
      code: " b2 ",
      label: "Türk Edebiyatı",
    });
    expect(parsed.code).toBe("B2");
    expect(parsed.label).toBe("Türk Edebiyatı");
  });

  it("validates batch grid generator and caps count at 120", () => {
    const ok = batchCreateShelvesGridInputSchema.parse({
      libraryUnitId: UNIT_ID,
      startRow: "a",
      endRow: "c",
      startCol: 1,
      endCol: 4,
    });
    expect(ok.startRow).toBe("A");
    expect(ok.endRow).toBe("C");

    const tooMany = batchCreateShelvesGridInputSchema.safeParse({
      libraryUnitId: UNIT_ID,
      startRow: "A",
      endRow: "H", // 8 rows
      startCol: 1,
      endCol: 20, // 20 cols => 160 > 120
    });
    expect(tooMany.success).toBe(false);
    if (!tooMany.success) {
      expect(tooMany.error.issues[0]?.message).toContain(String(SHELF_BATCH_MAX_COUNT));
    }
  });

  it("parses FARABI-SHELF and kiosk URL QR payloads", () => {
    expect(parseShelfQrPayload("FARABI-SHELF:B2")).toEqual({
      schoolCode: null,
      shelfCode: "B2",
    });
    expect(parseShelfQrPayload("FARABI-SHELF:DZC-FARABI-AL:A3")).toEqual({
      schoolCode: "DZC-FARABI-AL",
      shelfCode: "A3",
    });
    expect(
      parseShelfQrPayload("https://lib.farabi.local/?kiosk=DZC-FARABI-AL&shelf=b4"),
    ).toEqual({
      schoolCode: "DZC-FARABI-AL",
      shelfCode: "B4",
    });
    expect(parseShelfQrPayload("/?kiosk=DZC-FARABI-AL&shelf=C1")).toEqual({
      schoolCode: "DZC-FARABI-AL",
      shelfCode: "C1",
    });
    expect(parseShelfQrPayload("9789750719387")).toBeNull();
  });

  it("preserves omitted kioskEnabled on partial policy PATCH", () => {
    const parsed = updateSchoolPolicySchema.parse({ loanPeriodDays: 21 });
    expect("kioskEnabled" in parsed).toBe(false);
  });

  it("defines Turkish audit action labels for shelf operations", () => {
    expect(AUDIT_ACTION_LABELS_TR.SHELF_CREATED).toBe("Fiziksel Raf Eklendi");
    expect(AUDIT_ACTION_LABELS_TR.SHELF_BATCH_CREATED).toBe(
      "Toplu Raf Dizisi Oluşturuldu",
    );
    expect(AUDIT_ACTION_LABELS_TR.SHELF_STICKERS_PDF_GENERATED).toBe(
      "Raf QR Sticker PDF Üretildi",
    );
  });

  it("accepts only book fields and a calendar day in a kiosk shelf lookup", () => {
    const book = {
      materialId: UNIT_ID,
      title: "Sentetik Kitap",
      author: null,
      hasCover: false,
      coverVersion: null,
      shelfCode: "B2",
    };
    const response = (loaned: object) => ({
      schoolCode: "DZC-FARABI-AL",
      shelfCode: "B2",
      available: { items: [book], total: 1 },
      onLoan: { items: [loaned], total: 1 },
    });
    const isValid = (loaned: object) =>
      kioskShelfResponseSchema.safeParse(response(loaned)).success;

    expect(isValid({ ...book, dueDate: "2027-01-20" })).toBe(true);
    expect(isValid(book)).toBe(false);
    expect(isValid({ ...book, dueDate: "2027-01-20T09:00:00.000Z" })).toBe(false);
    expect(isValid({ ...book, dueDate: "2027-01-20", loanId: UNIT_ID })).toBe(false);
  });
});

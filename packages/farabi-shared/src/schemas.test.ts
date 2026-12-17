import { describe, expect, it } from "vitest";
import { MEB_DEFAULT_SETTINGS } from "./constants";
import {
  apiErrorEnvelopeSchema,
  barcodeScanInputSchema,
  mebExcelRowSchema,
  paginationQuerySchema,
  schoolSettingsSchema,
} from "./schemas";

describe("schoolSettingsSchema", () => {
  it("applies MEB baseline defaults when given an empty object", () => {
    expect(schoolSettingsSchema.parse({})).toEqual(MEB_DEFAULT_SETTINGS);
  });

  it("rejects Excel import limits exceeding 500 rows", () => {
    expect(() =>
      schoolSettingsSchema.parse({ maxExcelImportRows: 501 }),
    ).toThrow();
  });
});

describe("paginationQuerySchema", () => {
  it("defaults to page 1 and limit 25 and coerces query string numbers", () => {
    expect(paginationQuerySchema.parse({})).toEqual({ page: 1, limit: 25 });
    expect(paginationQuerySchema.parse({ page: "3", limit: "100" })).toEqual({
      page: 3,
      limit: 100,
    });
  });

  it("rejects page < 1, limit > 100, and empty strings", () => {
    expect(() => paginationQuerySchema.parse({ page: 0 })).toThrow();
    expect(() => paginationQuerySchema.parse({ limit: 0 })).toThrow();
    expect(() => paginationQuerySchema.parse({ limit: 101 })).toThrow();
    expect(() => paginationQuerySchema.parse({ page: "" })).toThrow();
  });
});

describe("apiErrorEnvelopeSchema & barcodeScanInputSchema", () => {
  it("validates Turkish API error envelopes", () => {
    const parsed = apiErrorEnvelopeSchema.parse({
      error: {
        code: "COPY_ALREADY_LOANED",
        message: "Bu kitap nüshası şu anda başka bir kullanıcıya ödünç verilmiş.",
        details: { copyId: "123" },
      },
    });
    expect(parsed.error.code).toBe("COPY_ALREADY_LOANED");
  });

  it("trims barcode scan input and rejects blank payloads", () => {
    expect(barcodeScanInputSchema.parse({ code: "  FRB-000001  " })).toEqual({
      code: "FRB-000001",
    });
    expect(() => barcodeScanInputSchema.parse({ code: "   " })).toThrow();
  });
});

describe("mebExcelRowSchema", () => {
  it("validates a complete 6-column MEB Excel row and normalizes ISBN-10 to ISBN-13", () => {
    const parsed = mebExcelRowSchema.parse({
      ISBN: "0-8044-2957-X",
      Demirbaş: "frb-000142",
      "Basım yılı": "2022",
      Başlık: "  Yunus Emre Divanı  ",
      "Basım sayısı": "3",
      Yayınevi: "  Kültür Yayınları ",
    });

    expect(parsed).toEqual({
      ISBN: "9780804429573",
      Demirbaş: "FRB-000142",
      "Basım yılı": 2022,
      Başlık: "Yunus Emre Divanı",
      "Basım sayısı": 3,
      Yayınevi: "Kültür Yayınları",
    });
  });

  it("allows blank Demirbaş (for auto-generation) and blank ISBN (for pre-ISBN classics)", () => {
    const parsed = mebExcelRowSchema.parse({
      ISBN: "   ",
      Demirbaş: "",
      "Basım yılı": 1965,
      Başlık: "Seçme Hikâyeler",
      "Basım sayısı": 1,
      Yayınevi: "Millî Eğitim Basımevi",
    });

    expect(parsed.ISBN).toBeUndefined();
    expect(parsed.Demirbaş).toBeUndefined();
  });

  it("accepts string numeric/short asset codes (preserving leading zeros) and normalizes lowercase to uppercase", () => {
    for (const [input, expected] of [
      ["00404", "00404"],
      ["12345", "12345"],
      ["ab1", "AB1"],
      ["7", "7"],
      ["000123", "000123"],
    ] as const) {
      const parsed = mebExcelRowSchema.parse({
        ISBN: "0306406152",
        Demirbaş: input,
        "Basım yılı": 2024,
        Başlık: "Klasik Eser",
        "Basım sayısı": 2,
        Yayınevi: "Örnek Yayınevi",
      });

      expect(parsed.ISBN).toBe("9780306406157");
      expect(parsed.Demirbaş).toBe(expected);
    }
  });

  it("rejects raw numeric ISBN and Demirbaş Excel cells with a Turkish Text/Metin message", () => {
    const numericIsbnResult = mebExcelRowSchema.safeParse({
      ISBN: 306406152,
      Demirbaş: "000123",
      "Basım yılı": 2024,
      Başlık: "Sayısal ISBN",
      "Basım sayısı": 1,
      Yayınevi: "Örnek Yayınevi",
    });
    expect(numericIsbnResult.success).toBe(false);
    if (!numericIsbnResult.success) {
      expect(numericIsbnResult.error.issues[0]?.message).toContain("Metin");
    }

    const numericAssetResult = mebExcelRowSchema.safeParse({
      ISBN: "9789750719387",
      Demirbaş: 123,
      "Basım yılı": 2024,
      Başlık: "Sayısal Demirbaş",
      "Basım sayısı": 1,
      Yayınevi: "Örnek Yayınevi",
    });
    expect(numericAssetResult.success).toBe(false);
    if (!numericAssetResult.success) {
      expect(numericAssetResult.error.issues[0]?.message).toContain("Metin");
    }
  });

  it("rejects Demirbaş values that parseBarcode classifies as ISBN or UNKNOWN (e.g., 12345-6789X)", () => {
    expect(() =>
      mebExcelRowSchema.parse({
        ISBN: "9780306406157",
        Demirbaş: "12345-6789X",
        "Basım yılı": 2020,
        Başlık: "ISBN Gibi Demirbaş",
        "Basım sayısı": 1,
        Yayınevi: "Test",
      }),
    ).toThrow();

    expect(() =>
      mebExcelRowSchema.parse({
        ISBN: "9780306406157",
        Demirbaş: "9780306406158",
        "Basım yılı": 2020,
        Başlık: "Bozuk ISBN Demirbaş",
        "Basım sayısı": 1,
        Yayınevi: "Test",
      }),
    ).toThrow();
  });

  it("rejects corrupted ISBNs, invalid publication years, empty titles, and malformed Demirbaş", () => {
    expect(() =>
      mebExcelRowSchema.parse({
        ISBN: "9780306406158",
        Demirbaş: "FRB-001",
        "Basım yılı": 2020,
        Başlık: "Hatalı ISBN",
        "Basım sayısı": 1,
        Yayınevi: "Test",
      }),
    ).toThrow();

    expect(() =>
      mebExcelRowSchema.parse({
        ISBN: "9780306406157",
        Demirbaş: "-INVALID--CODE-",
        "Basım yılı": 2020,
        Başlık: "Hatalı Demirbaş",
        "Basım sayısı": 1,
        Yayınevi: "Test",
      }),
    ).toThrow();

    expect(() =>
      mebExcelRowSchema.parse({
        ISBN: "9780306406157",
        "Basım yılı": 1300,
        Başlık: "Hatalı Yıl",
        "Basım sayısı": 1,
        Yayınevi: "Test",
      }),
    ).toThrow();

    expect(() =>
      mebExcelRowSchema.parse({
        ISBN: "9780306406157",
        "Basım yılı": 2020,
        Başlık: "   ",
        "Basım sayısı": 1,
        Yayınevi: "Test",
      }),
    ).toThrow();
  });
});

import { describe, expect, it } from "vitest";
import {
  LABEL_PDF_MAX_COPIES,
  MEB_IMPORT_MAX_ROWS,
  MEB_TRANSFER_HEADERS,
  labelPdfRequestSchema,
  mebImportCommitRequestSchema,
  mebNormalizedRowSchema,
  normalizeMebHeader,
  resolveMebColumnKey,
} from "./transfer-schemas";

describe("MEB 6-Column transfer schemas", () => {
  it("exposes exact canonical 6 MEB Turkish headers", () => {
    expect(MEB_TRANSFER_HEADERS).toEqual([
      "Demirbaş No",
      "ISBN",
      "Eser Adı",
      "Yazar",
      "Yayınevi",
      "Yayın Yılı",
    ]);
  });

  it("normalizes Turkish diacritics, casing, and spacing for headers", () => {
    expect(normalizeMebHeader("  DEMİRBAŞ   NO  ")).toBe("demirbas no");
    expect(normalizeMebHeader("Yayın_Yılı")).toBe("yayin yili");
    expect(normalizeMebHeader("\uFEFFEser   Adı")).toBe("eser adi");

    expect(resolveMebColumnKey("DEMİRBAŞ NO")).toBe("assetNumber");
    expect(resolveMebColumnKey("Demirbaş")).toBe("assetNumber");
    expect(resolveMebColumnKey("ISBN-13")).toBe("isbn");
    expect(resolveMebColumnKey("Eser Adı")).toBe("title");
    expect(resolveMebColumnKey("Başlık")).toBe("title");
    expect(resolveMebColumnKey("Yazar")).toBe("author");
    expect(resolveMebColumnKey("Yayınevi")).toBe("publisher");
    expect(resolveMebColumnKey("Yayın Yılı")).toBe("publicationYear");
    expect(resolveMebColumnKey("Basım yılı")).toBe("publicationYear");
    expect(resolveMebColumnKey("Bilinmeyen Sütun")).toBeNull();
  });

  it("validates and normalizes valid MEB rows including ISBN-10 to ISBN-13 and uppercase asset code", () => {
    const parsed = mebNormalizedRowSchema.parse({
      assetNumber: "  frb-2026-001  ",
      isbn: "0-306-40615-2",
      title: "  Çalışkan Öğretmen  ",
      author: "  Ömer Seyfettin  ",
      publisher: "  İnkılap Kitabevi  ",
      publicationYear: "2024",
    });

    expect(parsed).toEqual({
      assetNumber: "FRB-2026-001",
      isbn: "9780306406157",
      title: "Çalışkan Öğretmen",
      author: "Ömer Seyfettin",
      publisher: "İnkılap Kitabevi",
      publicationYear: 2024,
    });
  });

  it("allows blank optional fields for auto-generation", () => {
    const parsed = mebNormalizedRowSchema.parse({
      assetNumber: "   ",
      isbn: "",
      title: "Kürk Mantolu Madonna",
      author: "Sabahattin Ali",
      publisher: "  ",
      publicationYear: "",
    });

    expect(parsed.assetNumber).toBeUndefined();
    expect(parsed.isbn).toBeUndefined();
    expect(parsed.publisher).toBeUndefined();
    expect(parsed.publicationYear).toBeUndefined();
  });

  it("rejects invalid asset codes, ISBN checksums, missing required fields, and out-of-range years", () => {
    expect(() =>
      mebNormalizedRowSchema.parse({
        assetNumber: "9780306406157",
        title: "Kitap",
        author: "Yazar",
      }),
    ).toThrow();

    expect(() =>
      mebNormalizedRowSchema.parse({
        isbn: "9780306406158",
        title: "Kitap",
        author: "Yazar",
      }),
    ).toThrow();

    expect(() =>
      mebNormalizedRowSchema.parse({
        title: "   ",
        author: "Yazar",
      }),
    ).toThrow();

    expect(() =>
      mebNormalizedRowSchema.parse({
        title: "Kitap",
        author: "Yazar",
        publicationYear: 1400,
      }),
    ).toThrow();

    expect(() =>
      mebNormalizedRowSchema.parse({
        title: "Kitap",
        author: "Yazar",
        publicationYear: new Date().getFullYear() + 5,
      }),
    ).toThrow();
  });

  it("validates commit request row cap and defaults", () => {
    const unitId = "11111111-1111-4111-8111-111111111111";
    const valid = mebImportCommitRequestSchema.parse({
      unitId,
      rows: [{ title: "Nutuk", author: "Mustafa Kemal Atatürk" }],
    });
    expect(valid.skipDuplicates).toBe(true);

    const tooMany = Array.from({ length: MEB_IMPORT_MAX_ROWS + 1 }, (_, i) => ({
      title: `Kitap ${i}`,
      author: "Yazar",
    }));
    expect(() =>
      mebImportCommitRequestSchema.parse({ unitId, rows: tooMany }),
    ).toThrow();
  });

  it("validates label PDF request defaults and 200-copy cap", () => {
    const parsed = labelPdfRequestSchema.parse({});
    expect(parsed.layout).toBe("a4_3x8");
    expect(parsed.includeSpineLabel).toBe(true);

    const tooManyIds = Array.from(
      { length: LABEL_PDF_MAX_COPIES + 1 },
      (_, i) =>
        `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    );
    expect(() =>
      labelPdfRequestSchema.parse({ copyIds: tooManyIds }),
    ).toThrow();
  });
});

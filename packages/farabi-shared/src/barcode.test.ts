import { describe, expect, it } from "vitest";
import { isbn10ToIsbn13, isValidEan13, parseBarcode } from "./barcode";

describe("isValidEan13", () => {
  it("accepts valid 978 and 979 EAN-13 codes", () => {
    expect(isValidEan13("9780306406157")).toBe(true);
    expect(isValidEan13("9789750719387")).toBe(true);
    expect(isValidEan13("9791032305690")).toBe(true);
  });

  it("rejects corrupted EAN-13 check digits and malformed lengths", () => {
    expect(isValidEan13("9780306406158")).toBe(false);
    expect(isValidEan13("9789750719380")).toBe(false);
    expect(isValidEan13("978030640615")).toBe(false);
    expect(isValidEan13("978-0306406157")).toBe(false);
    expect(isValidEan13("978030640615X")).toBe(false);
  });
});

describe("isbn10ToIsbn13", () => {
  it("converts valid ISBN-10 codes including uppercase and lowercase X check digits", () => {
    expect(isbn10ToIsbn13("0306406152")).toBe("9780306406157");
    expect(isbn10ToIsbn13("080442957X")).toBe("9780804429573");
    expect(isbn10ToIsbn13("0-8044-2957-x")).toBe("9780804429573");
  });

  it("returns null for invalid ISBN-10 checksums or malformed inputs", () => {
    expect(isbn10ToIsbn13("0306406153")).toBeNull();
    expect(isbn10ToIsbn13("0804429571")).toBeNull();
    expect(isbn10ToIsbn13("12345")).toBeNull();
    expect(isbn10ToIsbn13("ABCDEFGHIJ")).toBeNull();
  });
});

describe("parseBarcode", () => {
  it("classifies revocable frb_card_ student card tokens and preserves token case", () => {
    const token = "frb_card_9f8A7b6C5d4E3f2a_1B-2c";
    expect(parseBarcode(token)).toEqual({
      kind: "STUDENT_CARD",
      normalized: token,
      raw: token,
    });
  });

  it("rejects truncated or malformed frb_card_ tokens as UNKNOWN", () => {
    const shortCard = parseBarcode("frb_card_short123");
    expect(shortCard.kind).toBe("UNKNOWN");

    const upperPrefix = parseBarcode("FRB_CARD_9f8A7b6C5d4E3f2a1b2c");
    expect(upperPrefix.kind).toBe("UNKNOWN");
  });

  it("classifies valid 13-digit 978/979 ISBNs and strips hyphens", () => {
    expect(parseBarcode("978-975-07-1938-7")).toEqual({
      kind: "ISBN_13",
      normalized: "9789750719387",
      raw: "978-975-07-1938-7",
    });
  });

  it("rejects corrupted ISBN-13 and non-book EAN-13 barcodes as UNKNOWN instead of ASSET_CODE", () => {
    const badIsbn13 = parseBarcode("9780306406158");
    expect(badIsbn13.kind).toBe("UNKNOWN");

    const retailEan13 = parseBarcode("8690504012343");
    expect(retailEan13.kind).toBe("UNKNOWN");
  });

  it("converts valid ISBN-10 (with X check digit) to ISBN_13 with convertedFromIsbn10 flag", () => {
    expect(parseBarcode("0-8044-2957-X")).toEqual({
      kind: "ISBN_13",
      normalized: "9780804429573",
      raw: "0-8044-2957-X",
      convertedFromIsbn10: true,
    });
  });

  it("rejects corrupted ISBN-10 codes (including X suffix) as UNKNOWN", () => {
    expect(parseBarcode("080442958X").kind).toBe("UNKNOWN");
    expect(parseBarcode("0306406159").kind).toBe("UNKNOWN");
  });

  it("classifies alphanumeric school asset codes and normalizes to uppercase", () => {
    expect(parseBarcode("FRB-000142")).toEqual({
      kind: "ASSET_CODE",
      normalized: "FRB-000142",
      raw: "FRB-000142",
    });

    expect(parseBarcode("frt-taek234556")).toEqual({
      kind: "ASSET_CODE",
      normalized: "FRT-TAEK234556",
      raw: "frt-taek234556",
    });
  });

  it("strips surrounding whitespace and invisible USB HID control characters", () => {
    const raw = "\u0002\u200B  FRB-000001 \r\n\u0003";
    expect(parseBarcode(raw)).toEqual({
      kind: "ASSET_CODE",
      normalized: "FRB-000001",
      raw,
    });
  });

  it("rejects empty strings, pure digits, and unrecognized garbage input as UNKNOWN", () => {
    expect(parseBarcode("   \r\n\u0000 ").kind).toBe("UNKNOWN");
    expect(parseBarcode("12345678").kind).toBe("UNKNOWN");
    expect(parseBarcode("AB").kind).toBe("UNKNOWN");
    expect(parseBarcode("----").kind).toBe("UNKNOWN");
    expect(parseBarcode("http://example.com/?q=123").kind).toBe("UNKNOWN");
  });
});

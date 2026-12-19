import { describe, expect, it } from "vitest";
import { isValidEan13 } from "./barcode";
import {
  MAX_SCANNED_BARCODE_LENGTH,
  classifyScannedBarcode,
  isValidEan8,
  normalizeScannedBarcode,
} from "./barcode-scan";

describe("normalizeScannedBarcode", () => {
  it("strips control characters, zero-width markers, and whitespace", () => {
    expect(
      normalizeScannedBarcode(" \uFEFF\u0002FRB-2026-\t000001\r\n\u200B "),
    ).toBe("FRB-2026-000001");
  });

  it("caps excessively long inputs to MAX_SCANNED_BARCODE_LENGTH", () => {
    const raw = `  ${"A".repeat(MAX_SCANNED_BARCODE_LENGTH + 50)}  `;
    const normalized = normalizeScannedBarcode(raw);
    expect(normalized).toHaveLength(MAX_SCANNED_BARCODE_LENGTH);
    expect(normalized).toBe("A".repeat(MAX_SCANNED_BARCODE_LENGTH));
  });

  it("returns empty string for empty or whitespace-only inputs", () => {
    expect(normalizeScannedBarcode("")).toBe("");
    expect(normalizeScannedBarcode("   \n\t\u0000\u007F  ")).toBe("");
  });
});

describe("isValidEan8", () => {
  it("accepts valid EAN-8 codes", () => {
    expect(isValidEan8("96385074")).toBe(true);
    expect(isValidEan8("73513537")).toBe(true);
    expect(isValidEan8("00000000")).toBe(true);
  });

  it("rejects invalid check digits, non-digits, and wrong lengths", () => {
    expect(isValidEan8("96385075")).toBe(false);
    expect(isValidEan8("9638507")).toBe(false);
    expect(isValidEan8("963850741")).toBe(false);
    expect(isValidEan8("9638507X")).toBe(false);
    expect(isValidEan8("9638-5074")).toBe(false);
  });
});

describe("classifyScannedBarcode", () => {
  it("classifies student card tokens", () => {
    const token = "frb_card_synthetic_pilot_card_0001_alfa";
    expect(classifyScannedBarcode(` ${token}\n`)).toEqual({
      value: token,
      kind: "student_card",
    });
  });

  it("classifies FRB- copy barcodes", () => {
    expect(classifyScannedBarcode("  FRB-000001\r\n")).toEqual({
      value: "FRB-000001",
      kind: "copy_barcode",
    });
    expect(classifyScannedBarcode("FRB-2026-000042")).toEqual({
      value: "FRB-2026-000042",
      kind: "copy_barcode",
    });
  });

  it("classifies valid 978/979 ISBN-13 barcodes and rejects invalid checksums", () => {
    expect(isValidEan13("9789750719387")).toBe(true);
    expect(classifyScannedBarcode("9789750719387")).toEqual({
      value: "9789750719387",
      kind: "isbn13",
    });
    expect(classifyScannedBarcode("9791032305690")).toEqual({
      value: "9791032305690",
      kind: "isbn13",
    });
    // Bad check digit -> other
    expect(classifyScannedBarcode("9789750719388")).toEqual({
      value: "9789750719388",
      kind: "other",
    });
    // Non-book EAN-13 -> other
    expect(classifyScannedBarcode("4006381333931")).toEqual({
      value: "4006381333931",
      kind: "other",
    });
  });

  it("returns other for malformed, empty, or oversized payloads", () => {
    expect(classifyScannedBarcode("")).toEqual({ value: "", kind: "other" });
    expect(classifyScannedBarcode("UNKNOWN-CODE")).toEqual({
      value: "UNKNOWN-CODE",
      kind: "other",
    });
    const longInput = "X".repeat(500);
    expect(classifyScannedBarcode(longInput)).toEqual({
      value: "X".repeat(MAX_SCANNED_BARCODE_LENGTH),
      kind: "other",
    });
  });
});

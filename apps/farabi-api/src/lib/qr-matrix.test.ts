import { describe, expect, it } from "vitest";
import { encodeQrMatrix, QR_MAX_UTF8_BYTES } from "./qr-matrix";

const EXPECTED_FINDER: boolean[][] = [
  [true, true, true, true, true, true, true],
  [true, false, false, false, false, false, true],
  [true, false, true, true, true, false, true],
  [true, false, true, true, true, false, true],
  [true, false, true, true, true, false, true],
  [true, false, false, false, false, false, true],
  [true, true, true, true, true, true, true],
];

function assertFinderAt(
  matrix: boolean[][],
  topRow: number,
  leftCol: number,
): void {
  for (let r = 0; r < 7; r += 1) {
    for (let c = 0; c < 7; c += 1) {
      expect(matrix[topRow + r]![leftCol + c]).toBe(EXPECTED_FINDER[r]![c]);
    }
  }
}

describe("encodeQrMatrix (ISO/IEC 18004 zero-dep encoder)", () => {
  it("encodes short shelf payload into Version 1 (21x21) with valid finders and timing strips", () => {
    const matrix = encodeQrMatrix("SHELF:A1");
    expect(matrix.length).toBe(21);
    for (const row of matrix) {
      expect(row.length).toBe(21);
    }

    assertFinderAt(matrix, 0, 0);
    assertFinderAt(matrix, 0, 21 - 7);
    assertFinderAt(matrix, 21 - 7, 0);

    // Timing patterns alternate on row 6 and col 6 between indices 8..12
    for (let i = 8; i <= 12; i += 1) {
      expect(matrix[6]![i]).toBe(i % 2 === 0);
      expect(matrix[i]![6]).toBe(i % 2 === 0);
    }

    // Dark module for Version 1 is at (4*1 + 9, 8) = (13, 8)
    expect(matrix[13]![8]).toBe(true);
  });

  it("produces deterministic output across repeated calls", () => {
    const payload = "https://lib.farabi.local/?kiosk=DZC-FARABI-AL&shelf=B2";
    const m1 = encodeQrMatrix(payload);
    const m2 = encodeQrMatrix(payload);
    expect(m1).toEqual(m2);
    expect((m1.length - 17) % 4).toBe(0);
    expect(m1.length).toBeGreaterThanOrEqual(25);
    expect(m1.length).toBeLessThanOrEqual(41);
  });

  it("supports UTF-8 Turkish payloads up to version 6 capacity", () => {
    const matrix = encodeQrMatrix("FARABI-SHELF:DZC-FARABI-AL:Ş1");
    expect(matrix.length).toBeGreaterThanOrEqual(25);
    assertFinderAt(matrix, 0, 0);
    assertFinderAt(matrix, 0, matrix.length - 7);
    assertFinderAt(matrix, matrix.length - 7, 0);
  });

  it("rejects payloads exceeding Version 6 Level M capacity", () => {
    const tooLong = "A".repeat(QR_MAX_UTF8_BYTES + 1);
    expect(() => encodeQrMatrix(tooLong)).toThrow(/too long/i);
  });
});

import { describe, expect, it } from "vitest";
import {
  CODE128_PATTERNS,
  CODE128_START_B,
  CODE128_STOP,
  encodeCode128B,
} from "./code128";

describe("Code 128B encoder", () => {
  it("contains valid ISO/IEC 15417 pattern table invariants", () => {
    expect(CODE128_PATTERNS).toHaveLength(107);
    expect(new Set(CODE128_PATTERNS).size).toBe(107);

    // Symbols 0..105: 6 widths summing to 11, bar sum even, space sum odd
    for (let i = 0; i <= 105; i += 1) {
      const pattern = CODE128_PATTERNS[i]!;
      expect(pattern).toMatch(/^[1-4]{6}$/);
      const widths = [...pattern].map(Number);
      const total = widths.reduce((sum, w) => sum + w, 0);
      const barSum = widths[0]! + widths[2]! + widths[4]!;
      const spaceSum = widths[1]! + widths[3]! + widths[5]!;
      expect(total).toBe(11);
      expect(barSum % 2).toBe(0);
      expect(spaceSum % 2).toBe(1);
    }

    // Stop symbol 106: 7 widths summing to 13 ending with 2-module termination bar
    expect(CODE128_PATTERNS[CODE128_STOP]).toBe("2331112");
  });

  it("encodes reference vector 'Wikipedia' with exact modulo-103 checksum", () => {
    const result = encodeCode128B("Wikipedia");
    // Reference check:
    // Start B (104)
    // W(55)*1 + i(73)*2 + k(75)*3 + i(73)*4 + p(80)*5 + e(69)*6 + d(68)*7 + i(73)*8 + a(65)*9
    // = 55 + 146 + 225 + 292 + 400 + 414 + 476 + 584 + 585 = 3177
    // (104 + 3177) % 103 = 3281 % 103 = 88
    expect(result.codeValues[0]).toBe(CODE128_START_B);
    expect(result.codeValues[result.codeValues.length - 1]).toBe(CODE128_STOP);
    expect(result.checksum).toBe(88);
    expect(result.totalModules).toBe(11 * ("Wikipedia".length + 2) + 13);
    expect(result.modules).toHaveLength(result.totalModules);
    expect(result.quietZoneModules).toBeGreaterThanOrEqual(10);

    // Start B binary: 211214 -> 11010010000
    expect(result.modules.startsWith("11010010000")).toBe(true);
    // Stop binary: 2331112 -> 1100011101011
    expect(result.modules.endsWith("1100011101011")).toBe(true);
  });

  it("encodes reference vector 'Code 128' accurately", () => {
    const result = encodeCode128B("Code 128");
    // Start B=104, C=35, o=79, d=68, e=69, SP=0, 1=17, 2=18, 8=24
    // Weighted = 104 + 35*1 + 79*2 + 68*3 + 69*4 + 0*5 + 17*6 + 18*7 + 24*8
    // = 104 + 35 + 158 + 204 + 276 + 0 + 102 + 126 + 192 = 1197
    // 1197 % 103 = 64
    expect(result.checksum).toBe(64);
    expect(result.totalModules).toBe(11 * ("Code 128".length + 2) + 13);
  });

  it("encodes frb_card_ tokens and asset codes with contiguous bar geometry", () => {
    const token = "frb_card_synthetic_pilot_card_0001_alfa";
    const result = encodeCode128B(token);

    expect(result.totalModules).toBe(11 * (token.length + 2) + 13);
    expect(result.modules).toHaveLength(result.totalModules);
    expect(result.codeValues).toHaveLength(token.length + 3);

    // Reconstruct module string from bars array and assert exact equality
    const reconstructed = Array<string>(result.totalModules).fill("0");
    for (const bar of result.bars) {
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.width).toBeGreaterThan(0);
      expect(bar.x + bar.width).toBeLessThanOrEqual(result.totalModules);
      for (let x = bar.x; x < bar.x + bar.width; x += 1) {
        reconstructed[x] = "1";
      }
    }
    expect(reconstructed.join("")).toBe(result.modules);

    const assetResult = encodeCode128B("FRB-2026-000142");
    expect(assetResult.totalModules).toBe(
      11 * ("FRB-2026-000142".length + 2) + 13,
    );
  });

  it("enforces minimum quiet zone of 10 modules", () => {
    const result = encodeCode128B("FRB-1", 2);
    expect(result.quietZoneModules).toBe(10);
  });

  it("rejects empty and non-printable/non-ASCII inputs", () => {
    expect(() => encodeCode128B("")).toThrow();
    expect(() => encodeCode128B("FRB\n123")).toThrow();
    expect(() => encodeCode128B("FARABİ")).toThrow();
    expect(() => encodeCode128B("Türkçe")).toThrow();
    expect(() => encodeCode128B("abc\u007f")).toThrow();
  });
});

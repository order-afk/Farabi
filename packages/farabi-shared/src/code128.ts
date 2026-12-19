/**
 * Pure, zero-dependency ISO/IEC 15417 Code 128B barcode encoder.
 *
 * Encodes printable ASCII strings (0x20..0x7E) into exact bar/space module
 * sequences and integer-pixel SVG bar rectangles for offline rendering.
 */

export const CODE128_START_B = 104;
export const CODE128_STOP = 106;
export const CODE128_DEFAULT_QUIET_ZONE_MODULES = 10;

/**
 * ISO/IEC 15417 symbol width patterns (values 0..106).
 * Symbols 0..105 have 6 alternating bar/space widths summing to 11 modules.
 * Symbol 106 (Stop) has 7 alternating bar/space widths summing to 13 modules,
 * ending with the 2-module termination bar.
 */
export const CODE128_PATTERNS: readonly string[] = [
  "212222", // 0:  SP
  "222122", // 1:  !
  "222221", // 2:  "
  "121223", // 3:  #
  "121322", // 4:  $
  "131222", // 5:  %
  "122213", // 6:  &
  "122312", // 7:  '
  "132212", // 8:  (
  "221213", // 9:  )
  "221312", // 10: *
  "231212", // 11: +
  "112232", // 12: ,
  "122132", // 13: -
  "122231", // 14: .
  "113222", // 15: /
  "123122", // 16: 0
  "123221", // 17: 1
  "223211", // 18: 2
  "221132", // 19: 3
  "221231", // 20: 4
  "213212", // 21: 5
  "223112", // 22: 6
  "312131", // 23: 7
  "311222", // 24: 8
  "321122", // 25: 9
  "321221", // 26: :
  "312212", // 27: ;
  "322112", // 28: <
  "322211", // 29: =
  "212123", // 30: >
  "212321", // 31: ?
  "232121", // 32: @
  "111323", // 33: A
  "131123", // 34: B
  "131321", // 35: C
  "112313", // 36: D
  "132113", // 37: E
  "132311", // 38: F
  "211313", // 39: G
  "231113", // 40: H
  "231311", // 41: I
  "112133", // 42: J
  "112331", // 43: K
  "132131", // 44: L
  "113123", // 45: M
  "113321", // 46: N
  "133121", // 47: O
  "313121", // 48: P
  "211331", // 49: Q
  "231131", // 50: R
  "213113", // 51: S
  "213311", // 52: T
  "213131", // 53: U
  "311123", // 54: V
  "311321", // 55: W
  "331121", // 56: X
  "312113", // 57: Y
  "312311", // 58: Z
  "332111", // 59: [
  "314111", // 60: \
  "221411", // 61: ]
  "431111", // 62: ^
  "111224", // 63: _
  "111422", // 64: `
  "121124", // 65: a
  "121421", // 66: b
  "141122", // 67: c
  "141221", // 68: d
  "112214", // 69: e
  "112412", // 70: f
  "122114", // 71: g
  "122411", // 72: h
  "142112", // 73: i
  "142211", // 74: j
  "241211", // 75: k
  "221114", // 76: l
  "413111", // 77: m
  "241112", // 78: n
  "134111", // 79: o
  "111242", // 80: p
  "121142", // 81: q
  "121241", // 82: r
  "114212", // 83: s
  "124112", // 84: t
  "124211", // 85: u
  "411212", // 86: v
  "421112", // 87: w
  "421211", // 88: x
  "212141", // 89: y
  "214121", // 90: z
  "412121", // 91: {
  "111143", // 92: |
  "111341", // 93: }
  "131141", // 94: ~
  "114113", // 95: DEL / FNC3 (B)
  "114311", // 96: FNC3
  "411113", // 97: FNC2
  "411311", // 98: SHIFT A
  "113141", // 99: CODE C
  "114131", // 100: FNC4
  "311141", // 101: CODE A
  "411131", // 102: FNC1
  "211412", // 103: START A
  "211214", // 104: START B
  "211232", // 105: START C
  "2331112", // 106: STOP (13 modules)
];

export interface Code128Bar {
  /** Starting module offset relative to the beginning of Start Code B (0-based). */
  x: number;
  /** Bar width in modules. */
  width: number;
}

export interface Code128BResult {
  /** Binary module string ('1' = bar, '0' = space), excluding quiet zones. */
  modules: string;
  /** Total symbol module width (excluding quiet zones): 11 * (len + 2) + 13. */
  totalModules: number;
  /** Recommended minimum quiet zone width on each horizontal side (>= 10 modules). */
  quietZoneModules: number;
  /** Calculated modulo-103 checksum symbol value (0..102). */
  checksum: number;
  /** Symbol code values in emission order: [104, ...data, checksum, 106]. */
  codeValues: readonly number[];
  /** Consolidated bar rectangles for crisp integer-pixel SVG rendering. */
  bars: readonly Code128Bar[];
}

function assertPrintableAscii(value: string): void {
  if (value.length === 0) {
    throw new Error("Code 128B barkod değeri boş olamaz.");
  }

  for (let i = 0; i < value.length; i += 1) {
    const charCode = value.charCodeAt(i);
    if (charCode < 0x20 || charCode > 0x7e) {
      throw new Error(
        `Code 128B yalnızca yazdırılabilir ASCII (0x20-0x7E) karakterlerini destekler. Geçersiz konum: ${i}.`,
      );
    }
  }
}

/**
 * Encodes a non-empty printable ASCII string using ISO/IEC 15417 Code 128B.
 */
export function encodeCode128B(
  value: string,
  quietZoneModules: number = CODE128_DEFAULT_QUIET_ZONE_MODULES,
): Code128BResult {
  assertPrintableAscii(value);

  const normalizedQuietZone = Math.max(
    CODE128_DEFAULT_QUIET_ZONE_MODULES,
    Math.floor(quietZoneModules),
  );

  const codeValues: number[] = [CODE128_START_B];
  let weightedSum = CODE128_START_B;

  for (let i = 0; i < value.length; i += 1) {
    const codeValue = value.charCodeAt(i) - 32;
    const position = i + 1;
    codeValues.push(codeValue);
    weightedSum += codeValue * position;
  }

  const checksum = weightedSum % 103;
  codeValues.push(checksum);
  codeValues.push(CODE128_STOP);

  let modules = "";
  const bars: Code128Bar[] = [];
  let cursor = 0;

  for (const codeValue of codeValues) {
    const pattern = CODE128_PATTERNS[codeValue];
    if (!pattern) {
      throw new Error(`Geçersiz Code 128 sembol değeri: ${codeValue}`);
    }

    for (let i = 0; i < pattern.length; i += 1) {
      const width = pattern.charCodeAt(i) - 48;
      const isBar = i % 2 === 0;
      modules += (isBar ? "1" : "0").repeat(width);
      if (isBar) {
        bars.push({ x: cursor, width });
      }
      cursor += width;
    }
  }

  return {
    modules,
    totalModules: cursor,
    quietZoneModules: normalizedQuietZone,
    checksum,
    codeValues,
    bars,
  };
}

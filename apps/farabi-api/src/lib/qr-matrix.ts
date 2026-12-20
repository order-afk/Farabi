/**
 * Zero-dependency pure TypeScript ISO/IEC 18004 QR Code matrix encoder.
 *
 * Scope:
 * - Byte mode (UTF-8)
 * - Error Correction Level M (15%)
 * - Versions 1 through 6 (21x21 up to 41x41, max 106 UTF-8 bytes)
 * - GF(256) Reed-Solomon ECC (primitive polynomial 0x11d)
 * - Best-penalty mask selection across masks 0..7
 *
 * Returns a square boolean[][] matrix where `true` = dark module, `false` = light module.
 * Callers rendering the matrix must add a 4-module white quiet zone on all sides.
 */

interface VersionSpec {
  version: number;
  size: number;
  dataCodewords: number;
  ecCodewordsPerBlock: number;
  blocksGroup1: number;
  dataCodewordsGroup1: number;
  blocksGroup2: number;
  dataCodewordsGroup2: number;
  alignmentCenters: readonly number[];
}

// ISO/IEC 18004 Table 9 (Error Correction Level M, Versions 1..6)
const VERSION_SPECS: readonly VersionSpec[] = [
  {
    version: 1,
    size: 21,
    dataCodewords: 16,
    ecCodewordsPerBlock: 10,
    blocksGroup1: 1,
    dataCodewordsGroup1: 16,
    blocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [],
  },
  {
    version: 2,
    size: 25,
    dataCodewords: 28,
    ecCodewordsPerBlock: 16,
    blocksGroup1: 1,
    dataCodewordsGroup1: 28,
    blocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [6, 18],
  },
  {
    version: 3,
    size: 29,
    dataCodewords: 44,
    ecCodewordsPerBlock: 26,
    blocksGroup1: 1,
    dataCodewordsGroup1: 44,
    blocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [6, 22],
  },
  {
    version: 4,
    size: 33,
    dataCodewords: 64,
    ecCodewordsPerBlock: 18,
    blocksGroup1: 2,
    dataCodewordsGroup1: 32,
    blocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [6, 26],
  },
  {
    version: 5,
    size: 37,
    dataCodewords: 86,
    ecCodewordsPerBlock: 24,
    blocksGroup1: 2,
    dataCodewordsGroup1: 43,
    blocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [6, 30],
  },
  {
    version: 6,
    size: 41,
    dataCodewords: 108,
    ecCodewordsPerBlock: 16,
    blocksGroup1: 4,
    dataCodewordsGroup1: 27,
    blocksGroup2: 0,
    dataCodewordsGroup2: 0,
    alignmentCenters: [6, 34],
  },
];

// Byte mode overhead: 4-bit mode indicator + 8-bit length indicator (versions 1..9) = 12 bits -> 2 bytes.
// Max UTF-8 byte capacity per version at Level M is dataCodewords - 2.
export const QR_MAX_UTF8_BYTES = VERSION_SPECS[VERSION_SPECS.length - 1]!.dataCodewords - 2; // 106

// GF(256) log/exp tables with primitive polynomial 0x11d (285)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) {
      x ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255]!;
  }
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function polyMul(a: Uint8Array, b: Uint8Array): Uint8Array {
  const result = new Uint8Array(a.length + b.length - 1);
  for (let i = 0; i < a.length; i += 1) {
    for (let j = 0; j < b.length; j += 1) {
      result[i + j] = (result[i + j] ?? 0) ^ gfMul(a[i]!, b[j]!);
    }
  }
  return result;
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly: Uint8Array = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    poly = polyMul(poly, new Uint8Array([1, GF_EXP[i]!]));
  }
  return poly;
}

function rsComputeEcc(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGeneratorPoly(ecCount);
  const msg = new Uint8Array(data.length + ecCount);
  msg.set(data, 0);

  for (let i = 0; i < data.length; i += 1) {
    const coef = msg[i]!;
    if (coef !== 0) {
      for (let j = 1; j < gen.length; j += 1) {
        msg[i + j] = (msg[i + j] ?? 0) ^ gfMul(gen[j]!, coef);
      }
    }
  }

  return msg.slice(data.length);
}

function selectVersion(byteLength: number): VersionSpec {
  for (const spec of VERSION_SPECS) {
    // 4 bits mode + 8 bits len + 8*byteLength bits <= dataCodewords * 8
    const requiredBytes = Math.ceil((12 + byteLength * 8) / 8);
    if (requiredBytes <= spec.dataCodewords) {
      return spec;
    }
  }
  throw new Error(
    `QR payload too long (${byteLength} bytes). Maximum supported is ${QR_MAX_UTF8_BYTES} UTF-8 bytes.`,
  );
}

function buildDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const bits: number[] = [];
  const pushBits = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i -= 1) {
      bits.push((value >>> i) & 1);
    }
  };

  // Byte mode indicator: 0100
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for versions 1..9)
  pushBits(bytes.length, 8);
  // Payload bytes
  for (let i = 0; i < bytes.length; i += 1) {
    pushBits(bytes[i]!, 8);
  }

  const maxBits = spec.dataCodewords * 8;
  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, maxBits - bits.length);
  pushBits(0, terminatorLen);

  // Align to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(spec.dataCodewords);
  let cwIndex = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) {
      byte = (byte << 1) | (bits[i + b] ?? 0);
    }
    codewords[cwIndex] = byte;
    cwIndex += 1;
  }

  // Pad bytes alternating 0xEC, 0x11
  let padToggle = 0;
  while (cwIndex < spec.dataCodewords) {
    codewords[cwIndex] = padToggle % 2 === 0 ? 0xec : 0x11;
    padToggle += 1;
    cwIndex += 1;
  }

  return codewords;
}

function buildInterleavedCodewords(
  dataCodewords: Uint8Array,
  spec: VersionSpec,
): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.blocksGroup1; i += 1) {
    const block = dataCodewords.slice(offset, offset + spec.dataCodewordsGroup1);
    offset += spec.dataCodewordsGroup1;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEcc(block, spec.ecCodewordsPerBlock));
  }

  for (let i = 0; i < spec.blocksGroup2; i += 1) {
    const block = dataCodewords.slice(offset, offset + spec.dataCodewordsGroup2);
    offset += spec.dataCodewordsGroup2;
    dataBlocks.push(block);
    ecBlocks.push(rsComputeEcc(block, spec.ecCodewordsPerBlock));
  }

  const out: number[] = [];
  const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const block of dataBlocks) {
      if (i < block.length) {
        out.push(block[i]!);
      }
    }
  }
  for (let i = 0; i < spec.ecCodewordsPerBlock; i += 1) {
    for (const block of ecBlocks) {
      if (i < block.length) {
        out.push(block[i]!);
      }
    }
  }

  return Uint8Array.from(out);
}

function createEmptyGrid(size: number): boolean[][] {
  return Array.from({ length: size }, () => Array<boolean>(size).fill(false));
}

function placeFinderPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  row: number,
  col: number,
): void {
  const size = modules.length;
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const inOuterBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      const inSeparator = dr === -1 || dr === 7 || dc === -1 || dc === 7;
      modules[r]![c] = !inSeparator && (inOuterBorder || inCenter);
      isFunction[r]![c] = true;
    }
  }
}

function placeAlignmentPattern(
  modules: boolean[][],
  isFunction: boolean[][],
  centerRow: number,
  centerCol: number,
): void {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      modules[centerRow + dr]![centerCol + dc] = dist !== 1;
      isFunction[centerRow + dr]![centerCol + dc] = true;
    }
  }
}

function drawFunctionPatterns(
  modules: boolean[][],
  isFunction: boolean[][],
  spec: VersionSpec,
): void {
  const size = spec.size;

  // Finder patterns + separators
  placeFinderPattern(modules, isFunction, 0, 0);
  placeFinderPattern(modules, isFunction, 0, size - 7);
  placeFinderPattern(modules, isFunction, size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    modules[6]![i] = dark;
    isFunction[6]![i] = true;
    modules[i]![6] = dark;
    isFunction[i]![6] = true;
  }

  // Alignment patterns (skip corners overlapping finder patterns)
  const centers = spec.alignmentCenters;
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const r = centers[i]!;
      const c = centers[j]!;
      if (isFunction[r]![c]) continue;
      placeAlignmentPattern(modules, isFunction, r, c);
    }
  }

  // Reserve format info areas (will be filled after masking)
  for (let i = 0; i <= 8; i += 1) {
    if (i !== 6) {
      isFunction[8]![i] = true;
      isFunction[i]![8] = true;
    }
  }
  for (let i = 0; i < 8; i += 1) {
    isFunction[8]![size - 1 - i] = true;
    isFunction[size - 1 - i]![8] = true;
  }
  // Dark module
  modules[4 * spec.version + 9]![8] = true;
  isFunction[4 * spec.version + 9]![8] = true;
}

function placeDataBits(
  modules: boolean[][],
  isFunction: boolean[][],
  codewords: Uint8Array,
): void {
  const size = modules.length;
  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5; // Skip vertical timing strip
    }
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j += 1) {
        const col = right - j;
        if (isFunction[row]![col]) continue;
        let bit = false;
        if (bitIndex < totalBits) {
          const byte = codewords[bitIndex >>> 3]!;
          bit = ((byte >>> (7 - (bitIndex & 7))) & 1) === 1;
          bitIndex += 1;
        }
        modules[row]![col] = bit;
      }
    }
    upward = !upward;
  }
}

function shouldFlipMask(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function computeFormatBits(mask: number): number {
  // Error Correction Level M format indicator bits = 00
  const data = (0b00 << 3) | mask;
  let rem = data << 10;
  const gen = 0b10100110111;
  for (let i = 14; i >= 10; i -= 1) {
    if ((rem >>> i) & 1) {
      rem ^= gen << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0b101010000010010;
}

function writeFormatInfo(modules: boolean[][], mask: number): void {
  const size = modules.length;
  const bits = computeFormatBits(mask);

  // Copy 1: around top-left finder
  for (let i = 0; i <= 5; i += 1) {
    modules[8]![i] = ((bits >>> i) & 1) === 1;
  }
  modules[8]![7] = ((bits >>> 6) & 1) === 1;
  modules[8]![8] = ((bits >>> 7) & 1) === 1;
  modules[7]![8] = ((bits >>> 8) & 1) === 1;
  for (let i = 9; i < 15; i += 1) {
    modules[14 - i]![8] = ((bits >>> i) & 1) === 1;
  }

  // Copy 2: bottom-left vertical & top-right horizontal
  for (let i = 0; i <= 6; i += 1) {
    modules[size - 1 - i]![8] = ((bits >>> i) & 1) === 1;
  }
  for (let i = 7; i < 15; i += 1) {
    modules[8]![size - 15 + i] = ((bits >>> i) & 1) === 1;
  }
}

function computePenalty(modules: boolean[][]): number {
  const size = modules.length;
  let penalty = 0;

  // Rule 1: 5+ consecutive same-color modules in a row or column
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r]![0]!;
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      const val = modules[r]![c]!;
      if (val === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }
  for (let c = 0; c < size; c += 1) {
    let runColor = modules[0]![c]!;
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      const val = modules[r]![c]!;
      if (val === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = val;
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const val = modules[r]![c]!;
      if (
        val === modules[r]![c + 1] &&
        val === modules[r + 1]![c] &&
        val === modules[r + 1]![c + 1]
      ) {
        penalty += 3;
      }
    }
  }

  // Rule 3: finder-like patterns in rows/columns
  const patA = [true, false, true, true, true, false, true, false, false, false, false];
  const patB = [false, false, false, false, true, false, true, true, true, false, true];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c <= size - 11; c += 1) {
      let matchA = true;
      let matchB = true;
      for (let k = 0; k < 11; k += 1) {
        const v = modules[r]![c + k]!;
        if (v !== patA[k]) matchA = false;
        if (v !== patB[k]) matchB = false;
      }
      if (matchA || matchB) penalty += 40;
    }
  }
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r <= size - 11; r += 1) {
      let matchA = true;
      let matchB = true;
      for (let k = 0; k < 11; k += 1) {
        const v = modules[r + k]![c]!;
        if (v !== patA[k]) matchA = false;
        if (v !== patB[k]) matchB = false;
      }
      if (matchA || matchB) penalty += 40;
    }
  }

  // Rule 4: dark module ratio deviation from 50%
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r]![c]) darkCount += 1;
    }
  }
  const total = size * size;
  const pct = (darkCount * 100) / total;
  const k = Math.floor(Math.abs(pct - 50) / 5);
  penalty += k * 10;

  return penalty;
}

export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersion(bytes.length);
  const dataCodewords = buildDataCodewords(bytes, spec);
  const allCodewords = buildInterleavedCodewords(dataCodewords, spec);

  const baseModules = createEmptyGrid(spec.size);
  const isFunction = createEmptyGrid(spec.size);
  drawFunctionPatterns(baseModules, isFunction, spec);
  placeDataBits(baseModules, isFunction, allCodewords);

  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  let bestMatrix: boolean[][] = baseModules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = baseModules.map((row) => row.slice());
    for (let r = 0; r < spec.size; r += 1) {
      for (let c = 0; c < spec.size; c += 1) {
        if (!isFunction[r]![c] && shouldFlipMask(mask, r, c)) {
          candidate[r]![c] = !candidate[r]![c];
        }
      }
    }
    writeFormatInfo(candidate, mask);
    const penalty = computePenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
      bestMatrix = candidate;
    }
  }

  // Ensure format bits match bestMask (already written on bestMatrix)
  void bestMask;
  return bestMatrix;
}

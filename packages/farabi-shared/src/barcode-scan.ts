import { isValidEan13 } from "./barcode";
import { STUDENT_CARD_PREFIX } from "./constants";

export const MAX_SCANNED_BARCODE_LENGTH = 128;

export type ScannedBarcodeKind =
  | "student_card"
  | "copy_barcode"
  | "isbn13"
  | "other";

export interface ClassifiedScannedBarcode {
  value: string;
  kind: ScannedBarcodeKind;
}

function isControlOrWhitespaceCode(code: number): boolean {
  // ASCII C0 controls, space, DEL, C1 controls
  if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) {
    return true;
  }
  // Common Unicode whitespace / zero-width / BOM / bidi markers
  return (
    code === 0x00a0 ||
    code === 0x200b ||
    code === 0x200c ||
    code === 0x200d ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    code === 0x2060 ||
    code === 0xfeff
  );
}

/**
 * Strips leading/trailing and embedded control characters and whitespace from a
 * camera-decoded barcode string in strictly linear O(n) time, capped at 128 chars.
 */
export function normalizeScannedBarcode(raw: string): string {
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (isControlOrWhitespaceCode(code)) {
      continue;
    }
    out += raw.charAt(i);
    if (out.length >= MAX_SCANNED_BARCODE_LENGTH) {
      break;
    }
  }
  return out;
}

/**
 * Validates a strict 8-digit EAN-8 barcode and its modulo-10 check digit
 * in strictly O(1) time without regexes.
 */
export function isValidEan8(code: string): boolean {
  if (code.length !== 8) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 8; i += 1) {
    const digit = code.charCodeAt(i) - 48;
    if (digit < 0 || digit > 9) {
      return false;
    }
    if (i < 7) {
      sum += i % 2 === 0 ? digit * 3 : digit;
    }
  }
  const expected = (10 - (sum % 10)) % 10;
  const actual = code.charCodeAt(7) - 48;
  return expected === actual;
}

/**
 * Normalizes and classifies a camera-scanned barcode string using linear-time
 * prefix and EAN-13 checksum checks.
 */
export function classifyScannedBarcode(raw: string): ClassifiedScannedBarcode {
  const value = normalizeScannedBarcode(raw);
  if (value.length === 0) {
    return { value, kind: "other" };
  }

  if (value.startsWith(STUDENT_CARD_PREFIX)) {
    return { value, kind: "student_card" };
  }

  if (value.startsWith("FRB-")) {
    return { value, kind: "copy_barcode" };
  }

  if (
    value.length === 13 &&
    (value.startsWith("978") || value.startsWith("979")) &&
    isValidEan13(value)
  ) {
    return { value, kind: "isbn13" };
  }

  return { value, kind: "other" };
}

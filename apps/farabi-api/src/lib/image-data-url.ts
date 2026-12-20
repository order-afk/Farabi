import { AppError } from "../errors";

const ALLOWED_RASTER_PREFIXES = [
  { prefix: "data:image/png;base64,", mime: "image/png" },
  { prefix: "data:image/jpeg;base64,", mime: "image/jpeg" },
  { prefix: "data:image/webp;base64,", mime: "image/webp" },
] as const;

export type AllowedRasterMime = (typeof ALLOWED_RASTER_PREFIXES)[number]["mime"];

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const WEBP_RIFF = Buffer.from([0x52, 0x49, 0x46, 0x46]);
const WEBP_TAG = Buffer.from([0x57, 0x45, 0x42, 0x50]);

function hasMatchingMagicBytes(
  buffer: Buffer,
  mime: AllowedRasterMime,
): boolean {
  if (mime === "image/png") {
    return buffer.length >= 8 && buffer.subarray(0, 8).equals(PNG_MAGIC);
  }
  if (mime === "image/jpeg") {
    return buffer.length >= 3 && buffer.subarray(0, 3).equals(JPEG_MAGIC);
  }
  if (mime === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).equals(WEBP_RIFF) &&
      buffer.subarray(8, 12).equals(WEBP_TAG)
    );
  }
  return false;
}

/**
 * Strictly validates base64 characters and padding tail in O(n) time.
 * Rejects malformed padding such as `AB=C` where a non-`=` character follows `=`.
 */
export function isStrictBase64(raw: string): boolean {
  if (raw.length === 0 || raw.length % 4 !== 0) {
    return false;
  }
  let seenPadding = false;
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 61) {
      if (i < raw.length - 2) {
        return false;
      }
      seenPadding = true;
      continue;
    }
    if (seenPadding) {
      return false;
    }
    const isUpper = code >= 65 && code <= 90;
    const isLower = code >= 97 && code <= 122;
    const isDigit = code >= 48 && code <= 57;
    const isPlusOrSlash = code === 43 || code === 47;
    if (!isUpper && !isLower && !isDigit && !isPlusOrSlash) {
      return false;
    }
  }
  return true;
}

export interface ValidateRasterDataUrlOptions {
  codePrefix?: string;
  labelTr?: string;
}

export interface ValidatedRasterDataUrl {
  dataUrl: string;
  mime: AllowedRasterMime;
  byteLength: number;
}

/**
 * Validates a base64 data URL strictly as PNG, JPEG, or WebP via exact binary magic bytes,
 * enforces `maxBytes` on the decoded buffer, rejects SVG, and returns a canonical data URL.
 */
export function validateAndCanonicalizeRasterDataUrl(
  rawDataUrl: string,
  maxBytes: number,
  options: ValidateRasterDataUrlOptions = {},
): ValidatedRasterDataUrl {
  const codePrefix = options.codePrefix ?? "IMAGE";
  const labelTr = options.labelTr ?? "Görsel";
  const maxKb = Math.floor(maxBytes / 1024);

  const trimmed = rawDataUrl.trim();
  let matchedMime: AllowedRasterMime | null = null;
  let base64Part = "";

  for (const candidate of ALLOWED_RASTER_PREFIXES) {
    if (trimmed.startsWith(candidate.prefix)) {
      matchedMime = candidate.mime;
      base64Part = trimmed.slice(candidate.prefix.length);
      break;
    }
  }

  if (!matchedMime) {
    throw new AppError(
      400,
      `INVALID_${codePrefix}_FORMAT`,
      `Yalnızca PNG, JPEG veya WebP formatında ${labelTr.toLocaleLowerCase("tr-TR")} yüklenebilir (SVG desteklenmez).`,
    );
  }

  if (!isStrictBase64(base64Part)) {
    throw new AppError(
      400,
      `INVALID_${codePrefix}_DATA`,
      `${labelTr} dosyası geçersiz base64 verisi içeriyor.`,
    );
  }

  const buffer = Buffer.from(base64Part, "base64");
  if (buffer.length === 0) {
    throw new AppError(
      400,
      `INVALID_${codePrefix}_DATA`,
      `${labelTr} dosyası boş olamaz.`,
    );
  }

  if (buffer.length > maxBytes) {
    throw new AppError(
      400,
      `${codePrefix}_TOO_LARGE`,
      `${labelTr} en fazla ${maxKb} KB boyutunda olabilir.`,
    );
  }

  if (!hasMatchingMagicBytes(buffer, matchedMime)) {
    throw new AppError(
      400,
      `INVALID_${codePrefix}_SIGNATURE`,
      "Dosya içeriği bildirilen görsel formatıyla (PNG/JPEG/WebP) eşleşmiyor.",
    );
  }

  return {
    dataUrl: `data:${matchedMime};base64,${buffer.toString("base64")}`,
    mime: matchedMime,
    byteLength: buffer.length,
  };
}

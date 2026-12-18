import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import bwipjs from "bwip-js";

export const MM_TO_PT = 72 / 25.4;
export const A4_WIDTH_PT = 210 * MM_TO_PT;
export const A4_HEIGHT_PT = 297 * MM_TO_PT;

let cachedRegularFontBytes: Buffer | null = null;
let cachedBoldFontBytes: Buffer | null = null;

/**
 * Loads bundled offline DejaVu Sans fonts (full Turkish UTF-8 glyph coverage)
 * once per process and caches them in memory.
 */
export async function loadBundledFonts(): Promise<{
  regular: Buffer;
  bold: Buffer;
}> {
  if (cachedRegularFontBytes && cachedBoldFontBytes) {
    return { regular: cachedRegularFontBytes, bold: cachedBoldFontBytes };
  }

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const fontsDir = path.resolve(currentDir, "../../../assets/fonts");

  const [regular, bold] = await Promise.all([
    fs.readFile(path.join(fontsDir, "DejaVuSans.ttf")),
    fs.readFile(path.join(fontsDir, "DejaVuSans-Bold.ttf")),
  ]);

  cachedRegularFontBytes = regular;
  cachedBoldFontBytes = bold;
  return { regular, bold };
}

export function formatIsoDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function truncateText(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) {
    return clean;
  }
  return `${clean.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

/**
 * Renders a crisp offline Code 128 PNG buffer via bwip-js.
 */
export async function renderCode128Png(
  text: string,
  options: { scale?: number; height?: number } = {},
): Promise<Buffer> {
  return bwipjs.toBuffer({
    bcid: "code128",
    text,
    scale: options.scale ?? 2,
    height: options.height ?? 10,
    includetext: false,
    backgroundcolor: "FFFFFF",
  });
}

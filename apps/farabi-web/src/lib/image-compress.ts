import { MATERIAL_COVER_MAX_BYTES } from "@farabi/shared";

const ALLOWED_IMAGE_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
]);

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) return 0;
  const b64 = dataUrl.slice(commaIdx + 1);
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - pad);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Görsel dosyası okunamadı."));
      }
    };
    reader.onerror = () => reject(new Error("Görsel dosyası okunamadı."));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Görsel yüklenemedi."));
    img.src = src;
  });
}

/**
 * Downscales and compresses a local PNG/JPEG/WebP book cover image offline via <canvas>
 * so it stays within maxWidth x maxHeight (default 360x540) and <= 180 KB decoded.
 */
export async function compressBookCoverFile(
  file: File,
  options: { maxWidth?: number; maxHeight?: number; maxBytes?: number } = {},
): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error(
      "Yalnızca PNG, JPEG veya WebP formatında kitap kapağı yüklenebilir.",
    );
  }

  const maxWidth = options.maxWidth ?? 360;
  const maxHeight = options.maxHeight ?? 540;
  const maxBytes = options.maxBytes ?? MATERIAL_COVER_MAX_BYTES;

  const originalDataUrl = await readFileAsDataUrl(file);
  // If already a tiny valid PNG/JPEG/WebP well under limit, preserve crisp original directly.
  if (estimateBase64Bytes(originalDataUrl) <= 40 * 1024) {
    return originalDataUrl;
  }

  const img = await loadImage(originalDataUrl);
  const scale = Math.min(1, maxWidth / img.width, maxHeight / img.height);
  const targetWidth = Math.max(1, Math.round(img.width * scale));
  const targetHeight = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Görsel sıkıştırma bağlamı oluşturulamadı.");
  }

  // Paint a clean light backdrop in case the source image has transparency before JPEG fallback.
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, targetWidth, targetHeight);
  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  const qualities = [0.85, 0.72, 0.58, 0.45];
  for (const q of qualities) {
    const webp = canvas.toDataURL("image/webp", q);
    if (
      webp.startsWith("data:image/webp;base64,") &&
      estimateBase64Bytes(webp) <= maxBytes
    ) {
      return webp;
    }
    const jpeg = canvas.toDataURL("image/jpeg", q);
    if (estimateBase64Bytes(jpeg) <= maxBytes) {
      return jpeg;
    }
  }

  throw new Error(
    "Kapak görseli 180 KB sınırına sıkıştırılamadı. Lütfen daha küçük bir görsel seçin.",
  );
}

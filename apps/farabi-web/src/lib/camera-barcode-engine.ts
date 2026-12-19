import { normalizeScannedBarcode } from "@farabi/shared";

export const MIN_DECODE_INTERVAL_MS = 200;
export const MAX_CANVAS_WIDTH = 960;

export type CameraEngineMode = "native" | "zxing";

export interface BarcodeFrameDecoder {
  readonly mode: CameraEngineMode;
  decode(video: HTMLVideoElement): Promise<string | null>;
  dispose(): void;
}

interface NativeBarcodeResult {
  rawValue?: string;
}

interface NativeBarcodeDetectorInstance {
  detect(source: HTMLVideoElement): Promise<NativeBarcodeResult[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
}

function getNativeBarcodeDetector(): NativeBarcodeDetectorConstructor | null {
  if (typeof window === "undefined") {
    return null;
  }
  const maybeDetector = (
    window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor }
  ).BarcodeDetector;
  if (
    typeof maybeDetector === "function" &&
    typeof maybeDetector.getSupportedFormats === "function"
  ) {
    return maybeDetector;
  }
  return null;
}

/**
 * Stops every track on a MediaStream immediately so camera LEDs and hardware release cleanly.
 */
export function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) {
    return;
  }
  const tracks = stream.getTracks();
  for (const track of tracks) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped track errors during cleanup.
    }
  }
}

async function tryCreateNativeDecoder(): Promise<BarcodeFrameDecoder | null> {
  const DetectorCtor = getNativeBarcodeDetector();
  if (!DetectorCtor || !DetectorCtor.getSupportedFormats) {
    return null;
  }

  try {
    const supported = await DetectorCtor.getSupportedFormats();
    if (!supported.includes("code_128") || !supported.includes("ean_13")) {
      return null;
    }

    const formats = ["code_128", "ean_13"];
    if (supported.includes("ean_8")) {
      formats.push("ean_8");
    }

    const detector = new DetectorCtor({ formats });
    return {
      mode: "native",
      async decode(video: HTMLVideoElement): Promise<string | null> {
        if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
          return null;
        }
        try {
          const results = await detector.detect(video);
          for (const result of results) {
            const normalized = normalizeScannedBarcode(result.rawValue ?? "");
            if (normalized.length > 0) {
              return normalized;
            }
          }
        } catch {
          // Transient frame read failures should not stop the camera loop.
        }
        return null;
      },
      dispose() {
        // Native BarcodeDetector has no explicit dispose hook.
      },
    };
  } catch {
    return null;
  }
}

async function createZxingDecoder(): Promise<BarcodeFrameDecoder> {
  const zxing = await import("@zxing/library");
  const {
    BarcodeFormat,
    BinaryBitmap,
    DecodeHintType,
    HybridBinarizer,
    MultiFormatReader,
    RGBLuminanceSource,
  } = zxing;

  const hints = new Map<number, unknown>();
  hints.set(DecodeHintType.POSSIBLE_FORMATS, [
    BarcodeFormat.CODE_128,
    BarcodeFormat.EAN_13,
    BarcodeFormat.EAN_8,
  ]);
  hints.set(DecodeHintType.TRY_HARDER, true);

  const reader = new MultiFormatReader();
  reader.setHints(hints);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  let luminanceBuffer: Uint8ClampedArray | null = null;

  return {
    mode: "zxing",
    async decode(video: HTMLVideoElement): Promise<string | null> {
      if (
        !ctx ||
        video.readyState < 2 ||
        video.videoWidth === 0 ||
        video.videoHeight === 0
      ) {
        return null;
      }

      const scale =
        video.videoWidth > MAX_CANVAS_WIDTH
          ? MAX_CANVAS_WIDTH / video.videoWidth
          : 1;
      const width = Math.max(1, Math.round(video.videoWidth * scale));
      const height = Math.max(1, Math.round(video.videoHeight * scale));

      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        luminanceBuffer = new Uint8ClampedArray(width * height);
      }

      if (!luminanceBuffer) {
        luminanceBuffer = new Uint8ClampedArray(width * height);
      }

      ctx.drawImage(video, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height).data;
      const pixelCount = width * height;

      for (let i = 0; i < pixelCount; i += 1) {
        const offset = i * 4;
        const r = imageData[offset] ?? 0;
        const g = imageData[offset + 1] ?? 0;
        const b = imageData[offset + 2] ?? 0;
        // Fast integer luminance approximation (ITU-R BT.601)
        luminanceBuffer[i] = (r * 77 + g * 150 + b * 29) >> 8;
      }

      try {
        const source = new RGBLuminanceSource(luminanceBuffer, width, height);
        const bitmap = new BinaryBitmap(new HybridBinarizer(source));
        const result = reader.decodeWithState(bitmap);
        const normalized = normalizeScannedBarcode(result.getText());
        return normalized.length > 0 ? normalized : null;
      } catch {
        // Expected on frames without a readable barcode.
        return null;
      } finally {
        reader.reset();
      }
    },
    dispose() {
      reader.reset();
      canvas.width = 0;
      canvas.height = 0;
      luminanceBuffer = null;
    },
  };
}

/**
 * Creates a 100% offline barcode decoder that prefers native BarcodeDetector
 * (when Code 128 and EAN-13 are supported) and falls back to lazy-loaded @zxing/library.
 */
export async function createBarcodeFrameDecoder(): Promise<BarcodeFrameDecoder> {
  const nativeDecoder = await tryCreateNativeDecoder();
  if (nativeDecoder) {
    return nativeDecoder;
  }
  return createZxingDecoder();
}

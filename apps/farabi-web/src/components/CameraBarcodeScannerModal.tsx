import { useCallback, useEffect, useRef, useState } from "react";
import { normalizeScannedBarcode } from "@farabi/shared";
import {
  MIN_DECODE_INTERVAL_MS,
  createBarcodeFrameDecoder,
  stopMediaStream,
  type BarcodeFrameDecoder,
  type CameraEngineMode,
} from "../lib/camera-barcode-engine";

export interface CameraBarcodeScannerModalProps {
  open: boolean;
  title: string;
  hint?: string;
  onDetected: (value: string) => void;
  onClose: () => void;
}

type ScannerErrorKind =
  | "insecure"
  | "unsupported"
  | "permission_denied"
  | "not_found"
  | "busy"
  | "generic";

interface ScannerErrorState {
  kind: ScannerErrorKind;
  title: string;
  message: string;
}

function mapMediaError(err: unknown): ScannerErrorState {
  const errorName =
    err instanceof Error
      ? err.name
      : typeof err === "object" && err !== null && "name" in err
        ? String((err as { name: unknown }).name)
        : "";

  if (errorName === "NotAllowedError" || errorName === "PermissionDeniedError") {
    return {
      kind: "permission_denied",
      title: "Kamera izni verilmedi",
      message:
        "Tarayıcı kamera erişimini engelledi. Adres çubuğundaki kilit/site ayarları simgesinden kamera iznini açıp tekrar deneyin.",
    };
  }

  if (errorName === "NotFoundError" || errorName === "DevicesNotFoundError") {
    return {
      kind: "not_found",
      title: "Kamera bulunamadı",
      message:
        "Bu cihazda kullanılabilir bir kamera algılanamadı. USB barkod okuyucu kullanabilir veya kodu elle girebilirsiniz.",
    };
  }

  if (errorName === "NotReadableError" || errorName === "TrackStartError") {
    return {
      kind: "busy",
      title: "Kamera şu anda meşgul",
      message:
        "Kamera başka bir uygulama veya sekme tarafından kullanılıyor olabilir. Diğer uygulamayı kapatıp tekrar deneyin.",
    };
  }

  return {
    kind: "generic",
    title: "Kamera başlatılamadı",
    message:
      "Kamera akışı açılırken beklenmeyen bir hata oluştu. Lütfen tekrar deneyin veya kodu elle girin.",
  };
}

export default function CameraBarcodeScannerModal({
  open,
  title,
  hint = "Barkodu çerçeve içine hizalayın (Code 128, EAN-13, EAN-8).",
  onDetected,
  onClose,
}: CameraBarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const decoderRef = useRef<BarcodeFrameDecoder | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const detectedRef = useRef(false);
  const activeSessionRef = useRef(0);
  const onDetectedRef = useRef(onDetected);
  const onCloseRef = useRef(onClose);
  onDetectedRef.current = onDetected;
  onCloseRef.current = onClose;

  const [status, setStatus] = useState<"idle" | "starting" | "scanning" | "error">("idle");
  const [errorState, setErrorState] = useState<ScannerErrorState | null>(null);
  const [engineMode, setEngineMode] = useState<CameraEngineMode | null>(null);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceIndex, setSelectedDeviceIndex] = useState(0);
  const [retryToken, setRetryToken] = useState(0);

  const cleanupHardware = useCallback(() => {
    activeSessionRef.current += 1;
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (decoderRef.current) {
      decoderRef.current.dispose();
      decoderRef.current = null;
    }
    stopMediaStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const handleClose = useCallback(() => {
    cleanupHardware();
    onCloseRef.current();
  }, [cleanupHardware]);

  // Escape key closes the modal cleanly
  useEffect(() => {
    if (!open) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, handleClose]);

  // Stop camera immediately if the tab/app moves to background
  useEffect(() => {
    if (!open) {
      return;
    }
    const onVisibilityChange = () => {
      if (document.hidden) {
        cleanupHardware();
        onCloseRef.current();
      }
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [open, cleanupHardware]);

  // Start camera stream and throttled offline decoder loop
  useEffect(() => {
    if (!open) {
      cleanupHardware();
      setStatus("idle");
      setErrorState(null);
      setEngineMode(null);
      return;
    }

    detectedRef.current = false;
    setErrorState(null);
    setStatus("starting");

    if (typeof window !== "undefined" && !window.isSecureContext) {
      setStatus("error");
      setErrorState({
        kind: "insecure",
        title: "Güvenli bağlantı (HTTPS) gerekli",
        message:
          "Mobil ve okul ağı (LAN) tarayıcıları düz http:// bağlantılarında kamera erişimini engeller. Lütfen https://<LAN_IP>:8443 adresinden bağlanın (setup-pardus.sh --with-tls) veya sunucu üzerinde http://localhost:8080 kullanın.",
      });
      return;
    }

    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setStatus("error");
      setErrorState({
        kind: "unsupported",
        title: "Bu tarayıcıda kamera desteği bulunamadı",
        message:
          "Tarayıcınız kamera barkod taramayı desteklemiyor. USB barkod okuyucu kullanabilir veya barkod numarasını elle yazabilirsiniz.",
      });
      return;
    }

    const sessionId = activeSessionRef.current + 1;
    activeSessionRef.current = sessionId;

    const start = async () => {
      try {
        const chosenDevice = videoDevices[selectedDeviceIndex];
        const videoConstraints: MediaTrackConstraints = chosenDevice?.deviceId
          ? {
              deviceId: { exact: chosenDevice.deviceId },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            }
          : {
              facingMode: { ideal: "environment" },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            };

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: false,
        });

        if (activeSessionRef.current !== sessionId) {
          stopMediaStream(stream);
          return;
        }

        streamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {
            // Autoplay promise may reject in headless/mocked environments; loop checks readyState.
          });
          if (activeSessionRef.current !== sessionId) {
            return;
          }
        }

        if (typeof navigator.mediaDevices.enumerateDevices === "function") {
          navigator.mediaDevices
            .enumerateDevices()
            .then((devices) => {
              if (activeSessionRef.current !== sessionId) {
                return;
              }
              const cameras = devices.filter((d) => d.kind === "videoinput");
              setVideoDevices(cameras);
            })
            .catch(() => {
              // Device enumeration is optional for camera switching.
            });
        }

        const decoder = await createBarcodeFrameDecoder();
        if (activeSessionRef.current !== sessionId) {
          decoder.dispose();
          stopMediaStream(stream);
          return;
        }

        decoderRef.current = decoder;
        setEngineMode(decoder.mode);
        setStatus("scanning");

        const scheduleNext = () => {
          if (activeSessionRef.current !== sessionId || detectedRef.current) {
            return;
          }
          timerRef.current = setTimeout(async () => {
            if (
              activeSessionRef.current !== sessionId ||
              detectedRef.current ||
              document.hidden
            ) {
              return;
            }
            const videoEl = videoRef.current;
            if (videoEl && decoderRef.current) {
              const rawValue = await decoderRef.current.decode(videoEl);
              if (rawValue && !detectedRef.current && activeSessionRef.current === sessionId) {
                const normalized = normalizeScannedBarcode(rawValue);
                if (normalized.length > 0) {
                  detectedRef.current = true;
                  cleanupHardware();
                  onCloseRef.current();
                  onDetectedRef.current(normalized);
                  return;
                }
              }
            }
            scheduleNext();
          }, MIN_DECODE_INTERVAL_MS);
        };

        scheduleNext();
      } catch (err) {
        if (activeSessionRef.current !== sessionId) {
          return;
        }
        cleanupHardware();
        setStatus("error");
        setErrorState(mapMediaError(err));
      }
    };

    void start();

    return () => {
      cleanupHardware();
    };
  }, [open, selectedDeviceIndex, retryToken, cleanupHardware]);

  if (!open) {
    return null;
  }

  const handleSwitchCamera = () => {
    if (videoDevices.length < 2) {
      return;
    }
    setSelectedDeviceIndex((prev) => (prev + 1) % videoDevices.length);
  };

  const handleRetry = () => {
    setRetryToken((prev) => prev + 1);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "rgba(0, 0, 0, 0.72)" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-scanner-title"
      data-testid="camera-scanner-modal"
    >
      <div
        className="w-full max-w-md rounded border p-4 space-y-3"
        style={{
          backgroundColor: "var(--surface-card)",
          borderColor: "var(--border-default)",
          color: "var(--text-primary)",
        }}
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 id="camera-scanner-title" className="text-base font-bold">
              {title}
            </h2>
            <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
              {hint}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            data-testid="camera-scanner-close"
            className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            Kapat
          </button>
        </div>

        {status === "error" && errorState ? (
          <div
            role="alert"
            data-testid="camera-scanner-error"
            className="rounded border p-3.5 space-y-2 text-sm"
            style={{
              backgroundColor: "var(--alert-bg)",
              borderColor: "var(--alert-border)",
              color: "var(--alert-fg)",
            }}
          >
            <p className="font-bold">{errorState.title}</p>
            <p className="text-xs leading-relaxed">{errorState.message}</p>
          </div>
        ) : (
          <div
            className="relative w-full overflow-hidden rounded border"
            style={{
              backgroundColor: "#111827",
              borderColor: "var(--border-default)",
              aspectRatio: "4 / 3",
            }}
          >
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              data-testid="camera-scanner-video"
              className="w-full h-full object-cover"
            />
            {/* Static aiming frame — zero animations or blur filters for legacy PCs */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center p-6"
            >
              <div
                className="w-full h-24 rounded border-2"
                style={{
                  borderColor: "#22c55e",
                  boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.28)",
                }}
              />
            </div>
            {status === "starting" && (
              <div
                className="absolute inset-x-0 bottom-2 text-center text-xs font-semibold px-2"
                style={{ color: "#ffffff" }}
              >
                Kamera başlatılıyor...
              </div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="text-xs" style={{ color: "var(--text-secondary)" }}>
            {status === "scanning" && engineMode
              ? engineMode === "native"
                ? "Tarama aktif (Yerleşik motor)"
                : "Tarama aktif (Çevrimdışı ZXing)"
              : "100% çevrimdışı tarama"}
          </div>
          <div className="flex items-center gap-2">
            {videoDevices.length > 1 && status !== "error" && (
              <button
                type="button"
                onClick={handleSwitchCamera}
                data-testid="camera-scanner-switch"
                className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer"
                style={{
                  backgroundColor: "var(--surface-subtle)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                Kamerayı Değiştir
              </button>
            )}
            {status === "error" &&
              errorState?.kind !== "insecure" &&
              errorState?.kind !== "unsupported" && (
                <button
                  type="button"
                  onClick={handleRetry}
                  data-testid="camera-scanner-retry"
                  className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: "var(--brand-bg)",
                    borderColor: "var(--brand-bg)",
                    color: "var(--brand-fg)",
                  }}
                >
                  Tekrar Dene
                </button>
              )}
            <button
              type="button"
              onClick={handleClose}
              className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer"
              style={{
                backgroundColor: "var(--surface-subtle)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            >
              Vazgeç
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

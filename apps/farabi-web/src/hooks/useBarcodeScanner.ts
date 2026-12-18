import { useEffect, useRef } from "react";

export interface UseBarcodeScannerOptions {
  /**
   * Enable or disable the global USB HID keyboard listener.
   * Defaults to true.
   */
  enabled?: boolean;
  /**
   * Callback invoked with the captured barcode string when a rapid burst ends with Enter/Tab.
   */
  onScan: (code: string) => void;
  /**
   * Maximum inter-keystroke interval in milliseconds to treat input as a USB HID burst.
   * Defaults to 50 ms per FARABİ barcode-scanning contract.
   */
  interKeyMs?: number;
  /**
   * Minimum number of characters required for a valid scanner burst.
   * Defaults to 5.
   */
  minLength?: number;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tagName = target.tagName;
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  return target.isContentEditable;
}

/**
 * Focus-resilient global USB HID barcode scanner hook.
 *
 * Captures rapid keyboard bursts (inter-keystroke < 50 ms, length >= 5, terminated by Enter/Tab)
 * when focus is outside form inputs, without interfering with normal human typing or intentional
 * form-field entry inside <input>, <textarea>, or <select> elements.
 */
export function useBarcodeScanner({
  enabled = true,
  onScan,
  interKeyMs = 50,
  minLength = 5,
}: UseBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let buffer = "";
    let lastKeyTime = 0;
    let resetTimer: ReturnType<typeof setTimeout> | null = null;

    const clearBuffer = () => {
      buffer = "";
      lastKeyTime = 0;
      if (resetTimer !== null) {
        clearTimeout(resetTimer);
        resetTimer = null;
      }
    };

    const scheduleReset = () => {
      if (resetTimer !== null) {
        clearTimeout(resetTimer);
      }
      resetTimer = setTimeout(() => {
        buffer = "";
        lastKeyTime = 0;
        resetTimer = null;
      }, Math.max(interKeyMs * 4, 200));
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      // Never hijack typing or intentional barcode entry inside form controls.
      if (isEditableElement(event.target)) {
        clearBuffer();
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }

      const now = event.timeStamp || performance.now();

      if (event.key === "Enter" || event.key === "Tab") {
        if (
          buffer.length >= minLength &&
          lastKeyTime > 0 &&
          now - lastKeyTime < interKeyMs
        ) {
          event.preventDefault();
          const scanned = buffer.trim();
          clearBuffer();
          if (scanned.length >= minLength) {
            onScanRef.current(scanned);
          }
          return;
        }
        clearBuffer();
        return;
      }

      // Ignore non-printable / modifier keys (Shift, CapsLock, Escape, Arrow*, etc.)
      if (event.key.length !== 1) {
        return;
      }

      if (buffer.length > 0 && now - lastKeyTime >= interKeyMs) {
        buffer = event.key;
      } else {
        buffer += event.key;
      }

      lastKeyTime = now;
      scheduleReset();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      clearBuffer();
    };
  }, [enabled, interKeyMs, minLength]);
}

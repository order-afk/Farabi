import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  COPY_CONDITIONS,
  COPY_CONDITION_LABELS_TR,
  parseBarcode,
  type CopyCondition,
  type ReservationDto,
  type StudentCardDeskSummary,
} from "@farabi/shared";
import { useBarcodeScanner } from "../hooks/useBarcodeScanner";
import { formatApiError } from "../lib/api-client";
import { checkoutCopy, returnCopy } from "../lib/circulation-client";
import { formatDateTimeTr, formatDateTr } from "../lib/date-format";
import { lookupBarcode } from "../lib/inventory-client";
import CameraBarcodeScannerModal from "./CameraBarcodeScannerModal";

type DeskMode = "checkout" | "return";
type CameraTarget = "student" | "checkout_copy" | "return_copy" | null;

interface SelectedStudent {
  kind: "card" | "schoolNumber";
  studentId?: string;
  fullName?: string;
  schoolNumber: string;
  grade?: string;
  section?: string;
  isActive?: boolean;
}

interface DeskFeedback {
  tone: "success" | "warning" | "error";
  message: string;
}

interface SessionLogEntry {
  id: string;
  type: "checkout" | "return";
  assetNumber: string;
  title: string;
  detail: string;
  time: string;
}

const MAX_SESSION_LOG = 10;

function formatCurrentTimeTr(): string {
  return new Intl.DateTimeFormat("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date());
}

export default function CirculationDeskPage() {
  const [mode, setMode] = useState<DeskMode>("checkout");
  const [selectedStudent, setSelectedStudent] =
    useState<SelectedStudent | null>(null);
  const [studentInput, setStudentInput] = useState("");
  const [copyInput, setCopyInput] = useState("");
  const [returnCondition, setReturnCondition] =
    useState<CopyCondition>("good");
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<DeskFeedback | null>(null);
  const [promotedReservation, setPromotedReservation] =
    useState<ReservationDto | null>(null);
  const [sessionLog, setSessionLog] = useState<SessionLogEntry[]>([]);
  const [cameraTarget, setCameraTarget] = useState<CameraTarget>(null);
  const inFlightRef = useRef(false);

  const appendLog = useCallback((entry: Omit<SessionLogEntry, "id" | "time">) => {
    const newEntry: SessionLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      time: formatCurrentTimeTr(),
    };
    setSessionLog((prev) => [newEntry, ...prev].slice(0, MAX_SESSION_LOG));
  }, []);

  const clearDeskStudent = useCallback(() => {
    setSelectedStudent(null);
    setStudentInput("");
    setFeedback(null);
  }, []);

  const resolveStudentFromCard = useCallback(async (cardToken: string) => {
    if (inFlightRef.current) {
      return;
    }
    inFlightRef.current = true;
    setBusy(true);
    setFeedback(null);
    setPromotedReservation(null);
    try {
      const lookup = await lookupBarcode(cardToken);
      if (lookup.kind !== "STUDENT_CARD") {
        setFeedback({
          tone: "warning",
          message:
            "Geçerli bir öğrenci kütüphane kartı okutulamadı. Lütfen tekrar deneyin.",
        });
        return;
      }
      const student: StudentCardDeskSummary = lookup.student;
      if (!student.isActive) {
        setFeedback({
          tone: "error",
          message: `${student.fullName} (${student.schoolNumber}) pasif durumda; ödünç verilemez.`,
        });
        return;
      }
      setSelectedStudent({
        kind: "card",
        studentId: student.id,
        fullName: student.fullName,
        schoolNumber: student.schoolNumber,
        grade: student.grade,
        section: student.section,
        isActive: student.isActive,
      });
      setStudentInput("");
      setFeedback({
        tone: "success",
        message: `Öğrenci seçildi: ${student.fullName} (${student.schoolNumber}). Şimdi kitabın demirbaş barkodunu okutun.`,
      });
    } catch (err) {
      setFeedback({
        tone: "error",
        message: formatApiError(
          err,
          "Öğrenci kartı sorgulanırken bir hata oluştu.",
        ),
      });
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  }, []);

  const performCheckout = useCallback(
    async (assetNumber: string, studentOverride?: SelectedStudent) => {
      if (inFlightRef.current) {
        return;
      }
      const activeStudent = studentOverride ?? selectedStudent;
      if (!activeStudent) {
        setFeedback({
          tone: "warning",
          message:
            "Ödünç vermeden önce öğrenci kartı okutun veya okul numarası girin.",
        });
        return;
      }
      inFlightRef.current = true;
      setBusy(true);
      setFeedback(null);
      setPromotedReservation(null);
      try {
        const payload =
          activeStudent.studentId !== undefined
            ? { studentId: activeStudent.studentId, assetNumber }
            : { schoolNumber: activeStudent.schoolNumber, assetNumber };
        const result = await checkoutCopy(payload);
        const dueDateText = formatDateTr(result.loan.dueAt);
        const studentLabel =
          result.loan.studentFullName ??
          result.loan.studentSchoolNumber ??
          activeStudent.schoolNumber;
        const fulfilledNote = result.fulfilledReservationId
          ? " Rezervasyon teslim edildi."
          : "";
        setFeedback({
          tone: "success",
          message: `Ödünç verildi: ${result.loan.materialTitle} (${result.loan.assetNumber}) — ${studentLabel}. Son Teslim Tarihi: ${dueDateText}.${fulfilledNote}`,
        });
        setCopyInput("");
        appendLog({
          type: "checkout",
          assetNumber: result.loan.assetNumber,
          title: result.loan.materialTitle,
          detail: `${studentLabel} • Son Teslim: ${dueDateText}`,
        });
      } catch (err) {
        setFeedback({
          tone: "error",
          message: formatApiError(err, "Ödünç verme işlemi başarısız oldu."),
        });
      } finally {
        inFlightRef.current = false;
        setBusy(false);
      }
    },
    [appendLog, selectedStudent],
  );

  const performReturn = useCallback(
    async (assetNumber: string, condition: CopyCondition) => {
      if (inFlightRef.current) {
        return;
      }
      inFlightRef.current = true;
      setBusy(true);
      setFeedback(null);
      setPromotedReservation(null);
      try {
        const result = await returnCopy({
          assetNumber,
          condition,
        });
        const conditionLabel = COPY_CONDITION_LABELS_TR[result.copy.condition];
        setCopyInput("");
        if (result.promotedReservation) {
          setPromotedReservation(result.promotedReservation);
          setFeedback({
            tone: "warning",
            message: `İade alındı: ${result.loan.materialTitle} (${result.copy.assetNumber}) • Kondisyon: ${conditionLabel}. Sıradaki öğrenci için rezerve edildi!`,
          });
          appendLog({
            type: "return",
            assetNumber: result.copy.assetNumber,
            title: result.loan.materialTitle,
            detail: `Rezerve Edildi (${result.promotedReservation.studentFullName})`,
          });
        } else {
          setFeedback({
            tone: "success",
            message: `İade alındı: ${result.loan.materialTitle} (${result.copy.assetNumber}) • Kondisyon: ${conditionLabel}. Raf için müsait.`,
          });
          appendLog({
            type: "return",
            assetNumber: result.copy.assetNumber,
            title: result.loan.materialTitle,
            detail: `Müsait • ${conditionLabel}`,
          });
        }
      } catch (err) {
        setFeedback({
          tone: "error",
          message: formatApiError(err, "İade alma işlemi başarısız oldu."),
        });
      } finally {
        inFlightRef.current = false;
        setBusy(false);
      }
    },
    [appendLog],
  );

  const handleGlobalScan = useCallback(
    (rawCode: string) => {
      if (busy) {
        return;
      }
      const parsed = parseBarcode(rawCode);

      if (parsed.kind === "ISBN_13") {
        setFeedback({
          tone: "warning",
          message:
            "ISBN okutuldu; ödünç/iade işlemi için fiziksel nüshanın demirbaş barkodunu okutun.",
        });
        return;
      }

      if (parsed.kind === "UNKNOWN") {
        setFeedback({
          tone: "warning",
          message:
            "Tanımlanamayan barkod okutuldu; lütfen geçerli bir öğrenci kartı veya demirbaş barkodu okutun.",
        });
        return;
      }

      if (mode === "return") {
        if (parsed.kind === "STUDENT_CARD") {
          setFeedback({
            tone: "warning",
            message:
              "İade modunda öğrenci kartı değil, kitabın demirbaş barkodunu okutun.",
          });
          return;
        }
        void performReturn(parsed.normalized, returnCondition);
        return;
      }

      // Checkout mode (2-scan flow)
      if (parsed.kind === "STUDENT_CARD") {
        void resolveStudentFromCard(parsed.normalized);
        return;
      }

      // ASSET_CODE scanned in checkout mode
      if (!selectedStudent) {
        setFeedback({
          tone: "warning",
          message:
            "Önce öğrenci kartı okutun veya okul numarası girin, ardından kitap demirbaş barkodunu okutun.",
        });
        return;
      }
      void performCheckout(parsed.normalized);
    },
    [
      busy,
      mode,
      performCheckout,
      performReturn,
      resolveStudentFromCard,
      returnCondition,
      selectedStudent,
    ],
  );

  useBarcodeScanner({
    enabled: cameraTarget === null,
    onScan: handleGlobalScan,
  });

  // Escape resets selected student / banners for rapid keyboard-first desk use
  useEffect(() => {
    if (cameraTarget !== null) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFeedback(null);
        setPromotedReservation(null);
        if (mode === "checkout") {
          setSelectedStudent(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, cameraTarget]);

  const handleCameraDetected = useCallback(
    (value: string) => {
      const target = cameraTarget;
      setCameraTarget(null);
      if (!target || busy) {
        return;
      }
      const trimmed = value.trim();
      if (!trimmed) {
        return;
      }
      const parsed = parseBarcode(trimmed);

      if (target === "student") {
        setStudentInput(trimmed);
        if (parsed.kind === "STUDENT_CARD") {
          void resolveStudentFromCard(parsed.normalized);
          return;
        }
        setSelectedStudent({
          kind: "schoolNumber",
          schoolNumber: trimmed,
        });
        setStudentInput("");
        setFeedback({
          tone: "success",
          message: `Okul numarası seçildi: ${trimmed}. Şimdi kitabın demirbaş barkodunu girin veya okutun.`,
        });
        return;
      }

      if (parsed.kind === "ISBN_13") {
        setCopyInput(trimmed);
        setFeedback({
          tone: "warning",
          message:
            "ISBN okutuldu; ödünç/iade işlemi için fiziksel nüshanın demirbaş barkodunu okutun.",
        });
        return;
      }

      if (parsed.kind !== "ASSET_CODE") {
        setCopyInput(trimmed);
        setFeedback({
          tone: "warning",
          message:
            "Lütfen geçerli bir demirbaş numarası girin (örn. FRB-2026-000001).",
        });
        return;
      }

      setCopyInput(parsed.normalized);
      if (target === "return_copy") {
        void performReturn(parsed.normalized, returnCondition);
        return;
      }

      let studentToUse = selectedStudent;
      if (!studentToUse && studentInput.trim()) {
        const parsedStudent = parseBarcode(studentInput.trim());
        if (parsedStudent.kind === "STUDENT_CARD") {
          setFeedback({
            tone: "warning",
            message:
              "Öğrenci kart kodunu önce 'Öğrenciyi Seç' ile doğrulayın veya kartı USB okuyucu ile okutun.",
          });
          return;
        }
        studentToUse = {
          kind: "schoolNumber",
          schoolNumber: studentInput.trim(),
        };
        setSelectedStudent(studentToUse);
      }

      void performCheckout(parsed.normalized, studentToUse ?? undefined);
    },
    [
      busy,
      cameraTarget,
      performCheckout,
      performReturn,
      resolveStudentFromCard,
      returnCondition,
      selectedStudent,
      studentInput,
    ],
  );

  const handleSelectStudentSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = studentInput.trim();
    if (!trimmed) {
      return;
    }
    const parsed = parseBarcode(trimmed);
    if (parsed.kind === "STUDENT_CARD") {
      void resolveStudentFromCard(parsed.normalized);
      return;
    }
    setSelectedStudent({
      kind: "schoolNumber",
      schoolNumber: trimmed,
    });
    setStudentInput("");
    setFeedback({
      tone: "success",
      message: `Okul numarası seçildi: ${trimmed}. Şimdi kitabın demirbaş barkodunu girin veya okutun.`,
    });
  };

  const handleCheckoutSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedCopy = copyInput.trim();
    if (!trimmedCopy) {
      return;
    }
    const parsed = parseBarcode(trimmedCopy);
    if (parsed.kind === "ISBN_13") {
      setFeedback({
        tone: "warning",
        message:
          "ISBN okutuldu; ödünç/iade işlemi için fiziksel nüshanın demirbaş barkodunu okutun.",
      });
      return;
    }
    if (parsed.kind !== "ASSET_CODE") {
      setFeedback({
        tone: "warning",
        message:
          "Lütfen geçerli bir demirbaş numarası girin (örn. FRB-2026-000001).",
      });
      return;
    }

    let studentToUse = selectedStudent;
    if (!studentToUse && studentInput.trim()) {
      const parsedStudent = parseBarcode(studentInput.trim());
      if (parsedStudent.kind === "STUDENT_CARD") {
        setFeedback({
          tone: "warning",
          message:
            "Öğrenci kart kodunu önce 'Öğrenciyi Seç' ile doğrulayın veya kartı USB okuyucu ile okutun.",
        });
        return;
      }
      studentToUse = {
        kind: "schoolNumber",
        schoolNumber: studentInput.trim(),
      };
      setSelectedStudent(studentToUse);
    }

    void performCheckout(parsed.normalized, studentToUse ?? undefined);
  };

  const handleReturnSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedCopy = copyInput.trim();
    if (!trimmedCopy) {
      return;
    }
    const parsed = parseBarcode(trimmedCopy);
    if (parsed.kind === "ISBN_13") {
      setFeedback({
        tone: "warning",
        message:
          "ISBN okutuldu; ödünç/iade işlemi için fiziksel nüshanın demirbaş barkodunu okutun.",
      });
      return;
    }
    if (parsed.kind !== "ASSET_CODE") {
      setFeedback({
        tone: "warning",
        message:
          "Lütfen geçerli bir demirbaş numarası girin (örn. FRB-2026-000001).",
      });
      return;
    }
    void performReturn(parsed.normalized, returnCondition);
  };

  const getFeedbackStyle = (tone: DeskFeedback["tone"]) => {
    if (tone === "success") {
      return {
        backgroundColor: "var(--success-bg)",
        borderColor: "var(--success-border)",
        color: "var(--success-fg)",
      };
    }
    if (tone === "warning") {
      return {
        backgroundColor: "var(--warning-bg)",
        borderColor: "var(--warning-border)",
        color: "var(--warning-fg)",
      };
    }
    return {
      backgroundColor: "var(--alert-bg)",
      borderColor: "var(--alert-border)",
      color: "var(--alert-fg)",
    };
  };

  return (
    <section aria-label="Dolaşım Masası" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold">Dolaşım Masası</h1>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            USB HID barkod okuyucu aktif (2 okutma ile hızlı ödünç, 1 okutma ile
            hızlı iade • Esc: sıfırla)
          </p>
        </div>

        <div
          className="inline-flex rounded border p-1 gap-1"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--border-default)",
          }}
        >
          <button
            type="button"
            data-testid="desk-mode-checkout"
            aria-pressed={mode === "checkout"}
            onClick={() => {
              setMode("checkout");
              setFeedback(null);
              setPromotedReservation(null);
            }}
            className="rounded px-3 py-1.5 text-sm font-semibold cursor-pointer"
            style={
              mode === "checkout"
                ? {
                    backgroundColor: "var(--brand-bg)",
                    color: "var(--brand-fg)",
                  }
                : {
                    backgroundColor: "transparent",
                    color: "var(--text-primary)",
                  }
            }
          >
            Ödünç Ver
          </button>
          <button
            type="button"
            data-testid="desk-mode-return"
            aria-pressed={mode === "return"}
            onClick={() => {
              setMode("return");
              setFeedback(null);
              setPromotedReservation(null);
            }}
            className="rounded px-3 py-1.5 text-sm font-semibold cursor-pointer"
            style={
              mode === "return"
                ? {
                    backgroundColor: "var(--brand-bg)",
                    color: "var(--brand-fg)",
                  }
                : {
                    backgroundColor: "transparent",
                    color: "var(--text-primary)",
                  }
            }
          >
            İade Al
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.tone === "error" ? "alert" : "status"}
          data-testid="desk-feedback"
          className="rounded border p-3.5 text-sm font-medium"
          style={getFeedbackStyle(feedback.tone)}
        >
          {feedback.message}
        </div>
      )}

      {promotedReservation && (
        <div
          role="alert"
          data-testid="desk-promoted-reservation"
          className="rounded border-2 p-4 space-y-1"
          style={{
            backgroundColor: "var(--warning-bg)",
            borderColor: "var(--warning-border)",
            color: "var(--warning-fg)",
          }}
        >
          <p className="text-sm font-bold uppercase">
            Rezerve Edildi — Ayırma Rafına Koyun
          </p>
          <p className="text-sm">
            <strong>{promotedReservation.materialTitle}</strong> (
            <span className="font-mono">
              {promotedReservation.assignedCopyAssetNumber ?? "—"}
            </span>
            ) nüshası sıradaki öğrenci{" "}
            <strong>{promotedReservation.studentFullName}</strong> (
            {promotedReservation.studentSchoolNumber}) için ayrıldı.
          </p>
          <p className="text-xs font-semibold">
            Son Teslim Alma Tarihi:{" "}
            {formatDateTimeTr(promotedReservation.expiresAt)}
          </p>
        </div>
      )}

      {mode === "checkout" ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Step 1: Student Selection */}
          <div
            className="rounded border p-4 space-y-3"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-default)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold">1. Öğrenci Seçimi</h2>
              {selectedStudent && (
                <button
                  type="button"
                  onClick={clearDeskStudent}
                  data-testid="desk-clear-student"
                  className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer"
                  style={{
                    backgroundColor: "var(--surface-card)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                >
                  Öğrenciyi Temizle
                </button>
              )}
            </div>

            {selectedStudent ? (
              <div
                data-testid="desk-selected-student"
                className="rounded border p-3"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--success-border)",
                }}
              >
                <p
                  className="text-xs font-bold uppercase"
                  style={{ color: "var(--success-fg)" }}
                >
                  Seçili Öğrenci
                </p>
                <p className="text-base font-bold mt-0.5">
                  {selectedStudent.fullName ??
                    `Okul No: ${selectedStudent.schoolNumber}`}
                </p>
                <p
                  className="text-xs mt-0.5"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Okul No: {selectedStudent.schoolNumber}
                  {selectedStudent.grade && selectedStudent.section
                    ? ` • Sınıf: ${selectedStudent.grade}/${selectedStudent.section}`
                    : ""}
                </p>
              </div>
            ) : (
              <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
                Öğrenci kütüphane kartını USB okuyucu ile okutun veya aşağıdan
                okul numarası / kart kodu girin.
              </p>
            )}

            <form
              onSubmit={handleSelectStudentSubmit}
              className="flex flex-wrap gap-2"
            >
              <input
                type="text"
                value={studentInput}
                onChange={(e) => setStudentInput(e.target.value)}
                placeholder="Okul No (örn. SYN-0901) veya kart kodu..."
                aria-label="Öğrenci okul numarası veya kart kodu"
                data-testid="desk-student-input"
                className="flex-1 min-w-44 rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => setCameraTarget("student")}
                data-testid="desk-student-camera-button"
                className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                Kamera
              </button>
              <button
                type="submit"
                disabled={busy || studentInput.trim().length === 0}
                data-testid="desk-select-student-submit"
                className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                Öğrenciyi Seç
              </button>
            </form>
          </div>

          {/* Step 2: Physical Copy Checkout */}
          <form
            onSubmit={handleCheckoutSubmit}
            className="rounded border p-4 space-y-3"
            style={{
              backgroundColor: "var(--surface-subtle)",
              borderColor: "var(--border-default)",
            }}
          >
            <h2 className="text-sm font-bold">2. Fiziksel Nüsha Okutma</h2>
            <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
              Öğrenci seçiliyken kitabın demirbaş barkodunu okuttuğunuzda ödünç
              işlemi otomatik olarak tamamlanır.
            </p>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={copyInput}
                onChange={(e) => setCopyInput(e.target.value)}
                placeholder="Demirbaş kodu (örn. FRB-2026-000001)..."
                aria-label="Demirbaş barkod kodu"
                data-testid="desk-copy-input"
                className="flex-1 min-w-44 rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => setCameraTarget("checkout_copy")}
                data-testid="desk-checkout-camera-button"
                className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                Kamera
              </button>
              <button
                type="submit"
                disabled={busy || copyInput.trim().length === 0}
                data-testid="desk-checkout-submit"
                className="rounded px-4 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--brand-bg)",
                  color: "var(--brand-fg)",
                }}
              >
                {busy ? "İşleniyor..." : "Ödünç Ver"}
              </button>
            </div>
          </form>
        </div>
      ) : (
        <form
          onSubmit={handleReturnSubmit}
          className="rounded border p-4 space-y-3"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--border-default)",
          }}
        >
          <h2 className="text-sm font-bold">Hızlı İade Alma (1 Okutma)</h2>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            Fiziksel kondisyonu seçip kitabın demirbaş barkodunu okutun.
            Rezervasyon sırası varsa sistem otomatik olarak uyarı gösterir.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label
                htmlFor="desk-return-condition"
                className="block text-xs font-semibold mb-1"
              >
                Fiziksel Kondisyon
              </label>
              <select
                id="desk-return-condition"
                data-testid="desk-return-condition"
                value={returnCondition}
                onChange={(e) =>
                  setReturnCondition(e.target.value as CopyCondition)
                }
                className="w-full rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                {COPY_CONDITIONS.map((cond) => (
                  <option key={cond} value={cond}>
                    {COPY_CONDITION_LABELS_TR[cond]}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2 flex flex-wrap gap-2">
              <input
                type="text"
                value={copyInput}
                onChange={(e) => setCopyInput(e.target.value)}
                placeholder="İade alınacak demirbaş kodu..."
                aria-label="İade alınacak demirbaş kodu"
                data-testid="desk-copy-input"
                className="flex-1 min-w-44 rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => setCameraTarget("return_copy")}
                data-testid="desk-return-camera-button"
                className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                Kamera
              </button>
              <button
                type="submit"
                disabled={busy || copyInput.trim().length === 0}
                data-testid="desk-return-submit"
                className="rounded px-4 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--brand-bg)",
                  color: "var(--brand-fg)",
                }}
              >
                {busy ? "İşleniyor..." : "İade Al"}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Session Recap */}
      <div className="space-y-2">
        <h2 className="text-sm font-bold">Bu Oturumdaki Son İşlemler</h2>
        {sessionLog.length === 0 ? (
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            Bu oturumda henüz ödünç veya iade işlemi yapılmadı.
          </p>
        ) : (
          <ul
            data-testid="desk-session-log"
            className="rounded border divide-y text-sm"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-default)",
            }}
          >
            {sessionLog.map((entry) => (
              <li
                key={entry.id}
                className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                style={{ borderColor: "var(--border-default)" }}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="rounded px-2 py-0.5 text-xs font-bold"
                    style={
                      entry.type === "checkout"
                        ? {
                            backgroundColor: "var(--badge-bg)",
                            color: "var(--badge-fg)",
                          }
                        : {
                            backgroundColor: "var(--success-bg)",
                            color: "var(--success-fg)",
                          }
                    }
                  >
                    {entry.type === "checkout" ? "Ödünç" : "İade"}
                  </span>
                  <span className="font-semibold">{entry.title}</span>
                  <span
                    className="font-mono text-xs"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    ({entry.assetNumber})
                  </span>
                </div>
                <span
                  className="text-xs"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {entry.detail} • {entry.time}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <CameraBarcodeScannerModal
        open={cameraTarget !== null}
        title={
          cameraTarget === "student"
            ? "Öğrenci Kartı Okut"
            : cameraTarget === "return_copy"
              ? "İade Nüsha Barkodu Okut"
              : "Ödünç Nüsha Barkodu Okut"
        }
        hint={
          cameraTarget === "student"
            ? "Öğrenci kartındaki Code 128 barkodunu çerçeve içine hizalayın."
            : "Kitabın demirbaş barkodunu (FRB-...) çerçeve içine hizalayın."
        }
        onDetected={handleCameraDetected}
        onClose={() => setCameraTarget(null)}
      />
    </section>
  );
}

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  COPY_CONDITIONS,
  COPY_CONDITION_LABELS_TR,
  isBookBarcode,
  parseBarcode,
  type CopyCondition,
  type ReservationDto,
  type StudentCardDeskSummary,
  type TeacherSummaryDto,
} from "@farabi/shared";
import { useBarcodeScanner } from "../hooks/useBarcodeScanner";
import { formatApiError } from "../lib/api-client";
import { checkoutCopy, listLoans, returnCopy } from "../lib/circulation-client";
import { formatDateTimeTr, formatDateTr } from "../lib/date-format";
import { lookupBarcode } from "../lib/inventory-client";
import CameraBarcodeScannerModal from "./CameraBarcodeScannerModal";
import { CameraIcon, UserIcon } from "./Icons";
import { TeacherPickerDialog } from "./TeacherPickerDialog";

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

interface SelectedTeacher {
  kind: "teacher";
  teacherUserId: string;
  fullName: string;
}

type SelectedBorrower = SelectedStudent | SelectedTeacher;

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
const MAX_MISSED_SCANS = 10;

const BOOK_IN_STUDENT_FIELD_MESSAGE =
  "Bu bir kitap barkodu, okul numarası değil. Önce öğrencinin okul numarasını girin veya kartını okutun.";

/** How a scan is named on screen; card tokens are never shown. */
function describeScan(rawCode: string): string {
  const { normalized } = parseBarcode(rawCode);
  return /^frb_card_/i.test(normalized)
    ? "Öğrenci kartı"
    : (normalized || rawCode.trim()).slice(0, 40);
}

function formatCurrentTimeTr(): string {
  return new Intl.DateTimeFormat("tr-TR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date());
}

interface CirculationDeskPageProps {
  /** False for student assistants: no loan lists and no lending to teachers. */
  isLibraryStaff: boolean;
}

export default function CirculationDeskPage({
  isLibraryStaff,
}: CirculationDeskPageProps) {
  const [mode, setMode] = useState<DeskMode>("checkout");
  const [borrower, setBorrower] = useState<SelectedBorrower | null>(null);
  const [teacherPickerOpen, setTeacherPickerOpen] = useState(false);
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
  const [loanStats, setLoanStats] = useState<{
    activeCount: number;
    overdueCount: number;
  } | null>(null);
  /** Scans that arrived while a request was running. They were not saved and must be repeated. */
  const [missedScans, setMissedScans] = useState<string[]>([]);
  const inFlightRef = useRef(false);
  /** Ignores the loan counts of a borrower who is no longer the selected one. */
  const latestStatsRef = useRef(0);
  const sectionRef = useRef<HTMLElement>(null);
  const studentInputRef = useRef<HTMLInputElement>(null);
  const copyInputRef = useRef<HTMLInputElement>(null);
  const conditionByKeyboardRef = useRef(false);

  /** One request at a time: a scan during a request is refused, and stays listed until it is repeated. */
  const refuseWhileBusy = (rawCode: string): boolean => {
    if (!inFlightRef.current) {
      return false;
    }
    const label = describeScan(rawCode);
    setMissedScans((prev) =>
      [label, ...prev.filter((item) => item !== label)].slice(
        0,
        MAX_MISSED_SCANS,
      ),
    );
    return true;
  };

  const clearMissedScan = useCallback((rawCode: string) => {
    const label = describeScan(rawCode);
    setMissedScans((prev) => prev.filter((item) => item !== label));
  }, []);

  const refreshLoanStats = useCallback(
    async (current: SelectedBorrower | null) => {
      latestStatsRef.current += 1;
      const request = latestStatsRef.current;
      if (!current || !isLibraryStaff) {
        setLoanStats(null);
        return;
      }
      try {
        const res = await listLoans(
          current.kind === "teacher"
            ? {
                limit: 100,
                status: "active",
                teacherUserId: current.teacherUserId,
              }
            : { page: 1, limit: 25, status: "active", q: current.schoolNumber },
        );
        if (request !== latestStatsRef.current) {
          return;
        }
        const matched =
          current.kind === "teacher"
            ? res.items
            : res.items.filter(
                (loan) =>
                  (current.studentId && loan.studentId === current.studentId) ||
                  loan.studentSchoolNumber?.toUpperCase() ===
                    current.schoolNumber.toUpperCase(),
              );
        const overdueCount = matched.filter(
          (loan) => loan.isOverdue || loan.status === "overdue",
        ).length;
        setLoanStats({
          activeCount: matched.length,
          overdueCount,
        });
      } catch {
        if (request === latestStatsRef.current) {
          setLoanStats(null);
        }
      }
    },
    [isLibraryStaff],
  );

  useEffect(() => {
    void refreshLoanStats(borrower);
  }, [borrower, refreshLoanStats]);

  const appendLog = useCallback((entry: Omit<SessionLogEntry, "id" | "time">) => {
    const newEntry: SessionLogEntry = {
      ...entry,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      time: formatCurrentTimeTr(),
    };
    setSessionLog((prev) => [newEntry, ...prev].slice(0, MAX_SESSION_LOG));
  }, []);

  const clearBorrower = useCallback(() => {
    setBorrower(null);
    setStudentInput("");
    setFeedback(null);
    studentInputRef.current?.focus();
  }, []);

  const selectSchoolNumber = useCallback(
    (schoolNumber: string) => {
      setBorrower({ kind: "schoolNumber", schoolNumber });
      clearMissedScan(schoolNumber);
      setFeedback({
        tone: "success",
        message: `Okul numarası seçildi: ${schoolNumber}. Şimdi kitabın demirbaş barkodunu girin veya okutun.`,
      });
    },
    [clearMissedScan],
  );

  const selectTeacher = (teacher: TeacherSummaryDto) => {
    setTeacherPickerOpen(false);
    setStudentInput("");
    setPromotedReservation(null);
    setBorrower({
      kind: "teacher",
      teacherUserId: teacher.userId,
      fullName: teacher.fullName,
    });
    setFeedback({
      tone: "success",
      message: `Öğretmen seçildi: ${teacher.fullName}. Şimdi kitabın demirbaş barkodunu okutun.`,
    });
    copyInputRef.current?.focus();
  };

  /** After a request: moves on to the book field, unless another scan is already being typed. */
  const leaveEmptyStudentField = useCallback(() => {
    const field = studentInputRef.current;
    if (field && document.activeElement === field && field.value === "") {
      copyInputRef.current?.focus();
    }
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
      setBorrower({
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
      clearMissedScan(cardToken);
      leaveEmptyStudentField();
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
  }, [clearMissedScan, leaveEmptyStudentField]);

  /** A code with letters or dashes may be one of the school's own asset codes, so the server is asked. */
  const resolveSchoolNumberOrCopy = useCallback(
    async (schoolNumber: string) => {
      inFlightRef.current = true;
      setBusy(true);
      setFeedback(null);
      setPromotedReservation(null);
      try {
        const lookup = await lookupBarcode(schoolNumber);
        if (lookup.kind === "ASSET_CODE" && lookup.copy) {
          setFeedback({
            tone: "error",
            message: BOOK_IN_STUDENT_FIELD_MESSAGE,
          });
          return;
        }
        selectSchoolNumber(schoolNumber);
        leaveEmptyStudentField();
      } catch (err) {
        setFeedback({
          tone: "error",
          message: formatApiError(
            err,
            "Okul numarası kontrol edilirken bir hata oluştu.",
          ),
        });
      } finally {
        inFlightRef.current = false;
        setBusy(false);
      }
    },
    [leaveEmptyStudentField, selectSchoolNumber],
  );

  const performCheckout = useCallback(
    async (assetNumber: string, borrowerOverride?: SelectedBorrower) => {
      if (inFlightRef.current) {
        return;
      }
      const activeBorrower = borrowerOverride ?? borrower;
      if (!activeBorrower) {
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
          activeBorrower.kind === "teacher"
            ? { teacherUserId: activeBorrower.teacherUserId, assetNumber }
            : activeBorrower.studentId !== undefined
              ? { studentId: activeBorrower.studentId, assetNumber }
              : { schoolNumber: activeBorrower.schoolNumber, assetNumber };
        const result = await checkoutCopy(payload);
        const dueDateText = formatDateTr(result.loan.dueAt);
        const borrowerLabel =
          activeBorrower.kind === "teacher"
            ? activeBorrower.fullName
            : (result.loan.studentFullName ??
              result.loan.studentSchoolNumber ??
              activeBorrower.schoolNumber);
        const fulfilledNote = result.fulfilledReservationId
          ? " Rezervasyon teslim edildi."
          : "";
        setFeedback({
          tone: "success",
          message: `Ödünç verildi: ${result.loan.materialTitle} (${result.loan.assetNumber}) — ${borrowerLabel}. Son Teslim Tarihi: ${dueDateText}.${fulfilledNote}`,
        });
        clearMissedScan(assetNumber);
        appendLog({
          type: "checkout",
          assetNumber: result.loan.assetNumber,
          title: result.loan.materialTitle,
          detail: `${borrowerLabel} • Son Teslim: ${dueDateText}`,
        });
        void refreshLoanStats(activeBorrower);
      } catch (err) {
        setFeedback({
          tone: "error",
          message: `${assetNumber}: ${formatApiError(err, "Ödünç verme işlemi başarısız oldu.")}`,
        });
      } finally {
        inFlightRef.current = false;
        setBusy(false);
      }
    },
    [
      appendLog,
      clearMissedScan,
      borrower,
      refreshLoanStats,
    ],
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
      // The condition belongs to this book only. Reset now, not when the answer arrives, so a choice made
      // for the next book in the meantime is kept.
      setReturnCondition("good");
      try {
        const result = await returnCopy({
          assetNumber,
          condition,
        });
        const conditionLabel = COPY_CONDITION_LABELS_TR[result.copy.condition];
        const shelfLoc = result.copy.shelfLocation;
        const shelfPromptText = shelfLoc
          ? ` • Raf Yerleşimi: ${shelfLoc.unitName} · ${shelfLoc.code}${shelfLoc.label ? ` (${shelfLoc.label})` : ""}`
          : "";
        clearMissedScan(assetNumber);
        if (result.copy.loanStatus === "reserved") {
          // Null for a student assistant, who is not told whose reservation it is.
          const promoted = result.promotedReservation;
          setPromotedReservation(promoted);
          setFeedback({
            tone: "warning",
            message: `İade alındı: ${result.loan.materialTitle} (${result.copy.assetNumber}) • Kondisyon: ${conditionLabel}. Sıradaki öğrenci için rezerve edildi!${promoted ? shelfPromptText : " Kitabı ayırma rafına koyun."}`,
          });
          appendLog({
            type: "return",
            assetNumber: result.copy.assetNumber,
            title: result.loan.materialTitle,
            detail: `Rezerve Edildi${promoted ? ` (${promoted.studentFullName})` : ""}${shelfLoc ? ` • Raf: ${shelfLoc.code}` : ""}`,
          });
        } else {
          setFeedback({
            tone: "success",
            message: `İade alındı: ${result.loan.materialTitle} (${result.copy.assetNumber}) • Kondisyon: ${conditionLabel}. Raf için müsait.${shelfPromptText}`,
          });
          appendLog({
            type: "return",
            assetNumber: result.copy.assetNumber,
            title: result.loan.materialTitle,
            detail: `Müsait • ${conditionLabel}${shelfLoc ? ` • Raf: ${shelfLoc.code}` : ""}`,
          });
        }
      } catch (err) {
        // Not returned: offer the same condition again unless a new one was chosen.
        setReturnCondition((prev) => (prev === "good" ? condition : prev));
        setFeedback({
          tone: "error",
          message: `${assetNumber}: ${formatApiError(err, "İade alma işlemi başarısız oldu.")}`,
        });
      } finally {
        inFlightRef.current = false;
        setBusy(false);
      }
    },
    [appendLog, clearMissedScan],
  );

  /** Student field and student camera. Returns true if the student was selected at once. */
  const handleStudentCode = (rawCode: string): boolean => {
    if (refuseWhileBusy(rawCode)) {
      return false;
    }
    const parsed = parseBarcode(rawCode);
    if (parsed.kind === "STUDENT_CARD") {
      void resolveStudentFromCard(parsed.normalized);
      return false;
    }
    if (isBookBarcode(rawCode)) {
      setFeedback({ tone: "error", message: BOOK_IN_STUDENT_FIELD_MESSAGE });
      return false;
    }
    const schoolNumber = rawCode.trim();
    if (parsed.kind === "ASSET_CODE" && !/^\d+$/.test(parsed.normalized)) {
      void resolveSchoolNumberOrCopy(schoolNumber);
      return false;
    }
    selectSchoolNumber(schoolNumber);
    return true;
  };

  /**
   * Every book scan, whether it came from the field, the camera or a USB reader outside the fields.
   * `typedStudent` is a school number typed but not yet confirmed.
   */
  const handleCopyCode = (rawCode: string, typedStudent = "") => {
    if (refuseWhileBusy(rawCode)) {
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
          "Tanımlanamayan barkod okutuldu; lütfen geçerli bir öğrenci kartı veya demirbaş barkodu (örn. FRB-2026-000001) okutun.",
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

    let target = borrower;
    if (!target && typedStudent) {
      if (parseBarcode(typedStudent).kind === "STUDENT_CARD") {
        setFeedback({
          tone: "warning",
          message:
            "Öğrenci kart kodunu önce 'Öğrenciyi Seç' ile doğrulayın veya kartı USB okuyucu ile okutun.",
        });
        return;
      }
      if (isBookBarcode(typedStudent)) {
        setFeedback({ tone: "error", message: BOOK_IN_STUDENT_FIELD_MESSAGE });
        return;
      }
      target = { kind: "schoolNumber", schoolNumber: typedStudent };
      setBorrower(target);
      setStudentInput("");
    }
    if (!target) {
      setFeedback({
        tone: "warning",
        message:
          "Önce öğrenci kartı okutun veya okul numarası girin, ardından kitap demirbaş barkodunu okutun.",
      });
      return;
    }
    void performCheckout(parsed.normalized, target);
  };

  useBarcodeScanner({
    enabled: cameraTarget === null && !teacherPickerOpen,
    onScan: handleCopyCode,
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
          setBorrower(null);
          const active = document.activeElement;
          if (
            active === document.body ||
            sectionRef.current?.contains(active)
          ) {
            studentInputRef.current?.focus();
          }
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, cameraTarget]);

  const handleCameraDetected = (value: string) => {
    const target = cameraTarget;
    setCameraTarget(null);
    const code = value.trim();
    if (!target || !code) {
      return;
    }
    if (target === "student") {
      handleStudentCode(code);
    } else {
      handleCopyCode(code, studentInput.trim());
    }
  };

  // Both fields are emptied on submit: text left behind would be glued to the next scan.
  const handleSelectStudentSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = studentInput.trim();
    if (!code) {
      return;
    }
    setStudentInput("");
    if (handleStudentCode(code)) {
      copyInputRef.current?.focus();
    }
  };

  const handleCopySubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = copyInput.trim();
    if (!code) {
      return;
    }
    setCopyInput("");
    handleCopyCode(code, studentInput.trim());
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

  const selectedClass =
    borrower && borrower.kind !== "teacher" && borrower.grade && borrower.section
      ? `${borrower.grade}/${borrower.section}`
      : null;

  return (
    <section
      ref={sectionRef}
      aria-label="Dolaşım Masası"
      className="space-y-5"
    >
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

      {missedScans.length > 0 && (
        <div
          role="alert"
          data-testid="desk-missed-scans"
          className="rounded border-2 p-4 flex flex-wrap items-center justify-between gap-3"
          style={getFeedbackStyle("error")}
        >
          <div className="space-y-1 min-w-0">
            <p className="text-sm font-bold">
              Kaydedilmedi — yeniden okutun: {missedScans.join(", ")}
            </p>
            <p className="text-xs">
              Bu okutma, önceki işlem sürerken geldi.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMissedScans([])}
            data-testid="desk-missed-dismiss"
            className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer shrink-0"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border-strong)",
              color: "var(--farabi-text)",
            }}
          >
            Uyarıyı Kapat
          </button>
        </div>
      )}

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
        <div className="space-y-4">
          {borrower && (
            <div
              data-testid="desk-selected-student"
              className="rounded border-2 px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              style={{
                backgroundColor: "var(--farabi-teal-soft)",
                borderColor: "var(--farabi-teal)",
                color: "var(--farabi-text)",
              }}
            >
              <div className="flex flex-wrap items-center gap-3 min-w-0">
                <span
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full shrink-0"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    color: "var(--farabi-teal-text)",
                    border: "1px solid var(--farabi-teal)",
                  }}
                >
                  <UserIcon width={18} height={18} />
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="text-[11px] font-bold uppercase tracking-wider"
                      style={{ color: "var(--farabi-teal-text)" }}
                    >
                      {borrower.kind === "teacher"
                        ? "Seçili Öğretmen"
                        : "Seçili Öğrenci"}
                    </span>
                    {selectedClass && (
                      <span
                        className="rounded px-2 py-0.5 text-[11px] font-bold"
                        style={{
                          backgroundColor: "var(--farabi-surface)",
                          color: "var(--farabi-text)",
                        }}
                      >
                        {selectedClass}
                      </span>
                    )}
                    {loanStats && (
                      <span
                        className="rounded px-2 py-0.5 text-[11px] font-semibold tabular-nums"
                        style={{
                          backgroundColor: "var(--farabi-surface)",
                          color: "var(--farabi-text)",
                        }}
                      >
                        Aktif Ödünç: {loanStats.activeCount}
                      </span>
                    )}
                    {loanStats && (
                      <span
                        className="rounded px-2 py-0.5 text-[11px] font-bold tabular-nums"
                        style={
                          loanStats.overdueCount > 0
                            ? {
                                backgroundColor: "var(--farabi-danger-soft)",
                                color: "var(--farabi-danger-text)",
                              }
                            : {
                                backgroundColor: "var(--farabi-surface)",
                                color: "var(--farabi-teal-text)",
                              }
                        }
                      >
                        {loanStats.overdueCount > 0
                          ? `Gecikmiş: ${loanStats.overdueCount}`
                          : "Gecikme Yok"}
                      </span>
                    )}
                  </div>
                  <p className="text-base font-bold leading-snug mt-0.5">
                    {borrower.kind === "teacher" ? (
                      borrower.fullName
                    ) : (
                      <>
                        {borrower.fullName ??
                          `Okul No: ${borrower.schoolNumber}`}{" "}
                        <span
                          className="text-xs font-mono tabular-nums font-semibold"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          ({borrower.schoolNumber})
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={clearBorrower}
                data-testid="desk-clear-student"
                className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer shrink-0 whitespace-nowrap"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border-strong)",
                  color: "var(--farabi-text)",
                }}
              >
                Değiştir / Temizle
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Step 1: Student Selection */}
            <div
              className="rounded p-4 space-y-3"
              style={
                !borrower
                  ? {
                      backgroundColor: "var(--farabi-surface)",
                      border: "2px solid var(--farabi-primary)",
                    }
                  : {
                      backgroundColor: "var(--farabi-surface-subtle)",
                      border: "1px solid var(--farabi-border)",
                    }
              }
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold tabular-nums"
                    style={
                      !borrower
                        ? {
                            backgroundColor: "var(--farabi-primary)",
                            color: "var(--farabi-on-primary)",
                          }
                        : {
                            backgroundColor: "var(--farabi-teal-soft)",
                            color: "var(--farabi-teal-text)",
                          }
                    }
                  >
                    1
                  </span>
                  <span>{isLibraryStaff ? "Ödünç Alan" : "Öğrenci Seçimi"}</span>
                </h2>
                <span
                  className="text-[11px] font-semibold"
                  style={{
                    color: !borrower
                      ? "var(--farabi-primary-text)"
                      : "var(--farabi-teal-text)",
                  }}
                >
                  {!borrower ? "Aktif Adım" : "Tamamlandı"}
                </span>
              </div>

              <p
                className="text-xs"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Öğrenci kütüphane kartını USB okuyucu ile okutun veya okul
                numarası / kart kodu girin.
              </p>

              <form
                onSubmit={handleSelectStudentSubmit}
                className="flex flex-wrap sm:flex-nowrap items-center gap-2"
              >
                <input
                  ref={studentInputRef}
                  type="text"
                  value={studentInput}
                  onChange={(e) => setStudentInput(e.target.value)}
                  placeholder="Okul no veya kart kodu..."
                  aria-label="Öğrenci okul numarası veya kart kodu"
                  data-testid="desk-student-input"
                  className="min-w-0 flex-1 w-full rounded border px-3 py-2 text-sm tabular-nums"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text)",
                  }}
                />
                <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setCameraTarget("student")}
                    data-testid="desk-student-camera-button"
                    className="inline-flex items-center justify-center gap-1.5 rounded border px-2.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60 shrink-0 whitespace-nowrap"
                    style={{
                      backgroundColor: "var(--farabi-surface)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    <CameraIcon width={14} height={14} />
                    <span>Kamera</span>
                  </button>
                  <button
                    type="submit"
                    disabled={studentInput.trim().length === 0}
                    data-testid="desk-select-student-submit"
                    className="flex-1 sm:flex-none rounded px-3 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
                    style={
                      !borrower
                        ? {
                            backgroundColor: "var(--farabi-primary)",
                            color: "var(--farabi-on-primary)",
                          }
                        : {
                            backgroundColor: "var(--farabi-surface)",
                            border: "1px solid var(--farabi-border)",
                            color: "var(--farabi-text)",
                          }
                    }
                  >
                    Öğrenciyi Seç
                  </button>
                </div>
              </form>

              {isLibraryStaff && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setTeacherPickerOpen(true)}
                  data-testid="desk-pick-teacher"
                  className="inline-flex items-center gap-1.5 rounded border px-2.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                >
                  <UserIcon width={14} height={14} />
                  <span>Öğretmene Ödünç Ver</span>
                </button>
              )}
            </div>

            {/* Step 2: Physical Copy Checkout */}
            <form
              onSubmit={handleCopySubmit}
              className="rounded p-4 space-y-3"
              style={
                borrower
                  ? {
                      backgroundColor: "var(--farabi-surface)",
                      border: "2px solid var(--farabi-primary)",
                    }
                  : {
                      backgroundColor: "var(--farabi-surface-subtle)",
                      border: "1px solid var(--farabi-border)",
                    }
              }
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold flex items-center gap-2">
                  <span
                    className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold tabular-nums"
                    style={
                      borrower
                        ? {
                            backgroundColor: "var(--farabi-primary)",
                            color: "var(--farabi-on-primary)",
                          }
                        : {
                            border: "1px solid var(--farabi-border-strong)",
                            color: "var(--farabi-text-muted)",
                          }
                    }
                  >
                    2
                  </span>
                  <span>Fiziksel Nüsha Okutma</span>
                </h2>
                <span
                  className="text-[11px] font-semibold"
                  style={{
                    color: borrower
                      ? "var(--farabi-primary-text)"
                      : "var(--farabi-text-muted)",
                  }}
                >
                  {borrower
                    ? "Okutmaya Hazır"
                    : isLibraryStaff
                      ? "Ödünç Alan Bekleniyor"
                      : "Öğrenci Bekleniyor"}
                </span>
              </div>

              <p
                className="text-xs"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Ödünç alan seçiliyken kitabın demirbaş barkodunu okuttuğunuzda
                ödünç işlemi otomatik olarak tamamlanır.
              </p>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <input
                  ref={copyInputRef}
                  type="text"
                  value={copyInput}
                  onChange={(e) => setCopyInput(e.target.value)}
                  placeholder="Demirbaş barkodu (örn. FRB-000001)"
                  aria-label="Demirbaş barkod kodu"
                  data-testid="desk-copy-input"
                  className="min-w-0 flex-1 w-full rounded border px-3 py-2 text-sm font-mono tabular-nums"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text)",
                  }}
                />
                <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setCameraTarget("checkout_copy")}
                    data-testid="desk-checkout-camera-button"
                    className="inline-flex items-center justify-center gap-1.5 rounded border px-2.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60 shrink-0 whitespace-nowrap"
                    style={{
                      backgroundColor: "var(--farabi-surface)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    <CameraIcon width={14} height={14} />
                    <span>Kamera</span>
                  </button>
                  <button
                    type="submit"
                    disabled={copyInput.trim().length === 0}
                    data-testid="desk-checkout-submit"
                    className="flex-1 sm:flex-none rounded px-3.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
                    style={{
                      backgroundColor: "var(--farabi-primary)",
                      color: "var(--farabi-on-primary)",
                    }}
                  >
                    {busy ? "İşleniyor..." : "Ödünç Ver"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      ) : (
        <form
          onSubmit={handleCopySubmit}
          className="rounded p-4 space-y-3"
          style={{
            backgroundColor: "var(--farabi-surface)",
            border: "2px solid var(--farabi-primary)",
          }}
        >
          <h2 className="text-sm font-bold">Hızlı İade Alma (1 Okutma)</h2>
          <p className="text-xs" style={{ color: "var(--farabi-text-muted)" }}>
            Fiziksel kondisyonu seçip kitabın demirbaş barkodunu okutun.
            Rezervasyon sırası varsa sistem otomatik olarak uyarı gösterir.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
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
                onPointerDown={() => {
                  conditionByKeyboardRef.current = false;
                }}
                onKeyDown={() => {
                  conditionByKeyboardRef.current = true;
                }}
                onChange={(e) => {
                  setReturnCondition(e.target.value as CopyCondition);
                  // A scan typed into this list would be lost. Arrow keys still need the focus here.
                  if (!conditionByKeyboardRef.current) {
                    copyInputRef.current?.focus();
                  }
                }}
                className="w-full rounded border px-3 py-2 text-sm"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border-strong)",
                  color: "var(--farabi-text)",
                }}
              >
                {COPY_CONDITIONS.map((cond) => (
                  <option key={cond} value={cond}>
                    {COPY_CONDITION_LABELS_TR[cond]}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2 flex flex-wrap sm:flex-nowrap items-center gap-2">
              <input
                ref={copyInputRef}
                type="text"
                value={copyInput}
                onChange={(e) => setCopyInput(e.target.value)}
                placeholder="Demirbaş barkodu (örn. FRB-000001)"
                aria-label="İade alınacak demirbaş kodu"
                data-testid="desk-copy-input"
                className="min-w-0 flex-1 w-full rounded border px-3 py-2 text-sm font-mono tabular-nums"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border-strong)",
                  color: "var(--farabi-text)",
                }}
              />
              <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setCameraTarget("return_copy")}
                  data-testid="desk-return-camera-button"
                  className="inline-flex items-center justify-center gap-1.5 rounded border px-2.5 py-2 text-xs font-semibold cursor-pointer disabled:opacity-60 shrink-0 whitespace-nowrap"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                >
                  <CameraIcon width={14} height={14} />
                  <span>Kamera</span>
                </button>
                <button
                  type="submit"
                  disabled={copyInput.trim().length === 0}
                  data-testid="desk-return-submit"
                  className="flex-1 sm:flex-none rounded px-4 py-2 text-xs font-semibold cursor-pointer disabled:opacity-50 shrink-0 whitespace-nowrap"
                  style={{
                    backgroundColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
                  }}
                >
                  {busy ? "İşleniyor..." : "İade Al"}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      {/* Session Recap */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold">Bu Oturumdaki Son İşlemler</h2>
          {sessionLog.length > 0 && (
            <span
              className="text-xs font-semibold tabular-nums"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              {sessionLog.length} işlem
            </span>
          )}
        </div>
        {sessionLog.length === 0 ? (
          <div
            className="rounded border px-4 py-6 text-center text-xs"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text-muted)",
            }}
          >
            Bu oturumda henüz ödünç veya iade işlemi yapılmadı.
          </div>
        ) : (
          <div
            className="overflow-x-auto rounded border"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
            }}
          >
            <table
              data-testid="desk-session-log"
              className="w-full text-left text-sm border-collapse"
            >
              <thead>
                <tr
                  className="border-b text-xs uppercase tracking-wider"
                  style={{
                    backgroundColor: "var(--farabi-surface-subtle)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text-muted)",
                  }}
                >
                  <th className="px-3 py-2 font-bold">İşlem</th>
                  <th className="px-3 py-2 font-bold">Eser / Demirbaş</th>
                  <th className="px-3 py-2 font-bold">Detay</th>
                  <th className="px-3 py-2 font-bold text-right">Saat</th>
                </tr>
              </thead>
              <tbody>
                {sessionLog.map((entry) => (
                  <tr
                    key={entry.id}
                    className="border-t"
                    style={{ borderColor: "var(--farabi-border)" }}
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className="inline-block rounded px-2 py-0.5 text-xs font-bold"
                        style={
                          entry.type === "checkout"
                            ? {
                                backgroundColor: "var(--farabi-primary-soft)",
                                color: "var(--farabi-primary-text)",
                              }
                            : {
                                backgroundColor: "var(--farabi-teal-soft)",
                                color: "var(--farabi-teal-text)",
                              }
                        }
                      >
                        {entry.type === "checkout"
                          ? "Ödünç Verildi"
                          : "İade Alındı"}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <span className="font-semibold">{entry.title}</span>{" "}
                      <span
                        className="font-mono text-xs tabular-nums"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        ({entry.assetNumber})
                      </span>
                    </td>
                    <td
                      className="px-3 py-2 text-xs"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {entry.detail}
                    </td>
                    <td
                      className="px-3 py-2 text-xs font-mono tabular-nums text-right whitespace-nowrap"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      {entry.time}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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

      {teacherPickerOpen && (
        <TeacherPickerDialog
          onSelect={selectTeacher}
          onCancel={() => setTeacherPickerOpen(false)}
        />
      )}
    </section>
  );
}

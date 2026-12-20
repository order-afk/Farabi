import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type {
  StudentDetailDto,
  StudentPasswordResetResponse,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import {
  createStudent,
  downloadStudentCardsPdf,
  issueStudentCard,
  listStudents,
  resetStudentPassword,
  revokeStudentCard,
  updateStudent,
} from "../lib/students-client";
import { triggerBrowserDownload } from "../lib/transfer-client";
import { MoreHorizontalIcon } from "./Icons";
import StudentBulkImportPanel from "./StudentBulkImportPanel";

const PAGE_SIZE = 25;

type ActiveFilter = "all" | "true" | "false";

interface IssuedBannerState {
  studentId: string;
  studentName: string;
  schoolNumber: string;
  maskedToken: string;
  issuedAt: string;
}

function formatTurkishDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

export default function StudentsPage() {
  const [students, setStudents] = useState<StudentDetailDto[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);

  const [searchInput, setSearchInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [gradeFilter, setGradeFilter] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [activeFilter, setActiveFilter] = useState<ActiveFilter>("all");

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [gradeSections, setGradeSections] = useState<string[]>([]);
  const [cardPdfGradeSection, setCardPdfGradeSection] = useState("");
  const [showImportPanel, setShowImportPanel] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [issuedBanner, setIssuedBanner] = useState<IssuedBannerState | null>(
    null,
  );

  // Create form state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newSchoolNumber, setNewSchoolNumber] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newGrade, setNewGrade] = useState("");
  const [newSection, setNewSection] = useState("");
  const [creating, setCreating] = useState(false);

  // Edit panel state
  const [editingStudent, setEditingStudent] = useState<StudentDetailDto | null>(
    null,
  );
  const [editSchoolNumber, setEditSchoolNumber] = useState("");
  const [editFullName, setEditFullName] = useState("");
  const [editGrade, setEditGrade] = useState("");
  const [editSection, setEditSection] = useState("");
  const [editIsActive, setEditIsActive] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // Row / PDF busy indicators
  const [busyStudentId, setBusyStudentId] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Compact row actions popover menu state (fixed-positioned to avoid clipping inside overflow-x-auto)
  const [openMenu, setOpenMenu] = useState<{
    student: StudentDetailDto;
    top: number;
    right: number;
    openUp: boolean;
  } | null>(null);
  const menuPopoverRef = useRef<HTMLDivElement | null>(null);

  // One-time student password reset modal state (cleared immediately on close/unmount)
  const [resetTarget, setResetTarget] = useState<StudentDetailDto | null>(null);
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetResult, setResetResult] =
    useState<StudentPasswordResetResponse | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  // Synchronous action locks to prevent double-submit on slow HDD/legacy PCs
  const createLockRef = useRef(false);
  const editLockRef = useRef(false);
  const cardActionLockRef = useRef(false);
  const pdfLockRef = useRef(false);
  const resetLockRef = useRef(false);

  const closeResetModal = useCallback(() => {
    setResetTarget(null);
    setResetResult(null);
    setResetError(null);
    setCopyFeedback(null);
    setResetSubmitting(false);
  }, []);

  useEffect(() => {
    return () => {
      // Ensure temporary credentials are cleared on unmount.
      setResetResult(null);
    };
  }, []);

  useEffect(() => {
    if (!resetTarget) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !resetSubmitting) {
        closeResetModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [resetTarget, resetSubmitting, closeResetModal]);

  useEffect(() => {
    if (!openMenu) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        menuPopoverRef.current &&
        target &&
        !menuPopoverRef.current.contains(target) &&
        !target.closest('[data-testid="student-row-actions-btn"]')
      ) {
        setOpenMenu(null);
      }
    };
    const onScrollOrResize = () => setOpenMenu(null);

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [openMenu]);

  const loadStudents = useCallback(async () => {
    setOpenMenu(null);
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await listStudents({
        page,
        limit: PAGE_SIZE,
        q: appliedQuery || undefined,
        grade: gradeFilter.trim() || undefined,
        section: sectionFilter.trim() || undefined,
        isActive: activeFilter,
      });
      setStudents(response.items);
      setTotal(response.meta.total);
      setTotalPages(response.meta.totalPages);
      if (response.gradeSections) {
        setGradeSections(response.gradeSections);
      }
      setSelectedIds((prev) => {
        if (prev.size === 0) {
          return prev;
        }
        const visibleIds = new Set(response.items.map((s) => s.id));
        const next = new Set<string>();
        for (const id of prev) {
          if (visibleIds.has(id)) {
            next.add(id);
          }
        }
        return next;
      });
    } catch (err) {
      setErrorMessage(formatApiError(err, "Öğrenci listesi yüklenemedi."));
    } finally {
      setLoading(false);
    }
  }, [page, appliedQuery, gradeFilter, sectionFilter, activeFilter]);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setAppliedQuery(searchInput.trim());
  };

  const handleCreateSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (createLockRef.current) {
      return;
    }
    createLockRef.current = true;
    setCreating(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const created = await createStudent({
        schoolNumber: newSchoolNumber.trim(),
        fullName: newFullName.trim(),
        grade: newGrade.trim(),
        section: newSection.trim(),
      });
      setNewSchoolNumber("");
      setNewFullName("");
      setNewGrade("");
      setNewSection("");
      setShowCreateForm(false);
      setStatusMessage(
        `${created.fullName} (${created.schoolNumber}) öğrenci kaydı eklendi.`,
      );
      setPage(1);
      await loadStudents();
    } catch (err) {
      setErrorMessage(formatApiError(err, "Öğrenci kaydı oluşturulamadı."));
    } finally {
      createLockRef.current = false;
      setCreating(false);
    }
  };

  const openEditPanel = (student: StudentDetailDto) => {
    setEditingStudent(student);
    setEditSchoolNumber(student.schoolNumber);
    setEditFullName(student.fullName);
    setEditGrade(student.grade);
    setEditSection(student.section);
    setEditIsActive(student.isActive);
    setErrorMessage(null);
    setStatusMessage(null);
  };

  const handleEditSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingStudent || editLockRef.current) {
      return;
    }
    editLockRef.current = true;
    setSavingEdit(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const updated = await updateStudent(editingStudent.id, {
        schoolNumber: editSchoolNumber.trim(),
        fullName: editFullName.trim(),
        grade: editGrade.trim(),
        section: editSection.trim(),
        isActive: editIsActive,
      });
      setEditingStudent(null);
      setStatusMessage(
        `${updated.fullName} (${updated.schoolNumber}) bilgileri güncellendi.`,
      );
      await loadStudents();
    } catch (err) {
      setErrorMessage(
        formatApiError(err, "Öğrenci bilgileri güncellenemedi."),
      );
    } finally {
      editLockRef.current = false;
      setSavingEdit(false);
    }
  };

  const handleIssueCard = async (student: StudentDetailDto) => {
    if (cardActionLockRef.current) {
      return;
    }
    cardActionLockRef.current = true;
    setBusyStudentId(student.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const issued = await issueStudentCard(student.id);
      setIssuedBanner({
        studentId: student.id,
        studentName: student.fullName,
        schoolNumber: student.schoolNumber,
        maskedToken: issued.card.maskedToken,
        issuedAt: issued.card.issuedAt,
      });
      await loadStudents();
    } catch (err) {
      setErrorMessage(
        formatApiError(err, "Öğrenci kütüphane kartı üretilemedi."),
      );
    } finally {
      cardActionLockRef.current = false;
      setBusyStudentId(null);
    }
  };

  const handleRevokeCard = async (student: StudentDetailDto) => {
    if (!student.activeCard || cardActionLockRef.current) {
      return;
    }
    cardActionLockRef.current = true;
    setBusyStudentId(student.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await revokeStudentCard(student.id, student.activeCard.id);
      if (issuedBanner?.studentId === student.id) {
        setIssuedBanner(null);
      }
      setStatusMessage(
        `${student.fullName} (${student.schoolNumber}) adlı öğrencinin kütüphane kartı iptal edildi.`,
      );
      await loadStudents();
    } catch (err) {
      setErrorMessage(
        formatApiError(err, "Öğrenci kütüphane kartı iptal edilemedi."),
      );
    } finally {
      cardActionLockRef.current = false;
      setBusyStudentId(null);
    }
  };

  const openResetModal = (student: StudentDetailDto) => {
    setResetTarget(student);
    setResetResult(null);
    setResetError(null);
    setCopyFeedback(null);
  };

  const handleConfirmResetPassword = async () => {
    if (!resetTarget || resetLockRef.current) {
      return;
    }
    resetLockRef.current = true;
    setResetSubmitting(true);
    setResetError(null);
    setCopyFeedback(null);
    try {
      const response = await resetStudentPassword(resetTarget.id);
      setResetResult(response);
    } catch (err) {
      setResetError(formatApiError(err, "Öğrenci parolası sıfırlanamadı."));
    } finally {
      resetLockRef.current = false;
      setResetSubmitting(false);
    }
  };

  const handleCopyCredentials = async () => {
    if (!resetResult) {
      return;
    }
    const text = `Okul Kodu: ${resetResult.schoolCode}\nKullanıcı Adı: ${resetResult.username}\nGeçici Parola: ${resetResult.temporaryPassword}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopyFeedback("Bilgiler panoya kopyalandı.");
      } else {
        setCopyFeedback("Otomatik kopyalama desteklenmiyor; lütfen manuel seçip kopyalayın.");
      }
    } catch {
      setCopyFeedback("Panoya kopyalanamadı; lütfen manuel seçip kopyalayın.");
    }
  };

  const handleDownloadCardsPdf = async (specificStudentIds?: string[]) => {
    if (pdfLockRef.current) {
      return;
    }
    pdfLockRef.current = true;
    setDownloadingPdf(true);
    setErrorMessage(null);
    try {
      const payload =
        specificStudentIds && specificStudentIds.length > 0
          ? { studentIds: specificStudentIds }
          : selectedIds.size > 0
            ? { studentIds: [...selectedIds] }
            : cardPdfGradeSection
              ? { gradeSection: cardPdfGradeSection }
              : {
                  grade: gradeFilter.trim() || undefined,
                  section: sectionFilter.trim() || undefined,
                };

      const file = await downloadStudentCardsPdf(payload);
      triggerBrowserDownload(file);
      setStatusMessage(`Kart PDF dosyası indirildi: ${file.filename}`);
    } catch (err) {
      setErrorMessage(
        formatApiError(
          err,
          "Öğrenci kütüphane kartı PDF dosyası oluşturulamadı.",
        ),
      );
    } finally {
      pdfLockRef.current = false;
      setDownloadingPdf(false);
    }
  };

  const toggleSelectStudent = (studentId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) {
        next.delete(studentId);
      } else {
        next.add(studentId);
      }
      return next;
    });
  };

  const allVisibleSelected =
    students.length > 0 && students.every((s) => selectedIds.has(s.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(students.map((s) => s.id)));
    }
  };

  return (
    <section aria-label="Öğrenciler ve Kütüphane Kartları" className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold">Öğrenciler</h1>
          <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
            Öğrenci kayıtları, kütüphane kartı üretimi/iptali ve yazdırılabilir
            A4 kart çıktısı.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Kart PDF sınıf/şube filtresi"
            data-testid="students-cards-pdf-class-select"
            value={cardPdfGradeSection}
            onChange={(e) => setCardPdfGradeSection(e.target.value)}
            disabled={selectedIds.size > 0}
            className="rounded border px-2.5 py-1.5 text-sm disabled:opacity-60"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            <option value="">Tüm Aktif Öğrenciler</option>
            {gradeSections.map((gs) => (
              <option key={gs} value={gs}>
                {gs}
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={downloadingPdf}
            onClick={() => void handleDownloadCardsPdf()}
            data-testid="students-cards-pdf-btn"
            className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
            style={{
              backgroundColor: "var(--surface-page)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            {downloadingPdf
              ? "PDF Hazırlanıyor..."
              : selectedIds.size > 0
                ? `Seçili Kart PDF İndir (${selectedIds.size})`
                : cardPdfGradeSection
                  ? `${cardPdfGradeSection} Kart PDF İndir`
                  : "Seçili / Sınıf Kart PDF İndir"}
          </button>

          <button
            type="button"
            onClick={() => {
              setShowImportPanel((prev) => !prev);
              setErrorMessage(null);
              setStatusMessage(null);
            }}
            data-testid="student-import-toggle"
            className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer"
            style={{
              backgroundColor: "var(--surface-page)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            {showImportPanel ? "Excel Panelini Kapat" : "Toplu Excel Aktar"}
          </button>

          <button
            type="button"
            onClick={() => {
              setShowCreateForm((prev) => !prev);
              setErrorMessage(null);
              setStatusMessage(null);
            }}
            data-testid="student-create-toggle"
            className="rounded px-3.5 py-1.5 text-sm font-semibold cursor-pointer"
            style={{
              backgroundColor: "var(--brand-bg)",
              color: "var(--brand-fg)",
            }}
          >
            {showCreateForm ? "Formu Kapat" : "+ Yeni Öğrenci"}
          </button>
        </div>
      </div>

      {showImportPanel && (
        <StudentBulkImportPanel
          onClose={() => setShowImportPanel(false)}
          onImported={async (message) => {
            setStatusMessage(message);
            setShowImportPanel(false);
            setPage(1);
            await loadStudents();
          }}
        />
      )}

      {errorMessage && (
        <div
          role="alert"
          data-testid="students-error"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          data-testid="students-status"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--success-bg)",
            borderColor: "var(--success-border)",
            color: "var(--success-fg)",
          }}
        >
          {statusMessage}
        </div>
      )}

      {issuedBanner && (
        <div
          role="status"
          data-testid="card-issued-banner"
          className="rounded border p-3 flex flex-wrap items-center justify-between gap-3 text-sm"
          style={{
            backgroundColor: "var(--success-bg)",
            borderColor: "var(--success-border)",
            color: "var(--success-fg)",
          }}
        >
          <div>
            <strong>Yeni kart üretildi:</strong> {issuedBanner.studentName} (
            {issuedBanner.schoolNumber}) • Maskeli Kart:{" "}
            <code>{issuedBanner.maskedToken}</code> • Tarih:{" "}
            {formatTurkishDate(issuedBanner.issuedAt)}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={downloadingPdf}
              onClick={() =>
                void handleDownloadCardsPdf([issuedBanner.studentId])
              }
              data-testid="banner-download-card-pdf-btn"
              className="rounded border px-3 py-1 text-xs font-bold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--success-border)",
                color: "var(--text-primary)",
              }}
            >
              Kart PDF İndir
            </button>
            <button
              type="button"
              onClick={() => setIssuedBanner(null)}
              className="rounded border px-2 py-1 text-xs cursor-pointer"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            >
              Kapat
            </button>
          </div>
        </div>
      )}

      {showCreateForm && (
        <form
          onSubmit={handleCreateSubmit}
          aria-label="Yeni Öğrenci Kaydı"
          className="rounded border p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--border-default)",
          }}
        >
          <div>
            <label
              htmlFor="new-student-number"
              className="block text-xs font-semibold mb-1"
            >
              Okul No *
            </label>
            <input
              id="new-student-number"
              type="text"
              required
              maxLength={32}
              value={newSchoolNumber}
              onChange={(e) => setNewSchoolNumber(e.target.value)}
              placeholder="Örn. 2026-101"
              data-testid="student-school-number-input"
              className="w-full rounded border px-3 py-1.5 text-sm"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            />
          </div>

          <div className="sm:col-span-2 lg:col-span-1">
            <label
              htmlFor="new-student-name"
              className="block text-xs font-semibold mb-1"
            >
              Ad Soyad *
            </label>
            <input
              id="new-student-name"
              type="text"
              required
              minLength={2}
              maxLength={120}
              value={newFullName}
              onChange={(e) => setNewFullName(e.target.value)}
              placeholder="Örn. Ayşe Çelik"
              data-testid="student-fullname-input"
              className="w-full rounded border px-3 py-1.5 text-sm"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            />
          </div>

          <div>
            <label
              htmlFor="new-student-grade"
              className="block text-xs font-semibold mb-1"
            >
              Sınıf *
            </label>
            <input
              id="new-student-grade"
              type="text"
              required
              maxLength={16}
              value={newGrade}
              onChange={(e) => setNewGrade(e.target.value)}
              placeholder="Örn. 10"
              data-testid="student-grade-input"
              className="w-full rounded border px-3 py-1.5 text-sm"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            />
          </div>

          <div>
            <label
              htmlFor="new-student-section"
              className="block text-xs font-semibold mb-1"
            >
              Şube *
            </label>
            <input
              id="new-student-section"
              type="text"
              required
              maxLength={16}
              value={newSection}
              onChange={(e) => setNewSection(e.target.value)}
              placeholder="Örn. A"
              data-testid="student-section-input"
              className="w-full rounded border px-3 py-1.5 text-sm"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            />
          </div>

          <button
            type="submit"
            disabled={creating}
            data-testid="student-create-submit"
            className="rounded px-4 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
            style={{
              backgroundColor: "var(--brand-bg)",
              color: "var(--brand-fg)",
            }}
          >
            {creating ? "Kaydediliyor..." : "Öğrenciyi Kaydet"}
          </button>
        </form>
      )}

      {editingStudent && (
        <form
          onSubmit={handleEditSubmit}
          aria-label="Öğrenci Düzenle"
          data-testid="student-edit-form"
          className="rounded border p-4 space-y-3"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--border-default)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold">
              Düzenle: {editingStudent.fullName} ({editingStudent.schoolNumber})
            </h2>
            <button
              type="button"
              onClick={() => setEditingStudent(null)}
              className="rounded border px-2.5 py-1 text-xs cursor-pointer"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            >
              Vazgeç
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">
                Okul No *
              </label>
              <input
                type="text"
                required
                maxLength={32}
                value={editSchoolNumber}
                onChange={(e) => setEditSchoolNumber(e.target.value)}
                data-testid="edit-student-school-number"
                className="w-full rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                Ad Soyad *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={120}
                value={editFullName}
                onChange={(e) => setEditFullName(e.target.value)}
                data-testid="edit-student-fullname"
                className="w-full rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Sınıf *</label>
              <input
                type="text"
                required
                maxLength={16}
                value={editGrade}
                onChange={(e) => setEditGrade(e.target.value)}
                data-testid="edit-student-grade"
                className="w-full rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Şube *</label>
              <input
                type="text"
                required
                maxLength={16}
                value={editSection}
                onChange={(e) => setEditSection(e.target.value)}
                data-testid="edit-student-section"
                className="w-full rounded border px-3 py-1.5 text-sm"
                style={{
                  backgroundColor: "var(--surface-card)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={editIsActive}
                onChange={(e) => setEditIsActive(e.target.checked)}
                data-testid="edit-student-active-checkbox"
              />
              <span>Öğrenci kaydı aktif</span>
            </label>

            <button
              type="submit"
              disabled={savingEdit}
              data-testid="edit-student-save-btn"
              className="rounded px-4 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: "var(--brand-bg)",
                color: "var(--brand-fg)",
              }}
            >
              {savingEdit ? "Kaydediliyor..." : "Değişiklikleri Kaydet"}
            </button>
          </div>
        </form>
      )}

      <form
        onSubmit={handleSearchSubmit}
        className="flex flex-wrap items-end gap-2"
      >
        <div className="flex-1 min-w-48">
          <label
            htmlFor="students-search-input"
            className="block text-xs font-semibold mb-1"
          >
            Öğrenci Ara
          </label>
          <input
            id="students-search-input"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Ad soyad veya okul numarası..."
            data-testid="students-search"
            className="w-full rounded border px-3 py-1.5 text-sm"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          />
        </div>

        <div className="w-24">
          <label
            htmlFor="students-grade-filter"
            className="block text-xs font-semibold mb-1"
          >
            Sınıf
          </label>
          <input
            id="students-grade-filter"
            type="text"
            value={gradeFilter}
            onChange={(e) => {
              setPage(1);
              setGradeFilter(e.target.value);
            }}
            placeholder="Tümü"
            data-testid="students-grade-filter"
            className="w-full rounded border px-2.5 py-1.5 text-sm"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          />
        </div>

        <div className="w-24">
          <label
            htmlFor="students-section-filter"
            className="block text-xs font-semibold mb-1"
          >
            Şube
          </label>
          <input
            id="students-section-filter"
            type="text"
            value={sectionFilter}
            onChange={(e) => {
              setPage(1);
              setSectionFilter(e.target.value);
            }}
            placeholder="Tümü"
            data-testid="students-section-filter"
            className="w-full rounded border px-2.5 py-1.5 text-sm"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          />
        </div>

        <div>
          <label
            htmlFor="students-active-filter"
            className="block text-xs font-semibold mb-1"
          >
            Durum
          </label>
          <select
            id="students-active-filter"
            value={activeFilter}
            onChange={(e) => {
              setPage(1);
              setActiveFilter(e.target.value as ActiveFilter);
            }}
            data-testid="students-active-filter"
            className="rounded border px-2.5 py-1.5 text-sm"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            <option value="all">Tümü</option>
            <option value="true">Aktif</option>
            <option value="false">Pasif</option>
          </select>
        </div>

        <button
          type="submit"
          className="rounded border px-3.5 py-1.5 text-sm font-semibold cursor-pointer"
          style={{
            backgroundColor: "var(--surface-page)",
            borderColor: "var(--border-default)",
            color: "var(--text-primary)",
          }}
        >
          Ara
        </button>
      </form>

      <div
        className="overflow-x-auto rounded border"
        style={{ borderColor: "var(--border-default)" }}
      >
        <table
          data-testid="students-table"
          className="w-full text-left text-sm border-collapse"
        >
          <thead>
            <tr
              className="border-b text-xs uppercase"
              style={{
                backgroundColor: "var(--surface-subtle)",
                borderColor: "var(--border-default)",
                color: "var(--text-secondary)",
              }}
            >
              <th className="px-2 py-2 w-8">
                <input
                  type="checkbox"
                  aria-label="Tüm öğrencileri seç"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                />
              </th>
              <th className="px-3 py-2 font-bold">Okul No</th>
              <th className="px-3 py-2 font-bold">Ad Soyad</th>
              <th className="px-3 py-2 font-bold">Sınıf / Şube</th>
              <th className="px-3 py-2 font-bold">Aktif Ödünç</th>
              <th className="px-3 py-2 font-bold">Kart Durumu</th>
              <th className="px-3 py-2 font-bold text-right">İşlemler</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-3 py-5 text-center text-sm"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Öğrenciler yükleniyor...
                </td>
              </tr>
            ) : students.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-3 py-5 text-center text-sm"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Kriterlere uygun öğrenci kaydı bulunamadı.
                </td>
              </tr>
            ) : (
              students.map((student) => {
                const isBusy = busyStudentId === student.id;
                const hasActiveCard = student.activeCard !== null;
                return (
                  <tr
                    key={student.id}
                    className="border-t"
                    style={{ borderColor: "var(--border-default)" }}
                  >
                    <td className="px-2 py-2.5">
                      <input
                        type="checkbox"
                        aria-label={`${student.fullName} seç`}
                        checked={selectedIds.has(student.id)}
                        onChange={() => toggleSelectStudent(student.id)}
                      />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-xs tabular-nums whitespace-nowrap">
                      {student.schoolNumber}
                    </td>
                    <td className="px-3 py-2.5 font-semibold whitespace-nowrap">
                      {student.fullName}
                      {!student.isActive && (
                        <span
                          className="ml-2 rounded px-1.5 py-0.5 text-[11px] font-semibold"
                          style={{
                            backgroundColor: "var(--farabi-gold-soft)",
                            color: "var(--farabi-gold-text)",
                          }}
                        >
                          Pasif
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                      {student.grade}-{student.section}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums whitespace-nowrap">
                      {student.activeLoanCount}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span
                        className="rounded px-2 py-0.5 text-xs font-bold whitespace-nowrap tabular-nums"
                        style={
                          hasActiveCard
                            ? {
                                backgroundColor: "var(--farabi-teal-soft)",
                                color: "var(--farabi-teal-text)",
                              }
                            : {
                                backgroundColor: "var(--farabi-gold-soft)",
                                color: "var(--farabi-gold-text)",
                              }
                        }
                      >
                        {hasActiveCard
                          ? `Aktif Kart (${student.activeCard!.maskedToken})`
                          : "Kart Yok / İptal"}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy || !student.isActive}
                          onClick={() => void handleIssueCard(student)}
                          data-testid="issue-card-btn"
                          className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                          style={{
                            backgroundColor: "var(--farabi-surface)",
                            borderColor: "var(--farabi-border)",
                            color: "var(--farabi-text)",
                          }}
                        >
                          Kart Üret / Yenile
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          data-testid="student-row-actions-btn"
                          aria-haspopup="menu"
                          aria-expanded={openMenu?.student.id === student.id}
                          aria-label="Öğrenci işlemleri"
                          title="İşlemler"
                          onClick={(e) => {
                            if (openMenu?.student.id === student.id) {
                              setOpenMenu(null);
                              return;
                            }
                            const rect =
                              e.currentTarget.getBoundingClientRect();
                            const estimatedMenuHeight = 140;
                            const menuWidth = 192; // w-48
                            const openUp =
                              window.innerHeight - rect.bottom <
                                estimatedMenuHeight &&
                              rect.top > estimatedMenuHeight;
                            const maxRight = Math.max(
                              8,
                              window.innerWidth - menuWidth - 8,
                            );
                            const clampedRight = Math.min(
                              Math.max(8, window.innerWidth - rect.right),
                              maxRight,
                            );
                            setOpenMenu({
                              student,
                              top: openUp
                                ? Math.max(8, rect.top - 6)
                                : Math.min(
                                    window.innerHeight - estimatedMenuHeight,
                                    rect.bottom + 6,
                                  ),
                              right: clampedRight,
                              openUp,
                            });
                          }}
                          className="inline-flex items-center justify-center rounded border px-2 py-1 text-xs font-semibold cursor-pointer disabled:opacity-50"
                          style={{
                            backgroundColor:
                              openMenu?.student.id === student.id
                                ? "var(--farabi-primary-soft)"
                                : "var(--farabi-surface)",
                            borderColor:
                              openMenu?.student.id === student.id
                                ? "var(--farabi-primary)"
                                : "var(--farabi-border)",
                            color: "var(--farabi-text)",
                          }}
                        >
                          <MoreHorizontalIcon width={16} height={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {openMenu && (
        <div
          ref={menuPopoverRef}
          role="menu"
          aria-label={`${openMenu.student.fullName} işlemleri`}
          data-testid="student-row-actions-menu"
          className="fixed z-50 w-48 rounded border py-1 shadow-md"
          style={{
            top: openMenu.openUp ? undefined : `${openMenu.top}px`,
            bottom: openMenu.openUp
              ? `${window.innerHeight - openMenu.top}px`
              : undefined,
            right: `${openMenu.right}px`,
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border-strong)",
            color: "var(--farabi-text)",
          }}
        >
          {openMenu.student.activeCard !== null && (
            <button
              type="button"
              role="menuitem"
              data-testid="revoke-card-btn"
              onClick={() => {
                const target = openMenu.student;
                setOpenMenu(null);
                void handleRevokeCard(target);
              }}
              className="w-full text-left px-3 py-2 text-xs font-semibold cursor-pointer"
              style={{
                color: "var(--farabi-danger-text)",
                backgroundColor: "transparent",
              }}
            >
              Kartı İptal Et
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            data-testid="edit-student-btn"
            onClick={() => {
              const target = openMenu.student;
              setOpenMenu(null);
              openEditPanel(target);
            }}
            className="w-full text-left px-3 py-2 text-xs font-semibold cursor-pointer"
            style={{
              color: "var(--farabi-text)",
              backgroundColor: "transparent",
            }}
          >
            Düzenle / Pasife Al
          </button>
          {openMenu.student.isActive && (
            <button
              type="button"
              role="menuitem"
              data-testid="reset-password-btn"
              onClick={() => {
                const target = openMenu.student;
                setOpenMenu(null);
                openResetModal(target);
              }}
              className="w-full text-left px-3 py-2 text-xs font-semibold cursor-pointer"
              style={{
                color: "var(--farabi-text)",
                backgroundColor: "transparent",
              }}
            >
              Parola Sıfırla
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span style={{ color: "var(--text-secondary)" }}>
          Toplam {total} öğrenci • Sayfa {page} / {Math.max(1, totalPages)}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1 || loading}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded border px-3 py-1 font-semibold cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: "var(--surface-page)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            Önceki
          </button>
          <button
            type="button"
            disabled={page >= totalPages || loading}
            onClick={() => setPage((p) => p + 1)}
            className="rounded border px-3 py-1 font-semibold cursor-pointer disabled:opacity-50"
            style={{
              backgroundColor: "var(--surface-page)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            Sonraki
          </button>
        </div>
      </div>

      {resetTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(0, 0, 0, 0.6)" }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="reset-password-modal-title"
            data-testid="reset-password-modal"
            className="w-full max-w-md rounded border p-5 space-y-4"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <h2
                id="reset-password-modal-title"
                className="text-base font-bold"
              >
                {resetResult
                  ? "Geçici Öğrenci Giriş Bilgileri"
                  : "Öğrenci Parolasını Sıfırla"}
              </h2>
              <button
                type="button"
                onClick={closeResetModal}
                disabled={resetSubmitting}
                data-testid="reset-password-modal-close"
                className="rounded border px-2 py-0.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: "var(--surface-page)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                Kapat
              </button>
            </div>

            {resetError && (
              <div
                role="alert"
                className="rounded border p-2.5 text-sm"
                style={{
                  backgroundColor: "var(--alert-bg, #fef2f2)",
                  borderColor: "var(--alert-border, #dc2626)",
                  color: "var(--alert-fg, #991b1b)",
                }}
              >
                {resetError}
              </div>
            )}

            {!resetResult ? (
              <div className="space-y-4">
                <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
                  <strong style={{ color: "var(--text-primary)" }}>
                    {resetTarget.fullName} ({resetTarget.schoolNumber})
                  </strong>{" "}
                  adlı öğrencinin önceki parolası ve açık oturumları iptal
                  edilecektir. Öğrencinin henüz giriş hesabı yoksa yeni bir
                  öğrenci hesabı otomatik olarak oluşturulacaktır.
                </p>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={closeResetModal}
                    disabled={resetSubmitting}
                    className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: "var(--surface-page)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  >
                    Vazgeç
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleConfirmResetPassword()}
                    disabled={resetSubmitting}
                    data-testid="confirm-reset-password-btn"
                    className="rounded px-3.5 py-1.5 text-sm font-bold cursor-pointer disabled:opacity-60"
                    style={{
                      backgroundColor: "var(--brand-bg)",
                      color: "var(--brand-fg)",
                    }}
                  >
                    {resetSubmitting ? "Sıfırlanıyor..." : "Onayla ve Sıfırla"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div
                  className="rounded border p-2.5 text-xs font-medium"
                  style={{
                    backgroundColor: "var(--warning-bg, #fef9c3)",
                    borderColor: "var(--warning-border, #ca8a04)",
                    color: "var(--warning-fg, #854d0e)",
                  }}
                >
                  Bu geçici parola yalnızca bir kez gösterilir. Pencere
                  kapatıldığında tekrar görüntülenemez.
                </div>

                {resetResult.createdAccount && (
                  <p
                    className="text-xs font-semibold"
                    style={{ color: "var(--success-fg, #166534)" }}
                  >
                    Yeni öğrenci giriş hesabı oluşturuldu ve etkinleştirildi.
                  </p>
                )}

                <dl
                  className="rounded border p-3 space-y-2 text-sm"
                  style={{
                    backgroundColor: "var(--surface-page)",
                    borderColor: "var(--border-default)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <dt style={{ color: "var(--text-secondary)" }}>
                      Okul Kodu
                    </dt>
                    <dd
                      className="font-mono font-bold"
                      data-testid="reset-school-code"
                    >
                      {resetResult.schoolCode}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt style={{ color: "var(--text-secondary)" }}>
                      Kullanıcı Adı
                    </dt>
                    <dd
                      className="font-mono font-bold break-all"
                      data-testid="reset-username"
                    >
                      {resetResult.username}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt style={{ color: "var(--text-secondary)" }}>
                      Geçici Parola
                    </dt>
                    <dd
                      className="font-mono font-bold select-all"
                      data-testid="reset-temp-password"
                    >
                      {resetResult.temporaryPassword}
                    </dd>
                  </div>
                </dl>

                {copyFeedback && (
                  <p
                    role="status"
                    data-testid="reset-copy-feedback"
                    className="text-xs font-medium"
                    style={{ color: "var(--text-secondary)" }}
                  >
                    {copyFeedback}
                  </p>
                )}

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyCredentials()}
                    data-testid="copy-reset-credentials-btn"
                    className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer"
                    style={{
                      backgroundColor: "var(--surface-page)",
                      borderColor: "var(--border-default)",
                      color: "var(--text-primary)",
                    }}
                  >
                    Kopyala
                  </button>
                  <button
                    type="button"
                    onClick={closeResetModal}
                    className="rounded px-3.5 py-1.5 text-sm font-bold cursor-pointer"
                    style={{
                      backgroundColor: "var(--brand-bg)",
                      color: "var(--brand-fg)",
                    }}
                  >
                    Tamam, Kapat
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

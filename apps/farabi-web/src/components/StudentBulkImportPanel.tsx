import { useRef, useState } from "react";
import type {
  StudentImportPreviewResponse,
  StudentImportPreviewRow,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import {
  commitStudentImportExcel,
  downloadStudentImportTemplate,
  previewStudentImportExcel,
} from "../lib/students-client";
import { triggerBrowserDownload } from "../lib/transfer-client";

interface StudentBulkImportPanelProps {
  onImported: (message: string) => Promise<void> | void;
  onClose?: () => void;
}

const STATUS_META: Record<
  StudentImportPreviewRow["status"],
  { label: string; bg: string; fg: string; border: string }
> = {
  create: {
    label: "Yeni",
    bg: "var(--farabi-teal-soft)",
    fg: "var(--farabi-teal-text)",
    border: "var(--farabi-teal)",
  },
  update: {
    label: "Güncellenecek",
    bg: "var(--farabi-primary-soft)",
    fg: "var(--farabi-primary-text)",
    border: "var(--farabi-primary)",
  },
  unchanged: {
    label: "Değişmeyen",
    bg: "var(--farabi-surface-subtle)",
    fg: "var(--farabi-text-muted)",
    border: "var(--farabi-border)",
  },
  invalid: {
    label: "Hatalı",
    bg: "var(--farabi-danger-soft)",
    fg: "var(--farabi-danger-text)",
    border: "var(--farabi-danger)",
  },
};

export default function StudentBulkImportPanel({
  onImported,
  onClose,
}: StudentBulkImportPanelProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<StudentImportPreviewResponse | null>(
    null,
  );
  const [issueCardsForNew, setIssueCardsForNew] = useState(true);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const actionLockRef = useRef(false);

  const handleDownloadTemplate = async () => {
    if (actionLockRef.current) {
      return;
    }
    actionLockRef.current = true;
    setDownloadingTemplate(true);
    setErrorMessage(null);
    try {
      const file = await downloadStudentImportTemplate();
      triggerBrowserDownload(file);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Örnek Excel şablonu indirilemedi."));
    } finally {
      actionLockRef.current = false;
      setDownloadingTemplate(false);
    }
  };

  const handlePreview = async () => {
    if (!selectedFile || actionLockRef.current) {
      return;
    }
    actionLockRef.current = true;
    setPreviewing(true);
    setErrorMessage(null);
    setPreview(null);
    try {
      const result = await previewStudentImportExcel(selectedFile);
      setPreview(result);
    } catch (err) {
      setErrorMessage(formatApiError(err, "Excel dosyası önizlenemedi."));
    } finally {
      actionLockRef.current = false;
      setPreviewing(false);
    }
  };

  const handleCommit = async () => {
    if (!preview || actionLockRef.current) {
      return;
    }
    const actionableRows = preview.rows
      .filter((r) => r.status === "create" || r.status === "update")
      .map((r) => ({
        schoolNumber: r.schoolNumber,
        firstName: r.firstName,
        lastName: r.lastName,
        gradeSection: r.gradeSection,
      }));

    if (actionableRows.length === 0) {
      return;
    }

    actionLockRef.current = true;
    setCommitting(true);
    setErrorMessage(null);
    try {
      const result = await commitStudentImportExcel({
        rows: actionableRows,
        issueCardsForNew,
      });
      const summary = `Toplu öğrenci aktarımı tamamlandı: ${result.createdCount} yeni eklendi, ${result.updatedCount} güncellendi, ${result.unchangedCount} değişmedi, ${result.cardsIssuedCount} yeni kart oluşturuldu.`;
      setPreview(null);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      await onImported(summary);
    } catch (err) {
      setErrorMessage(
        formatApiError(err, "Öğrenci Excel aktarımı tamamlanamadı."),
      );
    } finally {
      actionLockRef.current = false;
      setCommitting(false);
    }
  };

  const actionableCount = preview
    ? preview.createCount + preview.updateCount
    : 0;

  return (
    <div
      data-testid="student-import-panel"
      className="farabi-sheet p-4 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold">Toplu Öğrenci Excel Aktarımı</h2>
          <p
            className="text-xs mt-0.5"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            Mevcut öğrenciler okul numarasına göre güncellenir; aktif ödünçler
            ve mevcut kart kodları korunur.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={downloadingTemplate}
            onClick={() => void handleDownloadTemplate()}
            data-testid="student-import-template-btn"
            className="farabi-btn-secondary px-3 py-1.5 text-xs"
          >
            {downloadingTemplate
              ? "Şablon İndiriliyor..."
              : "Örnek Excel Şablonu İndir"}
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="farabi-btn-secondary px-2.5 py-1.5 text-xs"
            >
              Kapat
            </button>
          )}
        </div>
      </div>

      <div
        className="rounded border px-3 py-2 text-xs"
        style={{
          backgroundColor: "var(--farabi-surface-subtle)",
          borderColor: "var(--farabi-border)",
          color: "var(--farabi-text-muted)",
        }}
      >
        <strong style={{ color: "var(--farabi-text)" }}>
          KVKK Veri Minimizasyonu:
        </strong>{" "}
        Yalnızca <strong>Okul No</strong>, <strong>Ad</strong>,{" "}
        <strong>Soyad</strong> ve <strong>Sınıf / Şube</strong> sütunları
        kabul edilir. Fazladan sütun içeren dosyalar işlenmeden reddedilir.
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          data-testid="student-import-file-input"
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            setSelectedFile(file);
            setPreview(null);
            setErrorMessage(null);
          }}
          className="farabi-input text-xs px-2 py-1.5 max-w-full"
        />

        <button
          type="button"
          disabled={!selectedFile || previewing}
          onClick={() => void handlePreview()}
          data-testid="student-import-preview-btn"
          className="farabi-btn-primary px-3.5 py-1.5 text-xs"
        >
          {previewing ? "Önizleniyor..." : "Önizle"}
        </button>
      </div>

      {errorMessage && (
        <div
          role="alert"
          data-testid="student-import-error"
          className="rounded border p-2.5 text-xs"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            borderColor: "var(--farabi-danger)",
            color: "var(--farabi-danger-text)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {preview && (
        <div className="space-y-3 pt-1" data-testid="student-import-preview">
          <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
            <span
              className="rounded border px-2.5 py-1 font-semibold"
              data-testid="student-import-count-create"
              style={{
                backgroundColor: STATUS_META.create.bg,
                color: STATUS_META.create.fg,
                borderColor: STATUS_META.create.border,
              }}
            >
              Yeni: {preview.createCount}
            </span>
            <span
              className="rounded border px-2.5 py-1 font-semibold"
              data-testid="student-import-count-update"
              style={{
                backgroundColor: STATUS_META.update.bg,
                color: STATUS_META.update.fg,
                borderColor: STATUS_META.update.border,
              }}
            >
              Güncellenecek: {preview.updateCount}
            </span>
            <span
              className="rounded border px-2.5 py-1 font-semibold"
              data-testid="student-import-count-unchanged"
              style={{
                backgroundColor: STATUS_META.unchanged.bg,
                color: STATUS_META.unchanged.fg,
                borderColor: STATUS_META.unchanged.border,
              }}
            >
              Değişmeyen: {preview.unchangedCount}
            </span>
            <span
              className="rounded border px-2.5 py-1 font-semibold"
              data-testid="student-import-count-invalid"
              style={{
                backgroundColor: STATUS_META.invalid.bg,
                color: STATUS_META.invalid.fg,
                borderColor: STATUS_META.invalid.border,
              }}
            >
              Hatalı: {preview.invalidCount}
            </span>
          </div>

          <div
            className="overflow-x-auto rounded border max-h-72 overflow-y-auto"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
            }}
          >
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr
                  className="uppercase tracking-wider"
                  style={{
                    backgroundColor: "var(--farabi-surface-subtle)",
                    borderBottom: "1px solid var(--farabi-border)",
                    color: "var(--farabi-text-muted)",
                  }}
                >
                  <th className="px-2.5 py-2 font-bold">Satır</th>
                  <th className="px-2.5 py-2 font-bold">Durum</th>
                  <th className="px-2.5 py-2 font-bold">Okul No</th>
                  <th className="px-2.5 py-2 font-bold">Ad Soyad</th>
                  <th className="px-2.5 py-2 font-bold">Sınıf / Şube</th>
                  <th className="px-2.5 py-2 font-bold">Açıklama</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => {
                  const meta = STATUS_META[row.status];
                  const classDisplay =
                    row.status === "update" &&
                    row.previousGradeSection &&
                    row.previousGradeSection !== row.gradeSection
                      ? `${row.previousGradeSection} → ${row.gradeSection}`
                      : row.gradeSection;

                  return (
                    <tr
                      key={`${row.rowNumber}-${row.schoolNumber}`}
                      style={{
                        borderBottom: "1px solid var(--farabi-border)",
                      }}
                    >
                      <td className="px-2.5 py-1.5 whitespace-nowrap font-mono tabular-nums">
                        {row.rowNumber}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        <span
                          className="inline-block rounded border px-1.5 py-0.5 font-semibold"
                          style={{
                            backgroundColor: meta.bg,
                            color: meta.fg,
                            borderColor: meta.border,
                          }}
                        >
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap font-mono tabular-nums">
                        {row.schoolNumber || "—"}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {`${row.firstName} ${row.lastName}`.trim() || "—"}
                      </td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap tabular-nums">
                        {classDisplay || "—"}
                      </td>
                      <td
                        className="px-2.5 py-1.5"
                        style={{ color: "var(--farabi-text-muted)" }}
                      >
                        {row.messages.join(" ")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={issueCardsForNew}
                onChange={(e) => setIssueCardsForNew(e.target.checked)}
                data-testid="student-import-issue-cards-checkbox"
              />
              <span>Yeni öğrenciler için kart kodu otomatik oluştur</span>
            </label>

            <button
              type="button"
              disabled={actionableCount === 0 || committing}
              onClick={() => void handleCommit()}
              data-testid="student-import-commit-btn"
              className="farabi-btn-primary px-4 py-1.5 text-xs"
            >
              {committing ? "İçe Aktarılıyor..." : "Onayla ve İçe Aktar"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

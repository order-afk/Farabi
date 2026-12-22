import { useState } from "react";
import type { TeacherAccountDto, TeacherCredentialsResponse } from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { resetTeacherPassword } from "../lib/teachers-client";
import { ModalDialog } from "./ModalDialog";
import { TeacherCredentials } from "./TeacherCredentials";

interface ResetTeacherPasswordDialogProps {
  teacher: TeacherAccountDto;
  onClose: () => void;
}

export function ResetTeacherPasswordDialog({
  teacher,
  onClose,
}: ResetTeacherPasswordDialogProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issued, setIssued] = useState<TeacherCredentialsResponse | null>(null);

  const handleConfirm = async () => {
    setSaving(true);
    setError(null);
    try {
      setIssued(await resetTeacherPassword(teacher.userId));
    } catch (err) {
      setError(formatApiError(err, "Öğretmen parolası sıfırlanamadı."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalDialog
      labelledBy="reset-teacher-password-title"
      onClose={onClose}
      // The password is shown only once: Escape must not throw it away.
      busy={saving || issued !== null}
      testId="reset-teacher-password-dialog"
    >
      <h2 id="reset-teacher-password-title" className="text-base font-bold">
        {issued ? "Öğretmen Giriş Bilgileri" : "Öğretmen Parolasını Sıfırla"}
      </h2>

      {issued ? (
        <TeacherCredentials issued={issued} onClose={onClose} />
      ) : (
        <>
          <p className="text-sm">
            <strong>{teacher.fullName}</strong>{" "}
            <span className="font-mono">({teacher.username})</span> için önceki
            parola ve açık oturumlar geçersiz olur, yeni bir geçici parola
            oluşturulur.
          </p>

          {error && (
            <div
              role="alert"
              className="rounded border p-2.5 text-sm"
              style={{
                backgroundColor: "var(--alert-bg)",
                borderColor: "var(--alert-border)",
                color: "var(--alert-fg)",
              }}
            >
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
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
              onClick={() => void handleConfirm()}
              disabled={saving}
              className="rounded px-3.5 py-1.5 text-sm font-bold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: "var(--brand-bg)",
                color: "var(--brand-fg)",
              }}
            >
              {saving ? "Sıfırlanıyor..." : "Onayla ve Sıfırla"}
            </button>
          </div>
        </>
      )}
    </ModalDialog>
  );
}

import { useState, type RefObject } from "react";
import type { TeacherAccountDto } from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { setTeacherActive } from "../lib/teachers-client";
import { ModalDialog } from "./ModalDialog";

interface DeactivateTeacherDialogProps {
  teacher: TeacherAccountDto;
  /** Gets the focus back when the row with the opening button has left the list. */
  returnFocusRef: RefObject<HTMLElement | null>;
  onCancel: () => void;
  onDeactivated: () => void;
}

export function DeactivateTeacherDialog({
  teacher,
  returnFocusRef,
  onCancel,
  onDeactivated,
}: DeactivateTeacherDialogProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setSaving(true);
    setError(null);
    try {
      await setTeacherActive(teacher.userId, false);
      onDeactivated();
    } catch (err) {
      setError(formatApiError(err, "Öğretmen hesabı pasife alınamadı."));
      setSaving(false);
    }
  };

  return (
    <ModalDialog
      labelledBy="deactivate-teacher-title"
      onClose={onCancel}
      busy={saving}
      returnFocusRef={returnFocusRef}
      testId="deactivate-teacher-dialog"
    >
      <h2 id="deactivate-teacher-title" className="text-base font-bold">
        Öğretmen Hesabını Pasife Al
      </h2>

      <p className="text-sm">
        <strong>{teacher.fullName}</strong>{" "}
        <span className="font-mono">({teacher.username})</span> için açık
        oturumlar sonlandırılır, yeni giriş yapılamaz ve ödünç verilemez. Hesap
        daha sonra yeniden etkinleştirilebilir.
      </p>

      {error && (
        <div
          role="alert"
          className="rounded border p-2.5 text-sm"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            borderColor: "var(--farabi-danger)",
            color: "var(--farabi-danger-text)",
          }}
        >
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="farabi-btn-secondary px-3 py-1.5 text-sm"
        >
          Vazgeç
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={saving}
          className="farabi-btn-danger px-3.5 py-1.5 text-sm font-bold"
        >
          {saving ? "Pasife alınıyor..." : "Pasife Al"}
        </button>
      </div>
    </ModalDialog>
  );
}

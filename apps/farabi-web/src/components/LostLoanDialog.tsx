import { useState, type RefObject } from "react";
import { LOAN_NOTE_MAX_LENGTH, type LoanDetailDto } from "@farabi/shared";
import { ApiClientError, formatApiError } from "../lib/api-client";
import { closeLoanAsLost } from "../lib/circulation-client";
import { describeBorrower } from "../lib/loan-borrower";
import { ModalDialog } from "./ModalDialog";

interface LostLoanDialogProps {
  loan: LoanDetailDto;
  /** Gets the focus back when the row with the opening button has left the list. */
  returnFocusRef: RefObject<HTMLElement | null>;
  onCancel: () => void;
  /** Somebody else closed the loan first, so the list behind the dialog is out of date. */
  onAlreadyClosed: () => void;
  onClosed: () => void;
}

export function LostLoanDialog({
  loan,
  returnFocusRef,
  onCancel,
  onAlreadyClosed,
  onClosed,
}: LostLoanDialogProps) {
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const borrower = describeBorrower(loan);

  const handleConfirm = async () => {
    setSaving(true);
    setError(null);
    try {
      await closeLoanAsLost(loan.id, { notes: note });
      onClosed();
    } catch (err) {
      setError(formatApiError(err, "Ödünç kaydı kapatılamadı."));
      setSaving(false);
      if (err instanceof ApiClientError && err.status === 409) {
        onAlreadyClosed();
      }
    }
  };

  return (
    <ModalDialog
      labelledBy="lost-loan-title"
      onClose={onCancel}
      busy={saving}
      returnFocusRef={returnFocusRef}
      testId="lost-loan-dialog"
    >
      <h2 id="lost-loan-title" className="text-base font-bold font-editorial">
        Ödüncü Kayıp Olarak Kapat
      </h2>

      <div className="text-sm space-y-1">
        <p className="font-semibold">
          {loan.materialTitle}{" "}
          <span className="font-mono tabular-nums">({loan.assetNumber})</span>
        </p>
        <p style={{ color: "var(--farabi-text-muted)" }}>
          {borrower.name} • {borrower.detail}
        </p>
      </div>

      <p className="text-sm">
        Kitap ödünç alanın üzerinden düşülür, nüsha “Kayıp” olarak işaretlenir.
        Kapatılan ödünç kaydı yeniden açılamaz; kitap bulunursa eser
        sayfasındaki “Bulundu” düğmesiyle yeniden kullanıma alınır.
      </p>

      <div className="space-y-1">
        <label htmlFor="lost-loan-note" className="block text-sm font-semibold">
          Not (isteğe bağlı)
        </label>
        <textarea
          id="lost-loan-note"
          data-testid="lost-loan-note"
          aria-describedby="lost-loan-note-hint"
          rows={3}
          maxLength={LOAN_NOTE_MAX_LENGTH}
          value={note}
          disabled={saving}
          onChange={(event) => setNote(event.target.value)}
          className="farabi-input w-full rounded px-3 py-1.5 text-sm"
        />
        <p
          id="lost-loan-note-hint"
          className="text-xs"
          style={{ color: "var(--farabi-text-muted)" }}
        >
          İşlem geçmişine kaydedilir. Kişisel bilgi (ad, telefon, T.C. kimlik no)
          yazmayınız.
        </p>
      </div>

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
          className="farabi-btn-secondary rounded px-3 py-1.5 text-sm font-semibold cursor-pointer"
        >
          Vazgeç
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={saving}
          data-testid="lost-loan-confirm"
          className="farabi-btn-danger rounded px-3.5 py-1.5 text-sm font-bold cursor-pointer"
        >
          {saving ? "Kapatılıyor..." : "Kayıp Olarak Kapat"}
        </button>
      </div>
    </ModalDialog>
  );
}

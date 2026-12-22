import { useState, type FormEvent } from "react";
import { changePasswordRequestSchema, type AuthUser } from "@farabi/shared";
import { changePassword } from "../lib/auth-client";

interface PasswordChangeFormProps {
  currentLabel?: string;
  onChanged?: (user: AuthUser) => void;
  onBusyChange?: (busy: boolean) => void;
  onCancel?: () => void;
}

/** The one form for changing a password: the user's own choice and the forced change share it. */
export function PasswordChangeForm({
  currentLabel = "Mevcut Parola",
  onChanged,
  onBusyChange,
  onCancel,
}: PasswordChangeFormProps) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    if (newPassword !== confirmNewPassword) {
      setError("Yeni parola ve tekrarı eşleşmiyor.");
      return;
    }

    const parsed = changePasswordRequestSchema.safeParse({
      currentPassword,
      newPassword,
    });
    if (!parsed.success) {
      setError(
        parsed.error.issues[0]?.message ??
          "Lütfen parola alanlarını kontrol edin.",
      );
      return;
    }

    setSubmitting(true);
    onBusyChange?.(true);
    try {
      const user = await changePassword(parsed.data);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setSuccess("Parolanız başarıyla güncellendi.");
      onChanged?.(user);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Parola değiştirme işlemi başarısız oldu.",
      );
    } finally {
      setSubmitting(false);
      onBusyChange?.(false);
    }
  };

  return (
    <>
      {error && (
        <div
          role="alert"
          data-testid="change-password-error"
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

      {success && (
        <div
          role="status"
          data-testid="change-password-success"
          className="rounded border p-2.5 text-sm font-medium"
          style={{
            backgroundColor: "var(--farabi-teal-soft)",
            borderColor: "var(--farabi-teal)",
            color: "var(--farabi-teal-text)",
          }}
        >
          {success}
        </div>
      )}

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-3"
      >
        <div>
          <label
            htmlFor="cp-current-password"
            className="block text-xs font-semibold mb-1"
          >
            {currentLabel}
          </label>
          <input
            id="cp-current-password"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            data-testid="change-password-current"
            className="w-full rounded border px-3 py-1.5 text-sm"
            style={{
              backgroundColor: "var(--farabi-bg)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text)",
            }}
          />
        </div>

        <div>
          <label
            htmlFor="cp-new-password"
            className="block text-xs font-semibold mb-1"
          >
            Yeni Parola
          </label>
          <input
            id="cp-new-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={128}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            data-testid="change-password-new"
            className="w-full rounded border px-3 py-1.5 text-sm"
            style={{
              backgroundColor: "var(--farabi-bg)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text)",
            }}
          />
          <p
            className="text-xs mt-1"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            En az 8 karakter; büyük harf, küçük harf, rakam ve sembol
            içermelidir.
          </p>
        </div>

        <div>
          <label
            htmlFor="cp-confirm-password"
            className="block text-xs font-semibold mb-1"
          >
            Yeni Parola (Tekrar)
          </label>
          <input
            id="cp-confirm-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={128}
            value={confirmNewPassword}
            onChange={(e) => setConfirmNewPassword(e.target.value)}
            data-testid="change-password-confirm"
            className="w-full rounded border px-3 py-1.5 text-sm"
            style={{
              backgroundColor: "var(--farabi-bg)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-text)",
            }}
          />
        </div>

        <div className="flex justify-end gap-2 pt-1">
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              disabled={submitting}
              className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-50"
              style={{
                backgroundColor: "var(--farabi-surface)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text)",
              }}
            >
              Vazgeç
            </button>
          )}
          <button
            type="submit"
            disabled={submitting}
            data-testid="change-password-submit"
            className="rounded px-3.5 py-1.5 text-sm font-bold cursor-pointer disabled:opacity-60"
            style={{
              backgroundColor: "var(--farabi-primary)",
              color: "var(--farabi-on-primary)",
            }}
          >
            {submitting ? "Kaydediliyor..." : "Parolayı Güncelle"}
          </button>
        </div>
      </form>
    </>
  );
}

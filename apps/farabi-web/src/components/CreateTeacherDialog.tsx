import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CreateTeacherResponse } from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { createTeacher } from "../lib/teachers-client";
import { ModalDialog } from "./ModalDialog";
import { OneTimeCredentials } from "./OneTimeCredentials";

interface CreateTeacherDialogProps {
  onCancel: () => void;
  /** The account exists; the dialog stays open to show its password. */
  onCreated: (fullName: string) => void;
  onClose: () => void;
}

const inputStyle = {
  backgroundColor: "var(--surface-page)",
  borderColor: "var(--border-default)",
  color: "var(--text-primary)",
};

export function CreateTeacherDialog({
  onCancel,
  onCreated,
  onClose,
}: CreateTeacherDialogProps) {
  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreateTeacherResponse | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const response = await createTeacher({ fullName, username });
      setCreated(response);
      onCreated(response.teacher.fullName);
    } catch (err) {
      setError(formatApiError(err, "Öğretmen hesabı oluşturulamadı."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalDialog
      labelledBy="create-teacher-title"
      onClose={onCancel}
      // The password is shown only once: Escape must not throw it away.
      busy={saving || created !== null}
      testId="create-teacher-dialog"
    >
      <h2 id="create-teacher-title" className="text-base font-bold">
        {created ? "Öğretmen Giriş Bilgileri" : "Yeni Öğretmen Hesabı"}
      </h2>

      {created ? (
        <>
          <p
            className="rounded border p-2.5 text-xs font-medium"
            style={{
              backgroundColor: "var(--warning-bg, #fef9c3)",
              borderColor: "var(--warning-border, #ca8a04)",
              color: "var(--warning-fg, #854d0e)",
            }}
          >
            Bu geçici parola yalnızca bir kez gösterilir. Bilgileri öğretmene
            iletmeden pencereyi kapatmayın. Öğretmen ilk girişte kendi parolasını
            belirler.
          </p>
          <OneTimeCredentials
            schoolCode={created.schoolCode}
            username={created.teacher.username}
            temporaryPassword={created.temporaryPassword}
            onClose={onClose}
          />
        </>
      ) : (
        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-3">
          <div className="space-y-1">
            <label
              htmlFor="new-teacher-name"
              className="block text-sm font-semibold"
            >
              Ad Soyad
            </label>
            <input
              ref={nameRef}
              id="new-teacher-name"
              type="text"
              required
              minLength={2}
              maxLength={120}
              autoComplete="off"
              value={fullName}
              readOnly={saving}
              onChange={(event) => setFullName(event.target.value)}
              className="w-full rounded border px-3 py-1.5 text-sm"
              style={inputStyle}
            />
          </div>
          <div className="space-y-1">
            <label
              htmlFor="new-teacher-username"
              className="block text-sm font-semibold"
            >
              Kullanıcı Adı
            </label>
            <input
              id="new-teacher-username"
              type="text"
              required
              minLength={3}
              maxLength={64}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-describedby="new-teacher-username-hint"
              value={username}
              readOnly={saving}
              onChange={(event) => setUsername(event.target.value)}
              className="w-full rounded border px-3 py-1.5 text-sm"
              style={inputStyle}
            />
            <p
              id="new-teacher-username-hint"
              className="text-xs"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Girişte kullanılır, sonradan değiştirilemez. Örneğin ad.soyad;
              Türkçe harf, boşluk ve T.C. kimlik numarası kullanmayın.
            </p>
          </div>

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
              onClick={onCancel}
              disabled={saving}
              className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-50"
              style={inputStyle}
            >
              Vazgeç
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded px-3.5 py-1.5 text-sm font-bold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: "var(--brand-bg)",
                color: "var(--brand-fg)",
              }}
            >
              {saving ? "Oluşturuluyor..." : "Hesap Oluştur"}
            </button>
          </div>
        </form>
      )}
    </ModalDialog>
  );
}

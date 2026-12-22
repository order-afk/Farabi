import { useState } from "react";

interface OneTimeCredentialsProps {
  schoolCode: string;
  username: string;
  temporaryPassword: string;
  onClose: () => void;
}

/** Login details that the server hands out only once, for a dialog that shows nothing else. */
export function OneTimeCredentials({
  schoolCode,
  username,
  temporaryPassword,
  onClose,
}: OneTimeCredentialsProps) {
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const handleCopy = async () => {
    const text = `Okul Kodu: ${schoolCode}\nKullanıcı Adı: ${username}\nGeçici Parola: ${temporaryPassword}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopyFeedback("Bilgiler panoya kopyalandı.");
      } else {
        setCopyFeedback(
          "Otomatik kopyalama desteklenmiyor; lütfen manuel seçip kopyalayın.",
        );
      }
    } catch {
      setCopyFeedback("Panoya kopyalanamadı; lütfen manuel seçip kopyalayın.");
    }
  };

  return (
    <>
      <dl
        className="rounded border p-3 space-y-2 text-sm"
        style={{
          backgroundColor: "var(--surface-page)",
          borderColor: "var(--border-default)",
        }}
      >
        <div className="flex items-center justify-between gap-2">
          <dt style={{ color: "var(--text-secondary)" }}>Okul Kodu</dt>
          <dd className="font-mono font-bold" data-testid="reset-school-code">
            {schoolCode}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt style={{ color: "var(--text-secondary)" }}>Kullanıcı Adı</dt>
          <dd
            className="font-mono font-bold break-all"
            data-testid="reset-username"
          >
            {username}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt style={{ color: "var(--text-secondary)" }}>Geçici Parola</dt>
          <dd
            className="font-mono font-bold select-all"
            data-testid="reset-temp-password"
          >
            {temporaryPassword}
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
          onClick={() => void handleCopy()}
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
          onClick={onClose}
          className="rounded px-3.5 py-1.5 text-sm font-bold cursor-pointer"
          style={{
            backgroundColor: "var(--brand-bg)",
            color: "var(--brand-fg)",
          }}
        >
          Tamam, Kapat
        </button>
      </div>
    </>
  );
}

import { useState } from "react";
import type { AuthUser } from "@farabi/shared";
import { FarabiMarkIcon } from "./Icons";
import { PasswordChangeForm } from "./PasswordChangeForm";
import { ThemeToggle } from "./ThemeToggle";

interface TemporaryPasswordPageProps {
  user: AuthUser;
  onChanged: (user: AuthUser) => void;
  onLogout: () => Promise<void>;
}

/** All that a user with a temporary password sees; the API refuses everything else as well. */
export function TemporaryPasswordPage({
  user,
  onChanged,
  onLogout,
}: TemporaryPasswordPageProps) {
  const [busy, setBusy] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div
      className="min-h-screen flex flex-col"
      style={{
        backgroundColor: "var(--farabi-bg)",
        color: "var(--farabi-text)",
      }}
    >
      <header
        className="h-14 border-b px-4 sm:px-6 flex items-center justify-between gap-3"
        style={{
          backgroundColor: "var(--farabi-surface)",
          borderColor: "var(--farabi-border)",
        }}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="shrink-0"
            style={{ color: "var(--farabi-primary)" }}
          >
            <FarabiMarkIcon width={22} height={22} />
          </span>
          <span className="text-sm font-bold tracking-tight truncate">
            FARABİ
          </span>
        </div>
        <ThemeToggle compact />
      </header>

      <main className="flex-1 flex items-start justify-center px-4 py-6 sm:py-10">
        <section
          aria-labelledby="temporary-password-heading"
          data-testid="temporary-password-page"
          className="w-full max-w-md rounded-lg border p-5 sm:p-6 space-y-4"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
          }}
        >
          <div className="space-y-1">
            <h1 id="temporary-password-heading" className="text-lg font-bold">
              Yeni parolanızı belirleyin
            </h1>
            <p
              className="text-sm"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Merhaba {user.fullName}. Parolanız geçici olduğu için devam
              etmeden önce yalnızca sizin bileceğiniz bir parola seçin.
            </p>
          </div>

          <PasswordChangeForm
            currentLabel="Geçici Parola"
            onChanged={onChanged}
            onBusyChange={setBusy}
          />

          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={busy || loggingOut}
            data-testid="logout-button"
            className="text-sm font-medium underline cursor-pointer disabled:opacity-60"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            {loggingOut ? "Çıkış yapılıyor..." : "Çıkış Yap"}
          </button>
        </section>
      </main>
    </div>
  );
}

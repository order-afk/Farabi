import { type FormEvent, useState } from "react";
import { loginRequestSchema, type AuthUser } from "@farabi/shared";
import { loginWithPassword, type SessionEndReason } from "../lib/auth-client";
import { FarabiMarkIcon } from "./Icons";
import { FarabiWelcomeBook } from "./FarabiWelcomeBook";
import { ThemeToggle } from "./ThemeToggle";

interface LoginPageProps {
  onLoginSuccess: (user: AuthUser) => void;
  onOpenKiosk?: (schoolCode: string) => Promise<void>;
  /** Why the user was signed out without asking for it. */
  sessionEndReason?: SessionEndReason | null;
  /** The previous session could not be closed on the server. */
  logoutFailure?: {
    readonly blockedKiosk: boolean;
    readonly onRetry: () => Promise<void>;
  } | null;
}

export function LoginPage({
  onLoginSuccess,
  onOpenKiosk,
  sessionEndReason = null,
  logoutFailure,
}: LoginPageProps) {
  const [retryingLogout, setRetryingLogout] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [kioskSchoolCode, setKioskSchoolCode] = useState(() => {
    try {
      return (
        window.localStorage.getItem("farabi_last_kiosk_school") ||
        "DZC-FARABI-AL"
      );
    } catch {
      return "DZC-FARABI-AL";
    }
  });

  const handleRetryLogout = async () => {
    setRetryingLogout(true);
    try {
      await logoutFailure?.onRetry();
    } finally {
      setRetryingLogout(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setErrorMessage(null);

    const parsed = loginRequestSchema.safeParse({
      username,
      password,
    });

    if (!parsed.success) {
      setErrorMessage(
        parsed.error.issues[0]?.message ??
          "Lütfen kullanıcı adı ve şifre alanlarını kontrol edin.",
      );
      return;
    }

    setSubmitting(true);
    try {
      const user = await loginWithPassword(parsed.data);
      onLoginSuccess(user);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "Kullanıcı adı veya şifre hatalı.",
      );
    } finally {
      setSubmitting(false);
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
          <span
            className="hidden sm:inline text-xs truncate"
            style={{ color: "var(--farabi-text-muted)" }}
          >
            • Kütüphane Platformu
          </span>
        </div>
        <ThemeToggle compact />
      </header>

      <main className="flex-1 flex items-start lg:items-center justify-center px-4 py-6 sm:px-6 sm:py-8 lg:px-10">
        <div className="w-full max-w-6xl xl:max-w-7xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 xl:gap-12 items-start lg:items-center min-w-0">
          <div className="order-2 lg:order-1 lg:col-span-7 min-w-0">
            <FarabiWelcomeBook />
          </div>

          <section
            aria-labelledby="login-heading"
            className="order-1 lg:order-2 lg:col-span-5 w-full max-w-md mx-auto lg:max-w-none rounded-lg border p-6 sm:p-8 lg:p-9 min-w-0"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
            }}
          >
            <div
              className="mb-6 pb-5 border-b"
              style={{ borderColor: "var(--farabi-border)" }}
            >
              <div className="flex items-center gap-3 mb-3">
                <span
                  className="inline-flex h-10 w-10 items-center justify-center rounded-md border shrink-0"
                  style={{
                    backgroundColor: "var(--farabi-surface-subtle)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-primary)",
                  }}
                >
                  <FarabiMarkIcon width={24} height={24} />
                </span>
                <span
                  className="rounded px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider"
                  style={{
                    backgroundColor: "var(--farabi-gold-soft)",
                    color: "var(--farabi-gold-text)",
                  }}
                >
                  Okul Kütüphanesi
                </span>
              </div>
              <h1
                id="login-heading"
                className="font-editorial text-xl sm:text-2xl font-bold tracking-tight"
                style={{ color: "var(--farabi-text)" }}
              >
                FARABİ — Bilgiyle Geleceğe
              </h1>
              <p
                className="mt-1 text-sm"
                style={{ color: "var(--farabi-text-muted)" }}
              >
                Okul Kütüphanesi Yönetim ve Öğrenci Platformu
              </p>
            </div>

            {sessionEndReason === "user_changed" && !logoutFailure && (
              <div
                role="alert"
                data-testid="user-changed-notice"
                className="mb-4 rounded border px-3 py-2.5 text-sm space-y-1"
                style={{
                  backgroundColor: "var(--warning-bg)",
                  borderColor: "var(--warning-border)",
                  color: "var(--warning-fg)",
                }}
              >
                <p className="font-bold">
                  Bu tarayıcıda başka bir kullanıcı giriş yaptı.
                </p>
                <p>
                  Önceki kullanıcının ekranı kapatıldı; son işlemi
                  kaydedilmemiş olabilir. Buradan giriş yaparsanız diğer
                  sekmedeki kullanıcının ekranı kapanır.
                </p>
              </div>
            )}

            {sessionEndReason === "expired" && !logoutFailure && (
              <div
                role="alert"
                data-testid="session-expired-notice"
                className="mb-4 rounded border px-3 py-2.5 text-sm space-y-1"
                style={{
                  backgroundColor: "var(--warning-bg)",
                  borderColor: "var(--warning-border)",
                  color: "var(--warning-fg)",
                }}
              >
                <p className="font-bold">Oturumunuzun süresi doldu.</p>
                <p>
                  Devam etmek için yeniden giriş yapın. Son işleminiz
                  kaydedilmemiş olabilir; girişten sonra kontrol edin.
                </p>
              </div>
            )}

            {logoutFailure && (
              <div
                role="alert"
                data-testid="logout-warning"
                className="mb-4 rounded border px-3 py-2.5 text-sm space-y-2"
                style={{
                  backgroundColor: "var(--warning-bg)",
                  borderColor: "var(--warning-border)",
                  color: "var(--warning-fg)",
                }}
              >
                <p className="font-bold">
                  {logoutFailure.blockedKiosk
                    ? "Önceki oturum kapatılamadığı için kiosk açılmadı."
                    : "Çıkış işlemi sunucuda tamamlanamadı."}
                </p>
                <p>
                  Önceki oturum sunucuda hâlâ açık olabilir. Bilgisayarın
                  başından ayrılmadan önce bağlantıyı kontrol edip tekrar
                  deneyin.
                </p>
                <button
                  type="button"
                  onClick={() => void handleRetryLogout()}
                  disabled={retryingLogout}
                  data-testid="logout-retry"
                  className="rounded border px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border-strong)",
                    color: "var(--farabi-text)",
                  }}
                >
                  {retryingLogout ? "Deneniyor..." : "Çıkışı Tekrar Dene"}
                </button>
              </div>
            )}

            {errorMessage !== null && (
              <div
                role="alert"
                aria-live="assertive"
                data-testid="login-error"
                className="mb-4 rounded border px-3 py-2.5 text-sm font-medium"
                style={{
                  backgroundColor: "var(--farabi-danger-soft)",
                  borderColor: "var(--farabi-danger)",
                  color: "var(--farabi-danger-text)",
                }}
              >
                {errorMessage}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label
                  htmlFor="username"
                  className="block text-sm font-semibold mb-1.5"
                >
                  Kullanıcı Adı
                </label>
                <input
                  id="username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  enterKeyHint="next"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={submitting}
                  data-testid="login-username"
                  className="w-full rounded border px-3 py-2 text-base"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="current-password"
                    className="block text-sm font-semibold"
                  >
                    Şifre
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={
                      showPassword ? "Şifreyi gizle" : "Şifreyi göster"
                    }
                    className="text-xs font-medium underline cursor-pointer"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {showPassword ? "Şifreyi Gizle" : "Şifreyi Göster"}
                  </button>
                </div>
                <input
                  id="current-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  enterKeyHint="done"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  disabled={submitting}
                  data-testid="login-password"
                  className="w-full rounded border px-3 py-2 text-base"
                  style={{
                    backgroundColor: "var(--farabi-bg)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                data-testid="login-submit"
                className="w-full rounded px-4 py-2.5 text-base font-semibold cursor-pointer disabled:opacity-60"
                style={{
                  backgroundColor: "var(--farabi-primary)",
                  color: "var(--farabi-on-primary)",
                }}
              >
                {submitting ? "Giriş Yapılıyor..." : "Giriş Yap"}
              </button>
            </form>

            {onOpenKiosk && (
              <div
                className="mt-4 pt-4 border-t space-y-2 text-center"
                style={{ borderColor: "var(--farabi-border)" }}
              >
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={kioskSchoolCode}
                    onChange={(e) =>
                      setKioskSchoolCode(e.target.value.toUpperCase())
                    }
                    aria-label="Kiosk okul kodu"
                    placeholder="DZC-FARABI-AL"
                    data-testid="kiosk-school-code-input"
                    className="w-36 rounded border px-2.5 py-2 text-xs font-mono uppercase shrink-0"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  />
                  <button
                    type="button"
                    data-testid="open-kiosk-btn"
                    onClick={() => {
                      const code = kioskSchoolCode.trim() || "DZC-FARABI-AL";
                      void onOpenKiosk(code);
                    }}
                    className="flex-1 rounded border px-3 py-2 text-xs font-semibold cursor-pointer"
                    style={{
                      backgroundColor: "var(--farabi-bg)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    Teneffüs Raf Bulucu (Kiosk)
                  </button>
                </div>
                <p
                  className="text-[11px]"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Giriş yapmadan kitap ve raf konumu arayın (KVKK güvenli).
                </p>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

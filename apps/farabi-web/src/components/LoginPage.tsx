import { type FormEvent, useState } from "react";
import { loginRequestSchema, type AuthUser } from "@farabi/shared";
import { loginWithPassword } from "../lib/auth-client";
import { ThemeToggle } from "./ThemeToggle";

interface LoginPageProps {
  onLoginSuccess: (user: AuthUser) => void;
}

export function LoginPage({ onLoginSuccess }: LoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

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
    <div className="min-h-screen flex flex-col">
      <header
        className="border-b px-4 py-3 flex items-center justify-between"
        style={{
          backgroundColor: "var(--surface-card)",
          borderColor: "var(--border-default)",
        }}
      >
        <span className="text-sm font-semibold tracking-tight">
          FARABİ Kütüphane Platformu
        </span>
        <ThemeToggle />
      </header>

      <main className="flex-1 flex items-start sm:items-center justify-center p-4 sm:p-6">
        <section
          aria-labelledby="login-heading"
          className="w-full max-w-md rounded border p-6"
          style={{
            backgroundColor: "var(--surface-card)",
            borderColor: "var(--border-default)",
          }}
        >
          <div className="mb-6">
            <h1
              id="login-heading"
              className="text-xl font-bold tracking-tight"
            >
              FARABİ — Bilgiyle Geleceğe
            </h1>
            <p
              className="mt-1 text-sm"
              style={{ color: "var(--text-secondary)" }}
            >
              Okul Kütüphanesi Yönetim ve Öğrenci Platformu
            </p>
          </div>

          {errorMessage !== null && (
            <div
              role="alert"
              aria-live="assertive"
              data-testid="login-error"
              className="mb-4 rounded border px-3 py-2.5 text-sm font-medium"
              style={{
                backgroundColor: "var(--alert-bg)",
                borderColor: "var(--alert-border)",
                color: "var(--alert-fg)",
              }}
            >
              {errorMessage}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="username"
                className="block text-sm font-semibold mb-1"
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
                  backgroundColor: "var(--surface-page)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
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
                  style={{ color: "var(--text-secondary)" }}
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
                  backgroundColor: "var(--surface-page)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              data-testid="login-submit"
              className="w-full rounded px-4 py-2.5 text-base font-semibold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: "var(--brand-bg)",
                color: "var(--brand-fg)",
              }}
            >
              {submitting ? "Giriş Yapılıyor..." : "Giriş Yap"}
            </button>
          </form>
        </section>
      </main>
    </div>
  );
}

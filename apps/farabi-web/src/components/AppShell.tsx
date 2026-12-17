import { useState } from "react";
import {
  USER_ROLE_LABELS_TR,
  type AuthUser,
  type UserRole,
} from "@farabi/shared";
import { ThemeToggle } from "./ThemeToggle";

interface AppShellProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
}

const DESK_ROLES: ReadonlySet<UserRole> = new Set([
  "school_admin",
  "librarian",
  "student_assistant",
]);

const LIBRARIAN_NAV_ITEMS = [
  { id: "desk", label: "Ödünç / İade Masası" },
  { id: "catalog", label: "Katalog ve Nüshalar" },
  { id: "students", label: "Öğrenciler ve Kartlar" },
  { id: "inventory", label: "Sayım ve Raporlar" },
] as const;

const STUDENT_NAV_ITEMS = [
  { id: "browse", label: "Katalog Tarama" },
  { id: "loans", label: "Ödünç Aldıklarım" },
  { id: "reservations", label: "Rezervasyonlarım" },
  { id: "card", label: "Dijital Kütüphane Kartım" },
] as const;

function formatTurkishToday(): string {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());
}

export function AppShell({ user, onLogout }: AppShellProps) {
  const isLibrarianMode = DESK_ROLES.has(user.role);
  const navItems = isLibrarianMode ? LIBRARIAN_NAV_ITEMS : STUDENT_NAV_ITEMS;
  const [activeSection, setActiveSection] = useState<string>(navItems[0].id);
  const [loggingOut, setLoggingOut] = useState(false);

  const roleLabel = USER_ROLE_LABELS_TR[user.role];

  const handleLogoutClick = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col">
      <header
        className="border-b px-4 py-3"
        style={{
          backgroundColor: "var(--surface-card)",
          borderColor: "var(--border-default)",
        }}
      >
        <div className="mx-auto max-w-6xl flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-base font-bold tracking-tight">
                FARABİ — Bilgiyle Geleceğe
              </span>
              <span
                data-testid="shell-school-name"
                className="text-sm font-semibold"
                style={{ color: "var(--text-secondary)" }}
              >
                • {user.schoolName}
              </span>
            </div>
            <p
              className="text-xs mt-0.5"
              style={{ color: "var(--text-secondary)" }}
            >
              Okul Kodu: {user.schoolCode} • Tarih: {formatTurkishToday()}
            </p>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
            <span
              data-testid="shell-user-fullname"
              className="text-sm font-medium"
            >
              {user.fullName}
            </span>
            <span
              data-testid="shell-role-badge"
              className="rounded px-2.5 py-0.5 text-xs font-bold"
              style={{
                backgroundColor: "var(--badge-bg)",
                color: "var(--badge-fg)",
              }}
            >
              {roleLabel}
            </span>
            <ThemeToggle />
            <button
              type="button"
              onClick={handleLogoutClick}
              disabled={loggingOut}
              data-testid="logout-button"
              className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
              style={{
                backgroundColor: "var(--surface-page)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            >
              {loggingOut ? "Çıkış Yapılıyor..." : "Çıkış Yap"}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6 grid grid-cols-1 md:grid-cols-4 gap-6">
        <nav
          aria-label={
            isLibrarianMode
              ? "Kütüphaneci Modu Gezinme Menüsü"
              : "Öğrenci Modu Gezinme Menüsü"
          }
          data-testid={
            isLibrarianMode ? "nav-librarian-mode" : "nav-student-mode"
          }
          className="rounded border p-4 h-fit"
          style={{
            backgroundColor: "var(--surface-card)",
            borderColor: "var(--border-default)",
          }}
        >
          <p
            className="text-xs font-bold uppercase tracking-wider mb-3"
            style={{ color: "var(--text-secondary)" }}
          >
            {isLibrarianMode ? "Kütüphaneci Modu" : "Öğrenci Modu"}
          </p>
          <ul className="space-y-1.5">
            {navItems.map((item) => {
              const selected = activeSection === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => setActiveSection(item.id)}
                    aria-current={selected ? "page" : undefined}
                    className="w-full text-left rounded px-3 py-2 text-sm font-medium cursor-pointer"
                    style={
                      selected
                        ? {
                            backgroundColor: "var(--brand-bg)",
                            color: "var(--brand-fg)",
                          }
                        : {
                            backgroundColor: "transparent",
                            color: "var(--text-primary)",
                          }
                    }
                  >
                    {item.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <main
          className="md:col-span-3 rounded border p-6"
          style={{
            backgroundColor: "var(--surface-card)",
            borderColor: "var(--border-default)",
          }}
        >
          <h1 className="text-lg font-bold mb-2">
            {navItems.find((item) => item.id === activeSection)?.label}
          </h1>
          {isLibrarianMode ? (
            <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
              Klavye ve barkod okuyucu öncelikli banko ekranı hazırdır. Öğrenci
              kartı ve demirbaş barkodu ile hızlı ödünç/iade modülü bir sonraki
              iterasyonda bu alana bağlanacaktır.
            </p>
          ) : (
            <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
              Okul kütüphanesi katalog tarama, aktif ödünç takibi ve dijital
              kütüphane kartı görünümü bu alanda yer alacaktır.
            </p>
          )}
        </main>
      </div>
    </div>
  );
}

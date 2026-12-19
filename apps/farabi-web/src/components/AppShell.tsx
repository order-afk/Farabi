import { Suspense, lazy, useCallback, useEffect, useState, type FormEvent } from "react";
import {
  USER_ROLE_LABELS_TR,
  changePasswordRequestSchema,
  type AuthUser,
  type UserRole,
} from "@farabi/shared";
import { changePassword } from "../lib/auth-client";
import { BarcodeLookupBar } from "./BarcodeLookupBar";
import { ThemeToggle } from "./ThemeToggle";

const CatalogPage = lazy(() => import("./CatalogPage"));
const CirculationDeskPage = lazy(() => import("./CirculationDeskPage"));
const LoansPage = lazy(() => import("./LoansPage"));
const MaterialDetailPage = lazy(() => import("./MaterialDetailPage"));
const MyLibraryCardPage = lazy(() => import("./MyLibraryCardPage"));
const OpsSettingsPage = lazy(() => import("./OpsSettingsPage"));
const ReportsPage = lazy(() => import("./ReportsPage"));
const ReservationsPage = lazy(() => import("./ReservationsPage"));
const StudentLoansPage = lazy(() => import("./StudentLoansPage"));
const StudentsPage = lazy(() => import("./StudentsPage"));
const TransferAndLabelsPage = lazy(() => import("./TransferAndLabelsPage"));
const UnitsPage = lazy(() => import("./UnitsPage"));

interface AppShellProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
}

const DESK_ROLES: ReadonlySet<UserRole> = new Set([
  "school_admin",
  "librarian",
  "student_assistant",
]);

const MUTATION_ROLES: ReadonlySet<UserRole> = new Set([
  "school_admin",
  "librarian",
]);

interface NavItem {
  readonly id: string;
  readonly label: string;
  readonly shortLabel?: string;
}

function getNavItemsForRole(role: UserRole): ReadonlyArray<NavItem> {
  if (DESK_ROLES.has(role)) {
    const items: NavItem[] = [
      { id: "circulation", label: "Dolaşım Masası" },
      { id: "loans", label: "Ödünçler" },
      { id: "reservations", label: "Rezervasyonlar" },
      { id: "catalog", label: "Katalog" },
    ];
    if (MUTATION_ROLES.has(role)) {
      items.push({ id: "students", label: "Öğrenciler" });
      items.push({ id: "units", label: "Birimler" });
      items.push({ id: "transfer", label: "Veri & Etiket" });
      items.push({ id: "reports", label: "Raporlar" });
      items.push({ id: "ops", label: "Ayarlar & Yedek" });
    }
    return items;
  }

  if (role === "student") {
    return [
      { id: "browse", label: "Katalog", shortLabel: "Katalog" },
      {
        id: "my-loans",
        label: "Ödünçlerim ve Rezervasyonlarım",
        shortLabel: "Ödünçlerim",
      },
      { id: "my-card", label: "Dijital Kartım", shortLabel: "Dijital Kartım" },
    ];
  }

  // teacher: read-only catalog access only
  return [{ id: "browse", label: "Katalog" }];
}

function formatTurkishToday(): string {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());
}

export function AppShell({ user, onLogout }: AppShellProps) {
  const isLibrarianMode = DESK_ROLES.has(user.role);
  const canMutateInventory = MUTATION_ROLES.has(user.role);
  const isStudent = user.role === "student";
  const navItems = getNavItemsForRole(user.role);
  const [activeSection, setActiveSection] = useState<string>(
    navItems[0]?.id ?? "browse",
  );
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(
    null,
  );
  const [loggingOut, setLoggingOut] = useState(false);

  // Self-service change password modal state
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [changePasswordError, setChangePasswordError] = useState<string | null>(
    null,
  );
  const [changePasswordSuccess, setChangePasswordSuccess] = useState<
    string | null
  >(null);

  const roleLabel = USER_ROLE_LABELS_TR[user.role];

  const closeChangePasswordModal = useCallback(() => {
    setShowChangePassword(false);
    setCurrentPassword("");
    setNewPassword("");
    setConfirmNewPassword("");
    setChangePasswordError(null);
    setChangePasswordSuccess(null);
    setChangingPassword(false);
  }, []);

  useEffect(() => {
    if (!showChangePassword) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !changingPassword) {
        closeChangePasswordModal();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showChangePassword, changingPassword, closeChangePasswordModal]);

  const handleChangePasswordSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();
    setChangePasswordError(null);
    setChangePasswordSuccess(null);

    if (newPassword !== confirmNewPassword) {
      setChangePasswordError("Yeni parola ve tekrarı eşleşmiyor.");
      return;
    }

    const parsed = changePasswordRequestSchema.safeParse({
      currentPassword,
      newPassword,
    });
    if (!parsed.success) {
      setChangePasswordError(
        parsed.error.issues[0]?.message ?? "Lütfen parola alanlarını kontrol edin.",
      );
      return;
    }

    setChangingPassword(true);
    try {
      await changePassword(parsed.data);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setChangePasswordSuccess("Parolanız başarıyla güncellendi.");
    } catch (err) {
      setChangePasswordError(
        err instanceof Error
          ? err.message
          : "Parola değiştirme işlemi başarısız oldu.",
      );
    } finally {
      setChangingPassword(false);
    }
  };

  const handleLogoutClick = async () => {
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  const handleOpenMaterial = (schoolMaterialId: string) => {
    setSelectedMaterialId(schoolMaterialId);
    setActiveSection(isLibrarianMode ? "catalog" : "browse");
  };

  const handleNavClick = (sectionId: string) => {
    setActiveSection(sectionId);
    setSelectedMaterialId(null);
  };

  const renderMainContent = () => {
    if (selectedMaterialId) {
      return (
        <MaterialDetailPage
          schoolMaterialId={selectedMaterialId}
          isDeskRole={isLibrarianMode}
          canMutate={canMutateInventory}
          isStudent={isStudent}
          onBack={() => setSelectedMaterialId(null)}
        />
      );
    }

    if (activeSection === "circulation" && isLibrarianMode) {
      return <CirculationDeskPage />;
    }

    if (activeSection === "loans" && isLibrarianMode) {
      return <LoansPage />;
    }

    if (activeSection === "reservations" && isLibrarianMode) {
      return <ReservationsPage />;
    }

    if (activeSection === "catalog" || activeSection === "browse") {
      return (
        <CatalogPage
          canMutate={canMutateInventory}
          onSelectMaterial={handleOpenMaterial}
        />
      );
    }

    if (activeSection === "students" && canMutateInventory) {
      return <StudentsPage />;
    }

    if (activeSection === "units" && canMutateInventory) {
      return <UnitsPage canMutate={canMutateInventory} />;
    }

    if (activeSection === "transfer" && canMutateInventory) {
      return <TransferAndLabelsPage />;
    }

    if (activeSection === "reports" && canMutateInventory) {
      return <ReportsPage />;
    }

    if (activeSection === "ops" && canMutateInventory) {
      return <OpsSettingsPage userRole={user.role} />;
    }

    if (activeSection === "my-loans" && isStudent) {
      return <StudentLoansPage />;
    }

    if (activeSection === "my-card" && isStudent) {
      return <MyLibraryCardPage />;
    }

    return (
      <CatalogPage
        canMutate={canMutateInventory}
        onSelectMaterial={handleOpenMaterial}
      />
    );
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
              onClick={() => {
                setChangePasswordError(null);
                setChangePasswordSuccess(null);
                setShowChangePassword(true);
              }}
              data-testid="change-password-button"
              className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer"
              style={{
                backgroundColor: "var(--surface-page)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            >
              Parola Değiştir
            </button>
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

      <div
        className={`mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6 grid grid-cols-1 md:grid-cols-4 gap-4 sm:gap-6 min-w-0 ${
          isStudent ? "pb-24 md:pb-6" : ""
        }`}
      >
        <nav
          aria-label={`${
            isLibrarianMode
              ? "Kütüphaneci Modu"
              : isStudent
                ? "Öğrenci Modu"
                : "Öğretmen Modu"
          } Gezinme Menüsü`}
          data-testid={
            isLibrarianMode ? "nav-librarian-mode" : "nav-student-mode"
          }
          className={`rounded border p-4 h-fit ${
            isStudent ? "hidden md:block" : ""
          }`}
          style={{
            backgroundColor: "var(--surface-card)",
            borderColor: "var(--border-default)",
          }}
        >
          <p
            className="text-xs font-bold uppercase tracking-wider mb-3"
            style={{ color: "var(--text-secondary)" }}
          >
            {isLibrarianMode
              ? "Kütüphaneci Modu"
              : isStudent
                ? "Öğrenci Modu"
                : "Öğretmen Modu"}
          </p>
          <ul className="space-y-1.5">
            {navItems.map((item) => {
              const selected = activeSection === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    data-testid={`nav-${item.id}`}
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
          className="md:col-span-3 rounded border p-4 sm:p-6 min-w-0"
          style={{
            backgroundColor: "var(--surface-card)",
            borderColor: "var(--border-default)",
          }}
        >
          {isLibrarianMode && activeSection !== "circulation" && (
            <BarcodeLookupBar onOpenMaterial={handleOpenMaterial} />
          )}

          <Suspense
            fallback={
              <p className="text-sm" style={{ color: "var(--text-secondary)" }}>
                Ekran yükleniyor...
              </p>
            }
          >
            {renderMainContent()}
          </Suspense>
        </main>
      </div>

      {isStudent && (
        <nav
          aria-label="Mobil Öğrenci Menüsü"
          data-testid="student-bottom-nav"
          className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t grid grid-cols-3"
          style={{
            backgroundColor: "var(--surface-card)",
            borderColor: "var(--border-default)",
            paddingBottom: "env(safe-area-inset-bottom, 0px)",
          }}
        >
          {navItems.map((item) => {
            const selected = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                data-testid={`bottom-nav-${item.id}`}
                aria-current={selected ? "page" : undefined}
                className="flex items-center justify-center text-center px-2 py-2.5 text-xs font-bold cursor-pointer min-h-[48px] border-t-2"
                style={
                  selected
                    ? {
                        backgroundColor: "var(--badge-bg)",
                        color: "var(--badge-fg)",
                        borderTopColor: "var(--brand-bg)",
                      }
                    : {
                        backgroundColor: "transparent",
                        color: "var(--text-secondary)",
                        borderTopColor: "transparent",
                      }
                }
              >
                {item.shortLabel ?? item.label}
              </button>
            );
          })}
        </nav>
      )}

      {showChangePassword && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(0, 0, 0, 0.6)" }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="change-password-modal-title"
            data-testid="change-password-modal"
            className="w-full max-w-md rounded border p-5 space-y-4"
            style={{
              backgroundColor: "var(--surface-card)",
              borderColor: "var(--border-default)",
              color: "var(--text-primary)",
            }}
          >
            <div className="flex items-start justify-between gap-3">
              <h2
                id="change-password-modal-title"
                className="text-base font-bold"
              >
                Parola Değiştir
              </h2>
              <button
                type="button"
                onClick={closeChangePasswordModal}
                disabled={changingPassword}
                data-testid="change-password-modal-close"
                className="rounded border px-2 py-0.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: "var(--surface-page)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-primary)",
                }}
              >
                Kapat
              </button>
            </div>

            {changePasswordError && (
              <div
                role="alert"
                data-testid="change-password-error"
                className="rounded border p-2.5 text-sm"
                style={{
                  backgroundColor: "var(--alert-bg, #fef2f2)",
                  borderColor: "var(--alert-border, #dc2626)",
                  color: "var(--alert-fg, #991b1b)",
                }}
              >
                {changePasswordError}
              </div>
            )}

            {changePasswordSuccess && (
              <div
                role="status"
                data-testid="change-password-success"
                className="rounded border p-2.5 text-sm font-medium"
                style={{
                  backgroundColor: "var(--success-bg, #dcfce7)",
                  borderColor: "var(--success-border, #16a34a)",
                  color: "var(--success-fg, #166534)",
                }}
              >
                {changePasswordSuccess}
              </div>
            )}

            <form
              onSubmit={(e) => void handleChangePasswordSubmit(e)}
              className="space-y-3"
            >
              <div>
                <label
                  htmlFor="cp-current-password"
                  className="block text-xs font-semibold mb-1"
                >
                  Mevcut Parola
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
                    backgroundColor: "var(--surface-page)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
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
                    backgroundColor: "var(--surface-page)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
                <p
                  className="text-xs mt-1"
                  style={{ color: "var(--text-secondary)" }}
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
                    backgroundColor: "var(--surface-page)",
                    borderColor: "var(--border-default)",
                    color: "var(--text-primary)",
                  }}
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={closeChangePasswordModal}
                  disabled={changingPassword}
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
                  type="submit"
                  disabled={changingPassword}
                  data-testid="change-password-submit"
                  className="rounded px-3.5 py-1.5 text-sm font-bold cursor-pointer disabled:opacity-60"
                  style={{
                    backgroundColor: "var(--brand-bg)",
                    color: "var(--brand-fg)",
                  }}
                >
                  {changingPassword ? "Kaydediliyor..." : "Parolayı Güncelle"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

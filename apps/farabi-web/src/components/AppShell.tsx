import { Suspense, lazy, useState } from "react";
import {
  USER_ROLE_LABELS_TR,
  type AuthUser,
  type UserRole,
} from "@farabi/shared";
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

  const roleLabel = USER_ROLE_LABELS_TR[user.role];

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
    </div>
  );
}

import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type FormEvent,
} from "react";
import {
  USER_ROLE_LABELS_TR,
  changePasswordRequestSchema,
  type AuthUser,
  type UserRole,
} from "@farabi/shared";
import { changePassword } from "../lib/auth-client";
import { fetchBackupStatus } from "../lib/reports-client";
import { BarcodeLookupBar } from "./BarcodeLookupBar";
import {
  BookmarkIcon,
  BranchesIcon,
  CardIcon,
  CatalogIcon,
  CloseIcon,
  DeskIcon,
  FarabiMarkIcon,
  HomeIcon,
  KeyIcon,
  LoansIcon,
  LogoutIcon,
  MenuIcon,
  ReportsIcon,
  ReserveIcon,
  SearchIcon,
  SettingsIcon,
  StudentsIcon,
  TransferIcon,
  UserIcon,
  type IconProps,
} from "./Icons";
import { ThemeToggle } from "./ThemeToggle";
import { StudentSummaryStrip } from "./StudentSummaryStrip";
import { SchoolLogoBadge } from "./SchoolLogoBadge";

const CatalogPage = lazy(() => import("./CatalogPage"));
const CirculationDeskPage = lazy(() => import("./CirculationDeskPage"));
const LoansPage = lazy(() => import("./LoansPage"));
const MaterialDetailPage = lazy(() => import("./MaterialDetailPage"));
const MyLibraryCardPage = lazy(() => import("./MyLibraryCardPage"));
const OpsSettingsPage = lazy(() => import("./OpsSettingsPage"));
const ReportsPage = lazy(() => import("./ReportsPage"));
const ReservationsPage = lazy(() => import("./ReservationsPage"));
const StudentLibraryPage = lazy(() => import("./StudentLibraryPage"));
const StudentLoansPage = lazy(() => import("./StudentLoansPage"));
const StudentReadingHomePage = lazy(() => import("./StudentReadingHomePage"));
const StudentsPage = lazy(() => import("./StudentsPage"));
const TransferAndLabelsPage = lazy(() => import("./TransferAndLabelsPage"));
const UnitsPage = lazy(() => import("./UnitsPage"));

interface AppShellProps {
  user: AuthUser;
  onLogout: () => Promise<void>;
  onOpenKiosk: (schoolCode: string, shelf?: string) => Promise<void>;
  onSchoolLogoUpdated?: (dataUrl: string | null) => void;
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
  readonly icon: ComponentType<IconProps>;
}

interface NavGroup {
  readonly id: string;
  readonly label: string;
  readonly items: ReadonlyArray<NavItem>;
}

function getNavGroupsForRole(role: UserRole): ReadonlyArray<NavGroup> {
  if (role === "student_assistant") {
    // The API refuses this role everything except checkout, return and scans.
    return [
      {
        id: "daily",
        label: "Günlük İşlem",
        items: [
          { id: "circulation", label: "Dolaşım Masası", icon: DeskIcon },
          { id: "scan", label: "Barkod Sorgu", icon: SearchIcon },
        ],
      },
    ];
  }

  if (MUTATION_ROLES.has(role)) {
    return [
      {
        id: "daily",
        label: "Günlük İşlem",
        items: [
          { id: "circulation", label: "Dolaşım Masası", icon: DeskIcon },
          { id: "loans", label: "Ödünçler", icon: LoansIcon },
          { id: "reservations", label: "Rezervasyonlar", icon: ReserveIcon },
        ],
      },
      {
        id: "collection",
        label: "Koleksiyon",
        items: [
          { id: "catalog", label: "Katalog", icon: CatalogIcon },
          { id: "students", label: "Öğrenciler", icon: StudentsIcon },
          { id: "units", label: "Birimler", icon: BranchesIcon },
        ],
      },
      {
        id: "management",
        label: "Yönetim",
        items: [
          { id: "transfer", label: "Veri & Etiket", icon: TransferIcon },
          { id: "reports", label: "Raporlar", icon: ReportsIcon },
          { id: "ops", label: "Ayarlar & Yedek", icon: SettingsIcon },
        ],
      },
    ];
  }

  if (role === "student") {
    return [
      {
        id: "student",
        label: "Öğrenci Modu",
        items: [
          {
            id: "reading-home",
            label: "Okuma Alanım",
            shortLabel: "Okuma",
            icon: HomeIcon,
          },
          {
            id: "my-library",
            label: "Kitaplığım",
            shortLabel: "Kitaplık",
            icon: BookmarkIcon,
          },
          {
            id: "browse",
            label: "Katalog ve Keşif",
            shortLabel: "Keşfet",
            icon: CatalogIcon,
          },
          {
            id: "my-loans",
            label: "Ödünçlerim ve Rezervasyonlarım",
            shortLabel: "Ödünç",
            icon: LoansIcon,
          },
          {
            id: "my-card",
            label: "Dijital Kartım",
            shortLabel: "Kartım",
            icon: CardIcon,
          },
        ],
      },
    ];
  }

  // teacher: read-only catalog access only
  return [
    {
      id: "teacher",
      label: "Öğretmen Modu",
      items: [{ id: "browse", label: "Katalog", icon: CatalogIcon }],
    },
  ];
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState<boolean>(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return true;
    }
    return window.matchMedia("(min-width: 1024px)").matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = (event: MediaQueryListEvent) => setIsDesktop(event.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return isDesktop;
}

function formatTurkishToday(): string {
  return new Intl.DateTimeFormat("tr-TR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(new Date());
}

export function AppShell({
  user,
  onLogout,
  onOpenKiosk,
  onSchoolLogoUpdated,
}: AppShellProps) {
  const isDesktop = useIsDesktop();
  const isLibrarianMode = DESK_ROLES.has(user.role);
  const canMutateInventory = MUTATION_ROLES.has(user.role);
  const isStudent = user.role === "student";
  const navGroups = useMemo(() => getNavGroupsForRole(user.role), [user.role]);
  const navItems = useMemo(
    () => navGroups.flatMap((group) => group.items),
    [navGroups],
  );
  const [activeSection, setActiveSection] = useState<string>(
    navItems[0]?.id ?? "browse",
  );
  const [selectedMaterialId, setSelectedMaterialId] = useState<string | null>(
    null,
  );
  const [loggingOut, setLoggingOut] = useState(false);

  // A stalled backup must be noticed without opening the settings page. Checked again on every
  // page change, because the desk PC can stay signed in for days.
  const [backupNeedsAttention, setBackupNeedsAttention] = useState(false);
  useEffect(() => {
    if (user.role !== "school_admin") {
      return;
    }
    let cancelled = false;
    fetchBackupStatus()
      .then((backup) => {
        if (!cancelled) {
          setBackupNeedsAttention(backup.status !== "fresh");
        }
      })
      .catch(() => {
        // The settings page reports why the status cannot be read.
      });
    return () => {
      cancelled = true;
    };
  }, [user.role, activeSection]);

  // Mobile drawer & account menu states
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);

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

  // The desk and the scan page listen to the USB scanner themselves.
  const showTopbarLookup =
    canMutateInventory && activeSection !== "circulation";

  const roleLabel = USER_ROLE_LABELS_TR[user.role];
  const modeLabel = isLibrarianMode
    ? "Kütüphaneci Modu"
    : isStudent
      ? "Öğrenci Modu"
      : "Öğretmen Modu";
  const activeItemLabel = selectedMaterialId
    ? "Materyal Detayı"
    : (navItems.find((item) => item.id === activeSection)?.label ?? modeLabel);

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

  useEffect(() => {
    if (!mobileNavOpen && !accountMenuOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMobileNavOpen(false);
        setAccountMenuOpen(false);
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (
        accountMenuOpen &&
        accountMenuRef.current &&
        !accountMenuRef.current.contains(event.target as Node)
      ) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [mobileNavOpen, accountMenuOpen]);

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
    setAccountMenuOpen(false);
    setLoggingOut(true);
    try {
      await onLogout();
    } finally {
      setLoggingOut(false);
    }
  };

  const handleOpenChangePassword = () => {
    setAccountMenuOpen(false);
    setChangePasswordError(null);
    setChangePasswordSuccess(null);
    setShowChangePassword(true);
  };

  const handleOpenMaterial = (schoolMaterialId: string) => {
    setSelectedMaterialId(schoolMaterialId);
    setActiveSection(isLibrarianMode ? "catalog" : "browse");
    setMobileNavOpen(false);
    setAccountMenuOpen(false);
  };

  const handleNavClick = (sectionId: string) => {
    setActiveSection(sectionId);
    setSelectedMaterialId(null);
    setMobileNavOpen(false);
    setAccountMenuOpen(false);
  };

  const renderSidebarNav = () => (
    <div className="flex flex-col h-full">
      {/* Brand block */}
      <div
        className="px-4 py-4 border-b"
        style={{ borderColor: "var(--farabi-border)" }}
      >
        <div className="flex items-center gap-2.5">
          <span
            className="inline-flex h-8 w-8 items-center justify-center rounded border shrink-0"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
              color: "var(--farabi-primary)",
            }}
          >
            <FarabiMarkIcon width={20} height={20} />
          </span>
          <div className="min-w-0">
            <p
              className="text-sm font-bold tracking-tight leading-tight"
              style={{ color: "var(--farabi-text)" }}
            >
              FARABİ
            </p>
            <p
              className="text-xs leading-tight truncate"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Bilgiyle Geleceğe
            </p>
          </div>
        </div>

        <div className="mt-3 flex items-center gap-2.5 min-w-0">
          <SchoolLogoBadge
            schoolName={user.schoolName}
            logoDataUrl={user.schoolLogoDataUrl}
            size="md"
          />
          <div className="min-w-0 space-y-0.5">
            <p
              data-testid="shell-school-name"
              className="text-xs font-semibold truncate"
              style={{ color: "var(--farabi-text)" }}
              title={user.schoolName}
            >
              {user.schoolName}
            </p>
            <span
              className="inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold tabular-nums"
              style={{
                backgroundColor: "var(--farabi-gold-soft)",
                color: "var(--farabi-gold-text)",
              }}
            >
              {user.schoolCode}
            </span>
          </div>
        </div>
      </div>

      {/* Grouped navigation */}
      <nav
        aria-label={`${modeLabel} Gezinme Menüsü`}
        data-testid={isLibrarianMode ? "nav-librarian-mode" : "nav-student-mode"}
        className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
      >
        {navGroups.map((group) => (
          <div key={group.id}>
            <p
              className="px-2.5 mb-1.5 text-[11px] font-bold uppercase tracking-wider"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const selected = activeSection === item.id;
                const Icon = item.icon;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      data-testid={`nav-${item.id}`}
                      aria-current={selected ? "page" : undefined}
                      className="w-full flex items-center gap-2.5 text-left rounded-r px-2.5 py-2 text-sm cursor-pointer border-l-[3px]"
                      style={
                        selected
                          ? {
                              backgroundColor: "var(--farabi-primary-soft)",
                              color: "var(--farabi-primary-text)",
                              borderLeftColor: "var(--farabi-primary)",
                              fontWeight: 600,
                            }
                          : {
                              backgroundColor: "transparent",
                              color: "var(--farabi-text)",
                              borderLeftColor: "transparent",
                              fontWeight: 500,
                            }
                      }
                    >
                      <Icon
                        width={18}
                        height={18}
                        className="shrink-0"
                        style={{
                          color: selected
                            ? "var(--farabi-primary-text)"
                            : "var(--farabi-text-muted)",
                        }}
                      />
                      <span className="truncate">{item.label}</span>
                      {item.id === "ops" && backupNeedsAttention && (
                        <span
                          role="img"
                          aria-label="Sunucu yedeği kontrol edilmeli"
                          title="Sunucu yedeği kontrol edilmeli"
                          data-testid="nav-backup-warning"
                          className="ml-auto shrink-0 rounded border px-1.5 text-xs font-bold"
                          style={{
                            backgroundColor: "var(--warning-bg)",
                            borderColor: "var(--warning-border)",
                            color: "var(--warning-fg)",
                          }}
                        >
                          !
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Sidebar footer */}
      <div
        className="px-4 py-3 border-t flex items-center justify-between gap-2 text-xs tabular-nums"
        style={{
          borderColor: "var(--farabi-border)",
          color: "var(--farabi-text-muted)",
        }}
      >
        <span>Tarih: {formatTurkishToday()}</span>
        <span className="font-semibold" data-testid="shell-app-version">
          v{__APP_VERSION__}
        </span>
      </div>
    </div>
  );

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
      return <CirculationDeskPage canViewLoans={canMutateInventory} />;
    }

    if (activeSection === "scan") {
      return (
        <BarcodeLookupBar
          variant="card"
          enabled={!showChangePassword && !mobileNavOpen}
          onOpenKiosk={onOpenKiosk}
        />
      );
    }

    if (activeSection === "loans" && canMutateInventory) {
      return (
        <LoansPage
          onNavigateToCirculation={() => handleNavClick("circulation")}
        />
      );
    }

    if (activeSection === "reservations" && canMutateInventory) {
      return (
        <ReservationsPage
          onNavigateToCirculation={() => handleNavClick("circulation")}
        />
      );
    }

    if (activeSection === "catalog" || activeSection === "browse") {
      return (
        <>
          {isStudent && (
            <StudentSummaryStrip
              fullName={user.fullName}
              onNavigate={(target) => handleNavClick(target)}
            />
          )}
          <CatalogPage
            canMutate={canMutateInventory}
            isStudent={isStudent}
            onSelectMaterial={handleOpenMaterial}
          />
        </>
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
      return (
        <OpsSettingsPage
          userRole={user.role}
          schoolLogoDataUrl={user.schoolLogoDataUrl ?? null}
          onSchoolLogoUpdated={onSchoolLogoUpdated}
        />
      );
    }

    if (activeSection === "reading-home" && isStudent) {
      return (
        <StudentReadingHomePage
          fullName={user.fullName}
          onNavigate={(target) => handleNavClick(target)}
        />
      );
    }

    if (activeSection === "my-library" && isStudent) {
      return <StudentLibraryPage />;
    }

    if (activeSection === "my-loans" && isStudent) {
      return (
        <StudentLoansPage
          studentFullName={user.fullName}
          onNavigate={(target) => handleNavClick(target)}
          onNavigateToCatalog={() => handleNavClick("browse")}
        />
      );
    }

    if (activeSection === "my-card" && isStudent) {
      return (
        <MyLibraryCardPage schoolLogoDataUrl={user.schoolLogoDataUrl ?? null} />
      );
    }

    return (
      <CatalogPage
        canMutate={canMutateInventory}
        isStudent={isStudent}
        onSelectMaterial={handleOpenMaterial}
      />
    );
  };

  return (
    <div
      className="min-h-screen flex"
      style={{ backgroundColor: "var(--farabi-bg)", color: "var(--farabi-text)" }}
    >
      {/* Desktop full-height left sidebar (240px) */}
      {isDesktop && (
        <aside
          className="hidden lg:block w-60 shrink-0 border-r sticky top-0 h-screen"
          style={{
            backgroundColor: "var(--farabi-surface-subtle)",
            borderColor: "var(--farabi-border)",
          }}
        >
          {renderSidebarNav()}
        </aside>
      )}

      {/* Mobile staff drawer (solid surface, zero blur, zero keyframes) */}
      {!isDesktop && isLibrarianMode && mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 flex"
          style={{ backgroundColor: "rgba(19, 21, 26, 0.55)" }}
          onClick={() => setMobileNavOpen(false)}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Gezinme Menüsü"
            className="w-64 max-w-[85vw] h-full border-r flex flex-col"
            style={{
              backgroundColor: "var(--farabi-surface-subtle)",
              borderColor: "var(--farabi-border-strong)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-end px-3 pt-2">
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Menüyü kapat"
                className="rounded border p-1.5 cursor-pointer"
                style={{
                  backgroundColor: "var(--farabi-surface)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
                }}
              >
                <CloseIcon width={16} height={16} />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">
              {renderSidebarNav()}
            </div>
          </aside>
        </div>
      )}

      {/* Main workspace column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top bar (56px, solid background, zero blur) */}
        <header
          className="sticky top-0 z-30 h-14 border-b px-3 lg:px-6 flex items-center justify-between gap-2 lg:gap-4"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
          }}
        >
          {isDesktop ? (
            <>
              <div className="flex-1 min-w-0 flex items-center gap-3">
                {showTopbarLookup ? (
                  <BarcodeLookupBar
                    variant="topbar"
                    enabled={!showChangePassword && !mobileNavOpen}
                    resetKey={`${activeSection}:${selectedMaterialId ?? ""}`}
                    onOpenMaterial={handleOpenMaterial}
                    onOpenKiosk={onOpenKiosk}
                  />
                ) : (
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="text-sm font-semibold truncate"
                      style={{ color: "var(--farabi-text)" }}
                    >
                      {activeItemLabel}
                    </span>
                    <span
                      className="text-xs truncate"
                      style={{ color: "var(--farabi-text-muted)" }}
                    >
                      • {modeLabel}
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="flex items-center gap-2 mr-1 min-w-0">
                  <span
                    data-testid="shell-user-fullname"
                    className="text-sm font-medium truncate max-w-[160px]"
                  >
                    {user.fullName}
                  </span>
                  <span
                    data-testid="shell-role-badge"
                    className="rounded px-2 py-0.5 text-xs font-semibold whitespace-nowrap"
                    style={{
                      backgroundColor: "var(--farabi-teal-soft)",
                      color: "var(--farabi-teal-text)",
                    }}
                  >
                    {roleLabel}
                  </span>
                </div>
                <ThemeToggle compact />
                <button
                  type="button"
                  onClick={handleOpenChangePassword}
                  data-testid="change-password-button"
                  className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                >
                  <KeyIcon width={15} height={15} />
                  <span>Parola Değiştir</span>
                </button>
                <button
                  type="button"
                  onClick={handleLogoutClick}
                  disabled={loggingOut}
                  data-testid="logout-button"
                  className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                >
                  <LogoutIcon width={15} height={15} />
                  <span>{loggingOut ? "Çıkış..." : "Çıkış Yap"}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              {/* Mobile single-row compact header */}
              <div className="flex items-center gap-2 min-w-0">
                {isLibrarianMode && (
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(true)}
                    aria-label="Gezinme menüsünü aç"
                    data-testid="mobile-menu-button"
                    className="inline-flex items-center justify-center rounded border p-1.5 cursor-pointer shrink-0"
                    style={{
                      backgroundColor: "var(--farabi-surface)",
                      borderColor: "var(--farabi-border)",
                      color: "var(--farabi-text)",
                    }}
                  >
                    <MenuIcon width={18} height={18} />
                  </button>
                )}
                <span
                  className="shrink-0"
                  style={{ color: "var(--farabi-primary)" }}
                >
                  <FarabiMarkIcon width={20} height={20} />
                </span>
                <div className="min-w-0 leading-tight">
                  <p className="text-sm font-bold tracking-tight truncate">
                    FARABİ
                  </p>
                  <p
                    data-testid="shell-school-name"
                    className="text-[11px] truncate"
                    style={{ color: "var(--farabi-text-muted)" }}
                  >
                    {user.schoolName}
                  </p>
                </div>
              </div>

              <div className="relative shrink-0" ref={accountMenuRef}>
                <button
                  type="button"
                  onClick={() => setAccountMenuOpen((open) => !open)}
                  aria-haspopup="menu"
                  aria-expanded={accountMenuOpen}
                  aria-label="Hesap menüsü"
                  data-testid="account-menu-button"
                  className="inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
                  }}
                >
                  <UserIcon width={15} height={15} />
                  <span>Hesap</span>
                </button>

                {accountMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Hesap ve Görünüm"
                    data-testid="account-menu-popover"
                    className="absolute right-0 top-full mt-2 w-60 max-w-[calc(100vw-1.5rem)] z-50 rounded border p-3 shadow-md space-y-2.5"
                    style={{
                      backgroundColor: "var(--farabi-surface)",
                      borderColor: "var(--farabi-border-strong)",
                    }}
                  >
                    <div
                      className="pb-2.5 border-b space-y-1"
                      style={{ borderColor: "var(--farabi-border)" }}
                    >
                      <p
                        data-testid="shell-user-fullname"
                        className="text-sm font-semibold truncate"
                      >
                        {user.fullName}
                      </p>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          data-testid="shell-role-badge"
                          className="rounded px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            backgroundColor: "var(--farabi-teal-soft)",
                            color: "var(--farabi-teal-text)",
                          }}
                        >
                          {roleLabel}
                        </span>
                        <span
                          className="text-[11px] tabular-nums"
                          style={{ color: "var(--farabi-text-muted)" }}
                        >
                          {user.schoolCode}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <ThemeToggle className="w-full" />
                      <button
                        type="button"
                        onClick={handleOpenChangePassword}
                        data-testid="change-password-button"
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded border px-3 py-1.5 text-sm font-medium cursor-pointer"
                        style={{
                          backgroundColor: "var(--farabi-surface)",
                          borderColor: "var(--farabi-border)",
                          color: "var(--farabi-text)",
                        }}
                      >
                        <KeyIcon width={16} height={16} />
                        <span>Parola Değiştir</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleLogoutClick}
                        disabled={loggingOut}
                        data-testid="logout-button"
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded border px-3 py-1.5 text-sm font-medium cursor-pointer disabled:opacity-60"
                        style={{
                          backgroundColor: "var(--farabi-surface-subtle)",
                          borderColor: "var(--farabi-border)",
                          color: "var(--farabi-text)",
                        }}
                      >
                        <LogoutIcon width={16} height={16} />
                        <span>
                          {loggingOut ? "Çıkış Yapılıyor..." : "Çıkış Yap"}
                        </span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </header>

        {/* Compact mobile staff barcode bar (only for staff outside Circulation Desk) */}
        {!isDesktop && showTopbarLookup && (
          <div
            className="border-b px-3 py-2"
            style={{
              backgroundColor: "var(--farabi-surface-subtle)",
              borderColor: "var(--farabi-border)",
            }}
          >
            <BarcodeLookupBar
              variant="topbar"
              enabled={!showChangePassword && !mobileNavOpen}
              resetKey={`${activeSection}:${selectedMaterialId ?? ""}`}
              onOpenMaterial={handleOpenMaterial}
              onOpenKiosk={onOpenKiosk}
            />
          </div>
        )}

        {/* Fluid main content workspace */}
        <div
          className={`w-full max-w-7xl mx-auto flex-1 px-4 sm:px-6 lg:px-8 py-5 lg:py-8 min-w-0 ${
            isStudent && !isDesktop ? "pb-28" : ""
          }`}
        >
          <main
            className="rounded-lg border p-5 sm:p-6 lg:p-7 min-w-0"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border)",
            }}
          >
            <Suspense
              fallback={
                <p
                  className="text-sm"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Ekran yükleniyor...
                </p>
              }
            >
              {renderMainContent()}
            </Suspense>
          </main>
        </div>
      </div>

      {/* Mobile student bottom navigation */}
      {isStudent && !isDesktop && (
        <nav
          aria-label="Mobil Öğrenci Menüsü"
          data-testid="student-bottom-nav"
          className="fixed bottom-0 left-0 right-0 z-40 border-t grid grid-cols-5"
          style={{
            backgroundColor: "var(--farabi-surface)",
            borderColor: "var(--farabi-border)",
            paddingBottom: "env(safe-area-inset-bottom, 0px)",
          }}
        >
          {navItems.map((item) => {
            const selected = activeSection === item.id;
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                data-testid={`bottom-nav-${item.id}`}
                aria-current={selected ? "page" : undefined}
                className="flex flex-col items-center justify-center gap-1 text-center px-1 py-2 text-[11px] font-semibold cursor-pointer min-h-[56px] border-t-2 min-w-0"
                style={
                  selected
                    ? {
                        backgroundColor: "var(--farabi-primary-soft)",
                        color: "var(--farabi-primary-text)",
                        borderTopColor: "var(--farabi-primary)",
                      }
                    : {
                        backgroundColor: "transparent",
                        color: "var(--farabi-text-muted)",
                        borderTopColor: "transparent",
                      }
                }
              >
                <Icon width={20} height={20} />
                <span className="truncate max-w-full">
                  {item.shortLabel ?? item.label}
                </span>
              </button>
            );
          })}
        </nav>
      )}

      {/* Self-service change password modal */}
      {showChangePassword && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: "rgba(19, 21, 26, 0.6)" }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="change-password-modal-title"
            data-testid="change-password-modal"
            className="w-full max-w-md rounded-lg border p-5 space-y-4"
            style={{
              backgroundColor: "var(--farabi-surface)",
              borderColor: "var(--farabi-border-strong)",
              color: "var(--farabi-text)",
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
                className="rounded border px-2.5 py-0.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                style={{
                  backgroundColor: "var(--farabi-surface-subtle)",
                  borderColor: "var(--farabi-border)",
                  color: "var(--farabi-text)",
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
                  backgroundColor: "var(--farabi-danger-soft)",
                  borderColor: "var(--farabi-danger)",
                  color: "var(--farabi-danger-text)",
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
                  backgroundColor: "var(--farabi-teal-soft)",
                  borderColor: "var(--farabi-teal)",
                  color: "var(--farabi-teal-text)",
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
                <button
                  type="button"
                  onClick={closeChangePasswordModal}
                  disabled={changingPassword}
                  className="rounded border px-3 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-50"
                  style={{
                    backgroundColor: "var(--farabi-surface)",
                    borderColor: "var(--farabi-border)",
                    color: "var(--farabi-text)",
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
                    backgroundColor: "var(--farabi-primary)",
                    color: "var(--farabi-on-primary)",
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

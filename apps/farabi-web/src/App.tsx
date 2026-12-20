import { useEffect, useState } from "react";
import type { AuthUser } from "@farabi/shared";
import { AppShell } from "./components/AppShell";
import { KioskPage } from "./components/KioskPage";
import { LoginPage } from "./components/LoginPage";
import { logoutSession, restoreSession } from "./lib/auth-client";

interface KioskRouteState {
  schoolCode: string;
  shelf?: string;
}

function readKioskParamsFromUrl(): KioskRouteState | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const kioskCode = params.get("kiosk")?.trim();
    if (!kioskCode) return null;
    const shelf = params.get("shelf")?.trim() || undefined;
    return { schoolCode: kioskCode.toUpperCase(), shelf };
  } catch {
    return null;
  }
}

export function App() {
  const [kioskRoute, setKioskRoute] = useState<KioskRouteState | null>(() =>
    readKioskParamsFromUrl(),
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const [initializing, setInitializing] = useState(
    () => readKioskParamsFromUrl() === null,
  );

  useEffect(() => {
    if (kioskRoute) {
      setInitializing(false);
      return;
    }
    let active = true;
    void restoreSession().then((restoredUser) => {
      if (active) {
        setUser(restoredUser);
        setInitializing(false);
      }
    });
    return () => {
      active = false;
    };
  }, [kioskRoute]);

  const handleLogout = async () => {
    await logoutSession();
    setUser(null);
  };

  const handleOpenKiosk = (schoolCode: string) => {
    const normalized = schoolCode.trim().toUpperCase();
    if (!normalized) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("kiosk", normalized);
      url.searchParams.delete("shelf");
      window.history.replaceState({}, "", url.toString());
    } catch {
      // ignore history errors
    }
    setKioskRoute({ schoolCode: normalized });
  };

  const handleExitKiosk = () => {
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("kiosk");
      url.searchParams.delete("shelf");
      window.history.replaceState({}, "", url.pathname + url.search + url.hash);
    } catch {
      // ignore history errors
    }
    setKioskRoute(null);
  };

  if (kioskRoute) {
    return (
      <KioskPage
        schoolCode={kioskRoute.schoolCode}
        initialShelf={kioskRoute.shelf}
        onExit={handleExitKiosk}
      />
    );
  }

  if (initializing) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4">
        <p className="text-sm font-medium" role="status">
          Oturum kontrol ediliyor...
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onLoginSuccess={setUser}
        onOpenKiosk={handleOpenKiosk}
      />
    );
  }

  const handleSchoolLogoUpdated = (schoolLogoDataUrl: string | null) => {
    setUser((prev) => (prev ? { ...prev, schoolLogoDataUrl } : prev));
  };

  return (
    <AppShell
      user={user}
      onLogout={handleLogout}
      onSchoolLogoUpdated={handleSchoolLogoUpdated}
    />
  );
}

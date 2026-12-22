import { useCallback, useEffect, useState } from "react";
import type { AuthUser } from "@farabi/shared";
import { AppShell } from "./components/AppShell";
import { KioskPage } from "./components/KioskPage";
import { LoginPage } from "./components/LoginPage";
import { TemporaryPasswordPage } from "./components/TemporaryPasswordPage";
import {
  isLogoutPending,
  logoutSession,
  onLogoutInOtherTab,
  onPasswordChangeRequired,
  onSessionEnded,
  restoreSession,
  type SessionEndReason,
} from "./lib/auth-client";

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

function writeKioskParamsToUrl(kiosk: KioskRouteState | null): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete("kiosk");
    url.searchParams.delete("shelf");
    if (kiosk) {
      url.searchParams.set("kiosk", kiosk.schoolCode);
      if (kiosk.shelf) url.searchParams.set("shelf", kiosk.shelf);
    }
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  } catch {
    // ignore history errors
  }
}

export function App() {
  const [initialKiosk] = useState(readKioskParamsFromUrl);
  const [kioskRoute, setKioskRoute] = useState<KioskRouteState | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [initializing, setInitializing] = useState(true);
  /** Set while the server has not confirmed a logout; `kiosk` is where the user was heading. */
  const [logoutFailure, setLogoutFailure] = useState<{
    kiosk: KioskRouteState | null;
  } | null>(null);
  const [sessionEndReason, setSessionEndReason] =
    useState<SessionEndReason | null>(null);
  const signedIn = user !== null;

  /**
   * The only way into the kiosk: it opens after the server confirms that no session is left.
   * If that fails the user lands on the login form with a warning.
   */
  const endSession = useCallback(async (kiosk: KioskRouteState | null) => {
    try {
      await logoutSession();
      setLogoutFailure(null);
      if (kiosk) {
        writeKioskParamsToUrl(kiosk);
        setKioskRoute(kiosk);
      }
    } catch {
      setLogoutFailure({ kiosk });
    } finally {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (initialKiosk) {
      void endSession(initialKiosk).then(() => {
        if (active) setInitializing(false);
      });
    } else {
      void restoreSession().then((restoredUser) => {
        if (!active) return;
        setUser(restoredUser);
        if (isLogoutPending()) setLogoutFailure({ kiosk: null });
        setInitializing(false);
      });
    }
    return () => {
      active = false;
    };
  }, [initialKiosk, endSession]);

  useEffect(() => onLogoutInOtherTab(() => setUser(null)), []);

  useEffect(() => {
    // Without a signed-in user a refused refresh is just a first visit.
    if (!signedIn) return;
    return onSessionEnded((reason) => {
      setSessionEndReason(reason);
      setUser(null);
    });
  }, [signedIn]);

  useEffect(
    () =>
      onPasswordChangeRequired(() =>
        setUser((prev) => prev && { ...prev, mustChangePassword: true }),
      ),
    [],
  );

  useEffect(() => {
    // The Back button can bring back a frozen page with a signed-in screen; load it afresh instead.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  const handleLoginSuccess = (loggedInUser: AuthUser) => {
    // A refused kiosk visit leaves its parameters behind; a reload must not end this new session.
    writeKioskParamsToUrl(null);
    setLogoutFailure(null);
    setSessionEndReason(null);
    setUser(loggedInUser);
  };

  const handleOpenKiosk = async (schoolCode: string, shelf?: string) => {
    const normalized = schoolCode.trim().toUpperCase();
    if (!normalized) return;
    await endSession({ schoolCode: normalized, shelf });
  };

  const handleExitKiosk = () => {
    writeKioskParamsToUrl(null);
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
        onLoginSuccess={handleLoginSuccess}
        onOpenKiosk={handleOpenKiosk}
        sessionEndReason={sessionEndReason}
        logoutFailure={
          logoutFailure && {
            blockedKiosk: logoutFailure.kiosk !== null,
            onRetry: () => endSession(logoutFailure.kiosk),
          }
        }
      />
    );
  }

  if (user.mustChangePassword) {
    return (
      <TemporaryPasswordPage
        user={user}
        onChanged={setUser}
        onLogout={() => endSession(null)}
      />
    );
  }

  const handleSchoolLogoUpdated = (schoolLogoDataUrl: string | null) => {
    setUser((prev) => (prev ? { ...prev, schoolLogoDataUrl } : prev));
  };

  return (
    <AppShell
      user={user}
      onLogout={() => endSession(null)}
      onOpenKiosk={handleOpenKiosk}
      onSchoolLogoUpdated={handleSchoolLogoUpdated}
    />
  );
}

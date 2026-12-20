import { useEffect, useState } from "react";
import type { AuthUser } from "@farabi/shared";
import { AppShell } from "./components/AppShell";
import { LoginPage } from "./components/LoginPage";
import { logoutSession, restoreSession } from "./lib/auth-client";

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [initializing, setInitializing] = useState(true);

  useEffect(() => {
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
  }, []);

  const handleLogout = async () => {
    await logoutSession();
    setUser(null);
  };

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
    return <LoginPage onLoginSuccess={setUser} />;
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

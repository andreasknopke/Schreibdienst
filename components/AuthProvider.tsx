"use client";
import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { 
  syncDbTokenFromIndexedDB, 
  extractAndSaveDbTokenFromUrl, 
  getDbToken, 
  hasValidDbToken,
  getDbTokenInfo,
  type DbTokenInfo 
} from '@/lib/dbToken';
import { USER_ACTIVITY_EVENT, AUTO_LOGOUT_SUPPRESS_EVENT, isAutoLogoutSuppressed } from '@/lib/userActivity';
import { clearLiveDictationDraft } from '@/lib/liveDictationDraft';

interface AuthContextType {
  isLoggedIn: boolean;
  username: string | null;
  password: string | null;
  isAdmin: boolean;
  canViewAllDictations: boolean;
  defaultMode: 'befund' | 'arztbrief';
  setDefaultMode: (value: 'befund' | 'arztbrief') => Promise<boolean>;
  login: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => void;
  changePassword: (currentPassword: string, newPassword: string) => Promise<{ success: boolean; error?: string }>;
  getAuthHeader: () => string;
  getDbTokenHeader: () => Record<string, string>;
  dbTokenInfo: DbTokenInfo | null;
  hasDbToken: boolean;
}

const AuthContext = createContext<AuthContextType | null>(null);

const AUTH_STORAGE_KEY = "schreibdienst_auth";
const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // Auto-Logout nach 30 Minuten Inaktivität

// Events, die als Nutzer-Aktivität gewertet werden
const ACTIVITY_EVENTS = [
  'mousedown',
  'mousemove',
  'keydown',
  'touchstart',
  'touchmove',
  'scroll',
  'wheel',
  'click',
  // Sprechen bzw. eine erkannte Äußerung ist die entscheidende Aktivität im
  // Diktatsystem – die Diktat-Pfade feuern dieses Event (lib/userActivity.ts).
  USER_ACTIVITY_EVENT,
] as const;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [canViewAllDictations, setCanViewAllDictations] = useState(false);
  const [defaultMode, setDefaultModeState] = useState<'befund' | 'arztbrief'>('befund');
  const [password, setPassword] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [dbTokenReady, setDbTokenReady] = useState(false);

  // DB-Token Synchronisierung beim App-Start
  useEffect(() => {
    const initDbToken = async () => {
      try {
        // Erst aus IndexedDB synchronisieren (für PWA)
        await syncDbTokenFromIndexedDB();
        // Dann aus URL extrahieren (falls vorhanden)
        extractAndSaveDbTokenFromUrl();
      } catch (e) {
        console.warn('[Auth] DB Token init error:', e);
      }
      setDbTokenReady(true);
    };
    initDbToken();
  }, []);

  // Beim Laden: Prüfe ob bereits eingeloggt
  useEffect(() => {
    const stored = localStorage.getItem(AUTH_STORAGE_KEY);
    if (stored) {
      try {
        const data = JSON.parse(stored);
        if (data.username) {
          setUsername(data.username);
          setIsAdmin(data.isAdmin || false);
          setCanViewAllDictations(data.canViewAllDictations || data.isAdmin || false);
          setDefaultModeState(data.defaultMode || 'befund');
          setPassword(data.password || null);
          setIsLoggedIn(true);
        }
      } catch {
        localStorage.removeItem(AUTH_STORAGE_KEY);
      }
    }
    setIsLoading(false);
  }, []);

  // Hilfsfunktion um DB-Token Header zu erstellen
  const getDbTokenHeader = (): Record<string, string> => {
    const token = getDbToken();
    if (token) {
      return { 'X-DB-Token': token };
    }
    return {};
  };

  const login = async (user: string, pass: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const response = await fetch('/api/auth', {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ username: user, password: pass }),
      });
      
      const data = await response.json();
      
      if (data.success) {
        setUsername(data.username);
        setIsAdmin(data.isAdmin || false);
        setCanViewAllDictations(data.canViewAllDictations || data.isAdmin || false);
        setDefaultModeState(data.defaultMode || 'befund');
        setPassword(pass);
        setIsLoggedIn(true);
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ 
          username: data.username, 
          isAdmin: data.isAdmin || false,
          canViewAllDictations: data.canViewAllDictations || data.isAdmin || false,
          defaultMode: data.defaultMode || 'befund',
          password: pass
        }));
        return { success: true };
      }
      
      return { success: false, error: data.error || "Anmeldung fehlgeschlagen" };
    } catch {
      return { success: false, error: "Verbindungsfehler" };
    }
  };

  const logout = () => {
    // Diktat-Entwurf im Arbeitsspeicher verwerfen – sonst könnte derselbe
    // Benutzer nach einem Auto-Logout (30 Min) den alten Patiententext
    // unerwartet wieder vorfinden.
    clearLiveDictationDraft();
    setUsername(null);
    setIsAdmin(false);
    setCanViewAllDictations(false);
    setDefaultModeState('befund');
    setPassword(null);
    setIsLoggedIn(false);
    localStorage.removeItem(AUTH_STORAGE_KEY);
  };

  // Auto-Logout nach 30 Minuten Inaktivität.
  // Im aktiven Ziel-App-Modus wird die automatische Abmeldung unterdrückt
  // (siehe lib/userActivity.ts), damit ein laufendes Diktat nicht beendet wird.
  const [autoLogoutSuppressed, setAutoLogoutSuppressedState] = useState(
    () => isAutoLogoutSuppressed()
  );

  useEffect(() => {
    const onSuppress = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      setAutoLogoutSuppressedState(Boolean(detail?.suppressed));
    };
    window.addEventListener(AUTO_LOGOUT_SUPPRESS_EVENT, onSuppress);
    return () => window.removeEventListener(AUTO_LOGOUT_SUPPRESS_EVENT, onSuppress);
  }, []);

  useEffect(() => {
    if (!isLoggedIn) return;
    if (autoLogoutSuppressed) return;

    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const resetTimer = () => {
      if (timeoutId) clearTimeout(timeoutId);
      timeoutId = setTimeout(() => {
        logout();
      }, INACTIVITY_TIMEOUT_MS);
    };

    ACTIVITY_EVENTS.forEach((event) =>
      window.addEventListener(event, resetTimer, { passive: true })
    );

    resetTimer();

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      ACTIVITY_EVENTS.forEach((event) =>
        window.removeEventListener(event, resetTimer)
      );
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn, autoLogoutSuppressed]);

  // Darstellung (Arztbrief/Befund) ändern und für den nächsten Login speichern
  const setDefaultMode = async (value: 'befund' | 'arztbrief'): Promise<boolean> => {
    const previous = defaultMode;
    setDefaultModeState(value);

    const writeLocal = (mode: 'befund' | 'arztbrief') => {
      const stored = localStorage.getItem(AUTH_STORAGE_KEY);
      if (!stored) return;
      try {
        const authData = JSON.parse(stored);
        authData.defaultMode = mode;
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authData));
      } catch { /* ignore */ }
    };
    writeLocal(value);

    // Root hat keinen Datenbank-Eintrag – dort bleibt es bei der lokalen Speicherung.
    if (username && username.toLowerCase() !== 'root') {
      try {
        const response = await fetch('/api/users/settings', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': getAuthHeader(),
            ...getDbTokenHeader()
          },
          body: JSON.stringify({ defaultMode: value })
        });
        const data = await response.json();
        if (!response.ok || !data.success) {
          setDefaultModeState(previous);
          writeLocal(previous);
          return false;
        }
      } catch {
        setDefaultModeState(previous);
        writeLocal(previous);
        return false;
      }
    }

    return true;
  };

  const getAuthHeader = (): string => {
    if (username && password) {
      return 'Basic ' + btoa(String.fromCharCode(...new TextEncoder().encode(`${username}:${password}`)));
    }
    return '';
  };

  const changePassword = async (currentPassword: string, newPassword: string): Promise<{ success: boolean; error?: string }> => {
    try {
      const response = await fetch('/api/users/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': getAuthHeader(),
          ...getDbTokenHeader()
        },
        body: JSON.stringify({ currentPassword, newPassword }),
      });

      const data = await response.json();

      if (data.success) {
        // Gespeichertes Passwort aktualisieren, damit nachfolgende Anfragen
        // weiterhin mit den neuen Zugangsdaten funktionieren.
        setPassword(newPassword);
        const stored = localStorage.getItem(AUTH_STORAGE_KEY);
        if (stored) {
          try {
            const authData = JSON.parse(stored);
            authData.password = newPassword;
            localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authData));
          } catch { /* ignore */ }
        }
        return { success: true };
      }

      return { success: false, error: data.error || 'Passwort konnte nicht geändert werden' };
    } catch {
      return { success: false, error: 'Verbindungsfehler' };
    }
  };

  if (isLoading || !dbTokenReady) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <AuthContext.Provider value={{ 
      isLoggedIn, 
      username,
      password,
      isAdmin, 
      canViewAllDictations, 
      defaultMode,
      setDefaultMode,
      login, 
      logout,
      changePassword,
      getAuthHeader,
      getDbTokenHeader,
      dbTokenInfo: getDbTokenInfo(),
      hasDbToken: hasValidDbToken()
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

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
import { USER_ACTIVITY_EVENT } from '@/lib/userActivity';

interface AuthContextType {
  isLoggedIn: boolean;
  username: string | null;
  password: string | null;
  isAdmin: boolean;
  canViewAllDictations: boolean;
  autoCorrect: boolean;
  defaultMode: 'befund' | 'arztbrief';
  setAutoCorrect: (value: boolean) => Promise<boolean>;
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
const AUTO_CORRECT_KEY = "schreibdienst_autocorrect"; // Separate storage for autoCorrect per user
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
  const [autoCorrect, setAutoCorrectState] = useState(true);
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
          setAutoCorrectState(data.autoCorrect !== false);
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
        // Check for locally saved autoCorrect setting for this user
        const localAutoCorrectKey = `${AUTO_CORRECT_KEY}_${data.username?.toLowerCase()}`;
        const localAutoCorrect = localStorage.getItem(localAutoCorrectKey);
        const effectiveAutoCorrect = localAutoCorrect !== null 
          ? localAutoCorrect === 'true' 
          : data.autoCorrect !== false;
        
        setUsername(data.username);
        setIsAdmin(data.isAdmin || false);
        setCanViewAllDictations(data.canViewAllDictations || data.isAdmin || false);
        setAutoCorrectState(effectiveAutoCorrect);
        setDefaultModeState(data.defaultMode || 'befund');
        setPassword(pass);
        setIsLoggedIn(true);
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ 
          username: data.username, 
          isAdmin: data.isAdmin || false,
          canViewAllDictations: data.canViewAllDictations || data.isAdmin || false,
          autoCorrect: effectiveAutoCorrect,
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
    setUsername(null);
    setIsAdmin(false);
    setCanViewAllDictations(false);
    setAutoCorrectState(true);
    setDefaultModeState('befund');
    setPassword(null);
    setIsLoggedIn(false);
    localStorage.removeItem(AUTH_STORAGE_KEY);
  };

  // Auto-Logout nach 30 Minuten Inaktivität
  useEffect(() => {
    if (!isLoggedIn) return;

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
  }, [isLoggedIn]);

  // Funktion um autoCorrect-Einstellung zu ändern und zu speichern
  const setAutoCorrect = async (value: boolean): Promise<boolean> => {
    // Always save locally first (per-user key)
    if (username) {
      const localAutoCorrectKey = `${AUTO_CORRECT_KEY}_${username.toLowerCase()}`;
      localStorage.setItem(localAutoCorrectKey, String(value));
    }
    setAutoCorrectState(value);
    
    // Update auth storage
    const stored = localStorage.getItem(AUTH_STORAGE_KEY);
    if (stored) {
      try {
        const authData = JSON.parse(stored);
        authData.autoCorrect = value;
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authData));
      } catch { /* ignore */ }
    }
    
    // Also try to save to database (best effort, for non-root users)
    if (username?.toLowerCase() !== 'root') {
      try {
        await fetch('/api/users/settings', {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': getAuthHeader(),
            ...getDbTokenHeader()
          },
          body: JSON.stringify({ autoCorrect: value })
        });
      } catch { /* ignore DB errors, local save is already done */ }
    }
    
    return true;
  };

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
      autoCorrect,
      defaultMode,
      setAutoCorrect,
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

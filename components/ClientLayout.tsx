"use client";
import React, { ReactNode, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { AuthProvider, useAuth } from '@/components/AuthProvider';
import ThemeToggle from '@/components/ThemeToggle';
import VoiceAgentButton from '@/components/VoiceAgentButton';
import UserMenu from '@/components/UserMenu';
import LoginForm from '@/components/LoginForm';
import { MicrophoneProvider } from '@/lib/MicrophoneContext';
import MicrophoneSelector from '@/components/MicrophoneSelector';
import { startHidMediaControls, stopHidMediaControls } from '@/lib/hidMediaControls';
import { applyBracketColorsToDocument } from '@/lib/bracketColors';

const LIVE_EDITOR_WIDTH_CHANGED_EVENT = 'schreibdienst:live-editor-width-changed';
const LIVE_EDITOR_WIDTH_STORAGE_KEY = 'schreibdienst:live-editor-width';

type LiveEditorWidth = 'small' | 'a4' | 'full';

// Rechtliche Seiten, die auch ohne Anmeldung erreichbar sein müssen.
const PUBLIC_LEGAL_PAGES = ['/impressum', '/datenschutz'];

function getLiveEditorWidthClass(width: LiveEditorWidth): string {
  switch (width) {
    case 'full':
      return 'w-full';
    case 'a4':
      return 'max-w-5xl';
    case 'small':
    default:
      return 'max-w-2xl';
  }
}

function Footer() {
  const pathname = usePathname();
  const linkClass = (href: string) =>
    pathname === href
      ? 'text-blue-600 dark:text-blue-400'
      : 'hover:text-gray-900 dark:hover:text-gray-200';
  return (
    <footer className="mt-auto border-t bg-white/80 dark:bg-zinc-900/80">
      <div className="max-w-2xl mx-auto px-3 py-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
        <span>© {new Date().getFullYear()} Klinikum Südstadt Rostock</span>
        <Link href="/impressum" className={linkClass('/impressum')}>
          Impressum
        </Link>
        <Link href="/datenschutz" className={linkClass('/datenschutz')}>
          Datenschutz
        </Link>
      </div>
    </footer>
  );
}

function LayoutContent({ children }: { children: ReactNode }) {
  const { isLoggedIn, canViewAllDictations, username, isAdmin } = useAuth();
  const pathname = usePathname();
  const isRoot = (username || '').toLowerCase() === 'root';
  const [liveEditorWidth, setLiveEditorWidth] = React.useState<LiveEditorWidth>('small');

  // Gewählte Klammer-Farben beim initialen Laden anwenden
  useEffect(() => {
    applyBracketColorsToDocument();
  }, []);

  useEffect(() => {
    if (pathname !== '/') {
      return;
    }

    const readSetting = () => {
      try {
        const saved = window.localStorage.getItem(LIVE_EDITOR_WIDTH_STORAGE_KEY);
        if (saved === 'small' || saved === 'a4' || saved === 'full') {
          setLiveEditorWidth(saved);
          return;
        }
      } catch {
        // localStorage nicht verfügbar
      }

      setLiveEditorWidth('small');
    };

    readSetting();
    window.addEventListener(LIVE_EDITOR_WIDTH_CHANGED_EVENT, readSetting);
    return () => window.removeEventListener(LIVE_EDITOR_WIDTH_CHANGED_EVENT, readSetting);
  }, [pathname]);

  const pageWidthClass = pathname === '/'
    ? getLiveEditorWidthClass(liveEditorWidth)
    : pathname === '/offline' || pathname === '/stats' || pathname === '/training'
      ? 'w-full'
      : 'max-w-2xl';

  if (!isLoggedIn) {
    return (
      <>
        <header className="border-b bg-white/80 backdrop-blur supports-[backdrop-filter]:bg-white/60 dark:bg-zinc-900/80 sticky top-0 z-40">
          <div className="max-w-2xl mx-auto px-3 py-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="h-7 w-7 rounded-lg bg-[rgb(var(--primary-600))] flex items-center justify-center">
                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="white">
                  <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z"/>
                  <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"/>
                </svg>
              </div>
              <h1 className="text-base font-semibold">Schreibdienst</h1>
            </div>
            <nav className="flex items-center gap-2 text-sm text-gray-600">
              <ThemeToggle />
            </nav>
          </div>
        </header>
        <main className="max-w-2xl mx-auto px-3 py-4">
          {PUBLIC_LEGAL_PAGES.includes(pathname) ? children : <LoginForm />}
        </main>
        <Footer />
      </>
    );
  }

  return (
    <>
      <header className="border-b bg-white/80 backdrop-blur supports-[backdrop-filter]:bg-white/60 dark:bg-zinc-900/80 sticky top-0 z-40">
        <div className={`${pageWidthClass} mx-auto px-3 py-2 flex items-center justify-between`}>
          <div className="flex items-center gap-2 min-w-0">
            <div className="h-7 w-7 rounded-lg bg-[rgb(var(--primary-600))] flex items-center justify-center">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="white">
                <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z"/>
                <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"/>
              </svg>
            </div>
            <div className="min-w-0 leading-tight">
              <h1 className="text-base font-semibold">Schreibdienst</h1>
              <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                {username}
                {isAdmin && <span className="ml-1 text-blue-600 dark:text-blue-400">(Admin)</span>}
              </p>
            </div>
          </div>
          <nav className="flex flex-1 min-w-0 items-center justify-end gap-2 text-sm text-gray-600">
            <UserMenu />
            <VoiceAgentButton />
            <MicrophoneSelector />
            <ThemeToggle />
          </nav>
        </div>
        {/* Mode Navigation Tabs */}
        <div className={`${pageWidthClass} mx-auto px-3 pb-2`}>
          <div className="flex gap-1 bg-gray-100 dark:bg-gray-800 rounded-lg p-1">
            <Link
              href="/"
              className={`flex-1 py-1.5 px-3 text-center text-sm font-medium rounded-md transition-all ${
                pathname === '/'
                  ? 'bg-white dark:bg-gray-700 shadow-sm text-blue-600 dark:text-blue-400'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
              }`}
            >
              🎤 Live-Diktat
            </Link>
            <Link
              href="/offline"
              className={`flex-1 py-1.5 px-3 text-center text-sm font-medium rounded-md transition-all ${
                pathname === '/offline'
                  ? 'bg-white dark:bg-gray-700 shadow-sm text-blue-600 dark:text-blue-400'
                  : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
              }`}
            >
              📁 Offline-Diktat
            </Link>
            {canViewAllDictations && (
              <Link
                href="/stats"
                className={`flex-1 py-1.5 px-3 text-center text-sm font-medium rounded-md transition-all ${
                  pathname === '/stats'
                    ? 'bg-white dark:bg-gray-700 shadow-sm text-blue-600 dark:text-blue-400'
                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                }`}
              >
                📊 Stats
              </Link>
            )}
            {isRoot && (
              <Link
                href="/training"
                className={`flex-1 py-1.5 px-3 text-center text-sm font-medium rounded-md transition-all ${
                  pathname === '/training'
                    ? 'bg-white dark:bg-gray-700 shadow-sm text-blue-600 dark:text-blue-400'
                    : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
                }`}
              >
                🎓 Training
              </Link>
            )}
          </div>
        </div>
      </header>
      <main className={`${pageWidthClass} mx-auto px-3 py-4`}>{children}</main>
      <Footer />
    </>
  );
}

export default function ClientLayout({ children }: { children: ReactNode }) {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_ENABLE_HID_MEDIA_CONTROLS === 'false') {
      return;
    }

    startHidMediaControls();

    return () => {
      stopHidMediaControls();
    };
  }, []);

  return (
    <AuthProvider>
      <MicrophoneProvider>
        <LayoutContent>{children}</LayoutContent>
      </MicrophoneProvider>
    </AuthProvider>
  );
}

"use client";
import React, { ReactNode, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { AuthProvider, useAuth } from '@/components/AuthProvider';
import ThemeToggle from '@/components/ThemeToggle';
import VoiceAgentButton from '@/components/VoiceAgentButton';
import UserMenu from '@/components/UserMenu';
import LoginForm from '@/components/LoginForm';
import SidebarNav from '@/components/SidebarNav';
import AdminConsole from '@/components/AdminConsole';
import { MicrophoneProvider } from '@/lib/MicrophoneContext';
import { startHidMediaControls, stopHidMediaControls } from '@/lib/hidMediaControls';
import { applyBracketColorsToDocument } from '@/lib/bracketColors';

// Rechtliche Seiten, die auch ohne Anmeldung erreichbar sein müssen.
const PUBLIC_LEGAL_PAGES = ['/impressum', '/datenschutz'];

function Footer() {
  const pathname = usePathname();
  const linkClass = (href: string) =>
    pathname === href
      ? 'text-blue-600 dark:text-blue-400'
      : 'hover:text-gray-900 dark:hover:text-gray-200';
  return (
    <footer className="mt-auto shrink-0 border-t bg-white/80 dark:bg-zinc-900/80">
      <div className="px-3 py-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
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
  const { isLoggedIn } = useAuth();
  const pathname = usePathname();

  // Gewählte Klammer-Farben beim initialen Laden anwenden
  useEffect(() => {
    applyBracketColorsToDocument();
  }, []);

  const pageWidthClass = pathname === '/' || pathname === '/offline' || pathname === '/stats' || pathname === '/training'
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
    <div className="flex h-screen flex-col overflow-hidden">
      <header className="z-40 shrink-0 border-b bg-white/80 backdrop-blur supports-[backdrop-filter]:bg-white/60 dark:bg-zinc-900/80">
        <div className="flex items-center justify-between gap-2 px-4 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <div className="h-7 w-7 shrink-0 rounded-lg bg-[rgb(var(--primary-600))] flex items-center justify-center">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="white">
                <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z"/>
                <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z"/>
              </svg>
            </div>
            <h1 className="truncate text-base font-semibold">Schreibdienst</h1>
          </div>
          <nav className="flex min-w-0 flex-1 items-center justify-end gap-2 text-sm text-gray-600">
            <UserMenu />
            <VoiceAgentButton />
            <ThemeToggle />
          </nav>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <SidebarNav pathname={pathname} />
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          <main className="flex-1 overflow-y-auto">
            {pathname === '/' ? (
              <div className="flex items-start gap-4 px-3 py-4">
                <div className={`${pageWidthClass} mx-auto min-w-0 flex-1`}>{children}</div>
                {/* Breite/Höhe steuert RightToolsPanel selbst (einklappbar).
                    Bewusst NICHT `hidden xl:block`: bei schmalem Sichtfeld
                    klappt die Leiste auf ihre Icon-Spalte ein, statt ganz zu
                    verschwinden. */}
                <aside
                  id="ki-tools-panel-slot"
                  className="sticky top-4 shrink-0"
                />
              </div>
            ) : (
              <div className={`${pageWidthClass} mx-auto px-3 py-4`}>{children}</div>
            )}
          </main>
          {/* Admin-Konsole: unterhalb des Inhalts (und damit unter der
              Exportieren-Leiste), oberhalb des Footers – sichtbar auf jeder
              Seite und in jeder zentralen Ansicht. */}
          <AdminConsole />
        </div>
      </div>
      {/* Footer: bewusst außerhalb der Sidebar-Inhalts-Spalte, damit er über
          die volle Fensterbreite von ganz links nach ganz rechts läuft. */}
      <Footer />
    </div>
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

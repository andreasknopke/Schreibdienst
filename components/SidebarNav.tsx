"use client";
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from './AuthProvider';

const OPEN_PANEL_STORAGE_KEY = 'schreibdienst:open-panel';
export const OPEN_PANEL_NOW_EVENT = 'schreibdienst:open-panel-now';
export const OPEN_DICTIONARY_EVENT = 'schreibdienst:open-dictionary';
export const OPEN_SETTINGS_MENU_EVENT = 'schreibdienst:open-settings-menu';

function iconProps() {
  return {
    xmlns: 'http://www.w3.org/2000/svg',
    width: 18,
    height: 18,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
}

function MicIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
      <path d="M19 11a7 7 0 0 1-14 0" />
      <line x1="12" y1="18" x2="12" y2="22" />
      <line x1="8" y1="22" x2="16" y2="22" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
    </svg>
  );
}

function SparkleIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />
    </svg>
  );
}

function BookIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
      <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
    </svg>
  );
}

function ChartIcon() {
  return (
    <svg {...iconProps()}>
      <line x1="12" y1="20" x2="12" y2="10" />
      <line x1="18" y1="20" x2="18" y2="4" />
      <line x1="6" y1="20" x2="6" y2="16" />
    </svg>
  );
}

function GraduationIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M22 10 12 5 2 10l10 5 10-5z" />
      <path d="M6 12v5c0 1.1 2.7 2 6 2s6-.9 6-2v-5" />
    </svg>
  );
}

function GearIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** Setzt den gewünschten Panel-Flag und öffnet ihn sofort (falls schon auf "/") oder nach der Navigation. */
function openHomePanel(router: ReturnType<typeof useRouter>, pathname: string, panel: 'templates' | 'ki-assistent') {
  try {
    window.sessionStorage.setItem(OPEN_PANEL_STORAGE_KEY, panel);
  } catch {
    // sessionStorage nicht verfügbar
  }
  if (pathname === '/') {
    window.dispatchEvent(new Event(OPEN_PANEL_NOW_EVENT));
  } else {
    router.push('/');
  }
}

interface SidebarNavProps {
  pathname: string;
}

export default function SidebarNav({ pathname }: SidebarNavProps) {
  const { username, isAdmin, canViewAllDictations } = useAuth();
  const router = useRouter();
  const isRoot = (username || '').toLowerCase() === 'root';

  const linkItemClass = (active: boolean) =>
    `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
      active
        ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400'
        : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200'
    }`;

  return (
    <aside className="hidden h-full w-[220px] shrink-0 flex-col border-r bg-white dark:bg-zinc-900 md:flex">
      <div className="flex items-center gap-2 px-4 py-4">
        <div className="h-7 w-7 rounded-lg bg-[rgb(var(--primary-600))] flex items-center justify-center">
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="white">
            <path d="M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 3z" />
            <path d="M17 11c0 2.76-2.24 5-5 5s-5-2.24-5-5H5c0 3.53 2.61 6.43 6 6.92V21h2v-3.08c3.39-.49 6-3.39 6-6.92h-2z" />
          </svg>
        </div>
        <h1 className="text-base font-semibold">Schreibdienst</h1>
      </div>

      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-2">
        <Link href="/" className={linkItemClass(pathname === '/')}>
          <MicIcon />
          Diktat
        </Link>
        <Link href="/offline" className={linkItemClass(pathname === '/offline')}>
          <FolderIcon />
          Offline-Diktat
        </Link>
        <button
          type="button"
          onClick={() => openHomePanel(router, pathname, 'templates')}
          className={linkItemClass(false)}
        >
          <FileIcon />
          Vorlagen
        </button>
        <button
          type="button"
          onClick={() => openHomePanel(router, pathname, 'ki-assistent')}
          className={linkItemClass(false)}
        >
          <SparkleIcon />
          KI-Assistent
        </button>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event(OPEN_DICTIONARY_EVENT))}
          className={linkItemClass(false)}
        >
          <BookIcon />
          Wörterbuch
        </button>
        {canViewAllDictations && (
          <Link href="/stats" className={linkItemClass(pathname === '/stats')}>
            <ChartIcon />
            Statistik
          </Link>
        )}
        {isRoot && (
          <Link href="/training" className={linkItemClass(pathname === '/training')}>
            <GraduationIcon />
            Training
          </Link>
        )}
      </nav>

      <div className="border-t px-3 py-3 space-y-1">
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event(OPEN_SETTINGS_MENU_EVENT))}
          className={linkItemClass(false)}
        >
          <GearIcon />
          Einstellungen
        </button>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event(OPEN_SETTINGS_MENU_EVENT))}
          className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left hover:bg-gray-100 dark:hover:bg-gray-800"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-200 text-xs font-semibold text-gray-700 dark:bg-gray-700 dark:text-gray-200">
            {(username || '?').slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-gray-700 dark:text-gray-300">
            {username}
            {isAdmin && <span className="ml-1 text-blue-600 dark:text-blue-400">(Admin)</span>}
          </span>
        </button>
      </div>
    </aside>
  );
}

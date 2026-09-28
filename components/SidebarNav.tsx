"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from './AuthProvider';

const OPEN_PANEL_STORAGE_KEY = 'schreibdienst:open-panel';
export const OPEN_PANEL_NOW_EVENT = 'schreibdienst:open-panel-now';
export const OPEN_PASSWORD_DIALOG_EVENT = 'schreibdienst:open-password-dialog';
export const OPEN_BUG_REPORT_EVENT = 'schreibdienst:open-bug-report';
/** Wird vom Dashboard gefeuert, wenn die mittlere Ansicht gewechselt hat. */
export const CENTRAL_VIEW_CHANGED_EVENT = 'schreibdienst:central-view-changed';

/** Welche Ansicht die Mitte des Dashboards zeigt. */
export type CentralView =
  | 'diktat'
  | 'templates'
  | 'dictionary'
  | 'help'
  | 'updates'
  | 'users'
  | 'groups'
  | 'standardDict'
  | 'systemSettings'
  | 'settings'
  | 'formatting'
  | 'prompts';

// --- Seitenleiste: Breite und Einklappen ---------------------------------
/** Breite im eingeklappten Zustand (nur Icons). */
const COLLAPSED_WIDTH = 56;
/** Grenzen für die per Ziehen einstellbare Breite. */
const MIN_WIDTH = 150;
const MAX_WIDTH = 420;
/** Erst ab dieser Mausbewegung gilt es als Ziehen (sonst als Klick). */
const DRAG_THRESHOLD = 4;
const WIDTH_STORAGE_KEY = 'schreibdienst:sidebar-width';
const COLLAPSED_STORAGE_KEY = 'schreibdienst:sidebar-collapsed';
/** Obergrenze für den Verlauf der zuletzt genutzten Ansichten. */
const MAX_VIEW_HISTORY = 30;

function clampWidth(value: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(value)));
}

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

function PromptIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M21 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2z" />
      <line x1="8" y1="9" x2="16" y2="9" />
      <line x1="8" y1="13" x2="13" y2="13" />
    </svg>
  );
}

function HelpIcon() {
  return (
    <svg {...iconProps()}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.1 9a3 3 0 1 1 4.2 2.7c-.8.5-1.3 1.1-1.3 2.1v.2" />
      <line x1="12" y1="17.5" x2="12" y2="17.5" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function UsersIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function UserIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function LibraryIcon() {
  return (
    <svg {...iconProps()}>
      <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H20v20H6.5a2.5 2.5 0 0 1 0-5H20" />
      <path d="M12 13V7" />
      <path d="M15 10l-3-3-3 3" />
    </svg>
  );
}

function ArrowLeftIcon() {
  return (
    <svg {...iconProps()} width={16} height={16}>
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  );
}

function ArrowRightIcon() {
  return (
    <svg {...iconProps()} width={16} height={16}>
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </svg>
  );
}

/** Merkt die gewünschte mittlere Ansicht und öffnet sie sofort (falls schon auf "/") oder nach der Navigation. */
function openHomePanel(router: ReturnType<typeof useRouter>, pathname: string, view: CentralView) {
  try {
    window.sessionStorage.setItem(OPEN_PANEL_STORAGE_KEY, view);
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
  // Aktive mittlere Ansicht — wird vom Dashboard per Event gemeldet, damit
  // der zur Ansicht passende Eintrag hervorgehoben wird.
  const [centralView, setCentralView] = useState<CentralView>('diktat');

  // Verlauf der zuletzt genutzten Ansichten (Tabs), damit der Nutzer wie im
  // Browser vor- und zurückspringen kann. Der Verlauf lebt bewusst hier in der
  // Seitenleiste, weil sie – anders als die Startseite – beim Routenwechsel
  // nicht neu aufgebaut wird.
  const viewHistoryRef = useRef<CentralView[]>(['diktat']);
  const viewHistoryIndexRef = useRef(0);
  const centralViewRef = useRef<CentralView>('diktat');
  // Ansicht, die durch „Zurück"/„Vor" angesteuert wurde – sie darf den Verlauf
  // nicht erneut erweitern.
  const pendingHistoryViewRef = useRef<CentralView | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);

  const updateHistoryFlags = useCallback(() => {
    setCanGoBack(viewHistoryIndexRef.current > 0);
    setCanGoForward(viewHistoryIndexRef.current < viewHistoryRef.current.length - 1);
  }, []);

  useEffect(() => {
    const handleViewChanged = (event: Event) => {
      const view = (event as CustomEvent<{ view?: CentralView }>).detail?.view ?? 'diktat';
      centralViewRef.current = view;
      setCentralView(view);

      if (pendingHistoryViewRef.current === view) {
        // Kam von „Zurück"/„Vor" – Verlauf bleibt unverändert.
        pendingHistoryViewRef.current = null;
      } else {
        pendingHistoryViewRef.current = null;
        // Alles nach der aktuellen Position verwerfen, dann anhängen.
        const history = viewHistoryRef.current.slice(0, viewHistoryIndexRef.current + 1);
        if (history[history.length - 1] !== view) {
          history.push(view);
          if (history.length > MAX_VIEW_HISTORY) {
            history.splice(0, history.length - MAX_VIEW_HISTORY);
          }
          viewHistoryRef.current = history;
        }
        viewHistoryIndexRef.current = viewHistoryRef.current.length - 1;
      }

      updateHistoryFlags();
    };
    window.addEventListener(CENTRAL_VIEW_CHANGED_EVENT, handleViewChanged);
    return () => window.removeEventListener(CENTRAL_VIEW_CHANGED_EVENT, handleViewChanged);
  }, [updateHistoryFlags]);

  const jumpInHistory = (delta: number) => {
    const nextIndex = viewHistoryIndexRef.current + delta;
    if (nextIndex < 0 || nextIndex >= viewHistoryRef.current.length) return;
    viewHistoryIndexRef.current = nextIndex;
    updateHistoryFlags();

    const view = viewHistoryRef.current[nextIndex];
    if (view === centralViewRef.current) return;
    pendingHistoryViewRef.current = view;
    openHomePanel(router, pathname, view);
  };

  // "Diktat" ist bereits die Route "/", daher reicht ein Klick, um aus einer
  // offenen Vorlagen-/Wörterbuch-Ansicht zurück zum Diktat zu wechseln.
  const showDictation = () => {
    try {
      window.sessionStorage.setItem(OPEN_PANEL_STORAGE_KEY, 'diktat');
    } catch {
      // sessionStorage nicht verfügbar
    }
    if (pathname === '/') {
      window.dispatchEvent(new Event(OPEN_PANEL_NOW_EVENT));
    }
  };

  // Breite/Einklappen merken. Die Werte werden erst nach dem Mount geladen,
  // damit Server- und Client-Markup identisch bleiben (kein Hydration-Fehler).
  // Geschrieben wird bewusst nur in den Interaktions-Handlern (nicht in
  // Effekten), sonst überschreibt ein erneuter Mount-Durchlauf den Wert.
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(220);
  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{ startX: number; startWidth: number; moved: boolean } | null>(null);
  const collapsedRef = useRef(false);
  const widthRef = useRef(220);

  const persist = (values: { collapsed?: boolean; width?: number }) => {
    try {
      if (values.collapsed !== undefined) {
        window.localStorage.setItem(COLLAPSED_STORAGE_KEY, values.collapsed ? '1' : '0');
      }
      if (values.width !== undefined) {
        window.localStorage.setItem(WIDTH_STORAGE_KEY, String(values.width));
      }
    } catch {
      // localStorage nicht verfügbar
    }
  };

  useEffect(() => {
    try {
      const storedWidth = Number(window.localStorage.getItem(WIDTH_STORAGE_KEY));
      if (Number.isFinite(storedWidth) && storedWidth > 0) {
        const nextWidth = clampWidth(storedWidth);
        widthRef.current = nextWidth;
        setWidth(nextWidth);
      }
      if (window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1') {
        collapsedRef.current = true;
        setCollapsed(true);
      }
    } catch {
      // localStorage nicht verfügbar
    }
  }, []);

  const applyWidth = (next: number, persistNow = false) => {
    const clamped = clampWidth(next);
    widthRef.current = clamped;
    setWidth(clamped);
    if (persistNow) persist({ width: clamped });
  };

  const toggleCollapsed = () => {
    const next = !collapsedRef.current;
    collapsedRef.current = next;
    setCollapsed(next);
    persist({ collapsed: next });
  };

  // Während des Ziehens darf nichts markiert werden und der Cursor muss
  // überall der Spalten-Cursor bleiben.
  useEffect(() => {
    if (!dragging) return;
    const previousCursor = document.body.style.cursor;
    const previousUserSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    };
  }, [dragging]);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStateRef.current = {
      startX: event.clientX,
      startWidth: collapsedRef.current ? COLLAPSED_WIDTH : widthRef.current,
      moved: false,
    };
    setDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    if (!state) return;
    const deltaX = event.clientX - state.startX;
    // Solange die Maus kaum wandert, bleibt es ein Klick (ein-/ausklappen).
    if (!state.moved && Math.abs(deltaX) < DRAG_THRESHOLD) return;
    state.moved = true;
    if (collapsedRef.current) {
      collapsedRef.current = false;
      setCollapsed(false);
      persist({ collapsed: false });
    }
    applyWidth(state.startWidth + deltaX);
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const state = dragStateRef.current;
    dragStateRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!state) return;
    if (state.moved) {
      persist({ width: widthRef.current });
    } else {
      // Ohne nennenswerte Bewegung war es ein Klick → ein-/ausklappen.
      toggleCollapsed();
    }
  };

  // Bei Abbruch (z. B. Touch-Geste) nur zurücksetzen, nicht umschalten.
  const cancelDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    dragStateRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleHandleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      toggleCollapsed();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (collapsedRef.current) {
        collapsedRef.current = false;
        setCollapsed(false);
        persist({ collapsed: false });
        return;
      }
      applyWidth(widthRef.current + (event.key === 'ArrowLeft' ? -16 : 16), true);
    }
  };

  const linkItemClass = (active: boolean) =>
    `flex items-center rounded-lg text-sm font-medium transition-colors ${
      collapsed ? 'justify-center px-2 py-2' : 'gap-3 px-3 py-2'
    } ${
      active
        ? 'bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400'
        : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200'
    }`;

  const historyButtonClass = (enabled: boolean) =>
    `flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gray-200 text-gray-600 transition-colors dark:border-gray-700 dark:text-gray-400 ${
      enabled
        ? 'hover:bg-gray-100 hover:text-gray-900 dark:hover:bg-gray-800 dark:hover:text-gray-200'
        : 'cursor-not-allowed opacity-40'
    }`;

  return (
    <aside
      style={{ width: collapsed ? COLLAPSED_WIDTH : width }}
      className={`relative hidden h-full shrink-0 flex-col border-r bg-white dark:bg-zinc-900 md:flex ${
        dragging ? '' : 'transition-[width] duration-200'
      }`}
    >
      {/* Griffleiste: Klick klappt ein/aus, Ziehen stellt die Breite ein. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Seitenleiste: Klicken zum Ein-/Ausklappen, ziehen zum Anpassen der Breite"
        aria-valuenow={collapsed ? COLLAPSED_WIDTH : width}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        tabIndex={0}
        title="Klicken: ein-/ausklappen · Ziehen: Breite anpassen"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={cancelDrag}
        onKeyDown={handleHandleKeyDown}
        className="group absolute right-0 top-0 z-20 flex h-full w-2.5 translate-x-1/2 cursor-col-resize touch-none select-none items-center justify-center focus-visible:ring-2 focus-visible:ring-[rgb(var(--ring))]"
      >
        <span
          className={`h-16 w-1 rounded-full transition-colors ${
            dragging
              ? 'bg-blue-500 dark:bg-blue-400'
              : 'bg-gray-300 group-hover:bg-blue-400 dark:bg-gray-600 dark:group-hover:bg-blue-400'
          }`}
        />
        {dragging && (
          <span className="pointer-events-none absolute left-full top-1/2 ml-2 -translate-y-1/2 whitespace-nowrap rounded bg-gray-900/90 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white">
            {width} px
          </span>
        )}
      </div>

      {/* Vor/Zurück durch die zuletzt genutzten Tabs. */}
      <div className={`flex items-center gap-1 border-b border-gray-200 py-2 dark:border-gray-700 ${collapsed ? 'flex-col px-2' : 'px-3'}`}>
        <button
          type="button"
          onClick={() => jumpInHistory(-1)}
          disabled={!canGoBack}
          className={historyButtonClass(canGoBack)}
          title="Zurück"
          aria-label="Zurück"
        >
          <ArrowLeftIcon />
        </button>
        <button
          type="button"
          onClick={() => jumpInHistory(1)}
          disabled={!canGoForward}
          className={historyButtonClass(canGoForward)}
          title="Vor"
          aria-label="Vor"
        >
          <ArrowRightIcon />
        </button>
      </div>

      <nav className={`flex flex-1 flex-col gap-1 overflow-y-auto py-4 ${collapsed ? 'px-2' : 'px-3'}`}>
        <Link
          href="/"
          onClick={showDictation}
          className={linkItemClass(pathname === '/' && centralView === 'diktat')}
          title={collapsed ? 'Diktat' : undefined}
        >
          <MicIcon />
          {!collapsed && <span className="truncate">Diktat</span>}
        </Link>
        <Link
          href="/offline"
          className={linkItemClass(pathname === '/offline')}
          title={collapsed ? 'Offline-Diktat' : undefined}
        >
          <FolderIcon />
          {!collapsed && <span className="truncate">Offline-Diktat</span>}
        </Link>
        <button
          type="button"
          onClick={() => openHomePanel(router, pathname, 'templates')}
          className={linkItemClass(pathname === '/' && centralView === 'templates')}
          title={collapsed ? 'Vorlagen bearbeiten' : undefined}
        >
          <FileIcon />
          {!collapsed && <span className="truncate">Vorlagen bearbeiten</span>}
        </button>
        <button
          type="button"
          onClick={() => openHomePanel(router, pathname, 'dictionary')}
          className={linkItemClass(pathname === '/' && centralView === 'dictionary')}
          title={collapsed ? 'Wörterbuch' : undefined}
        >
          <BookIcon />
          {!collapsed && <span className="truncate">Wörterbuch</span>}
        </button>

        {/* Admin-Bereich: nur sichtbar für Admins bzw. Nutzer mit Einsicht in
            alle Diktate (Sekretariat sieht nur die Statistik). */}
        {(isAdmin || canViewAllDictations) && (
          <>
            {collapsed ? (
              <div className="my-2 border-t border-gray-200 dark:border-gray-700" aria-hidden="true" />
            ) : (
              <div className="px-3 pb-0.5 pt-3 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                Admin
              </div>
            )}
            {canViewAllDictations && (
              <Link
                href="/stats"
                className={linkItemClass(pathname === '/stats')}
                title={collapsed ? 'Statistik' : undefined}
              >
                <ChartIcon />
                {!collapsed && <span className="truncate">Statistik</span>}
              </Link>
            )}
            {isAdmin && (
              <Link
                href="/training"
                className={linkItemClass(pathname === '/training')}
                title={collapsed ? 'Training' : undefined}
              >
                <GraduationIcon />
                {!collapsed && <span className="truncate">Training</span>}
              </Link>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => openHomePanel(router, pathname, 'users')}
                className={linkItemClass(pathname === '/' && centralView === 'users')}
                title={collapsed ? 'Benutzer' : undefined}
              >
                <UserIcon />
                {!collapsed && <span className="truncate">Benutzer</span>}
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => openHomePanel(router, pathname, 'groups')}
                className={linkItemClass(pathname === '/' && centralView === 'groups')}
                title={collapsed ? 'Gruppen' : undefined}
              >
                <UsersIcon />
                {!collapsed && <span className="truncate">Gruppen</span>}
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => openHomePanel(router, pathname, 'standardDict')}
                className={linkItemClass(pathname === '/' && centralView === 'standardDict')}
                title={collapsed ? 'Standard-Wörterbuch' : undefined}
              >
                <LibraryIcon />
                {!collapsed && <span className="truncate">Standard-Wörterbuch</span>}
              </button>
            )}
            {/* Prompts waren früher ein Tab in den Formatierungsregeln; die
                Ansicht ist nur für root (wie zuvor der Tab). */}
            {isRoot && (
              <button
                type="button"
                onClick={() => openHomePanel(router, pathname, 'prompts')}
                className={linkItemClass(pathname === '/' && centralView === 'prompts')}
                title={collapsed ? 'Prompts' : undefined}
              >
                <PromptIcon />
                {!collapsed && <span className="truncate">Prompts</span>}
              </button>
            )}
            {/* System-Einstellungen sind bewusst nur für root — wie zuvor das
                Zahnrad im Kopfbereich. */}            {isRoot && (
              <button
                type="button"
                onClick={() => openHomePanel(router, pathname, 'systemSettings')}
                className={linkItemClass(pathname === '/' && centralView === 'systemSettings')}
                title={collapsed ? 'System-Einstellungen' : undefined}
              >
                <GearIcon />
                {!collapsed && <span className="truncate">System-Einstellungen</span>}
              </button>
            )}
          </>
        )}
      </nav>

      <div className={`space-y-1 border-t py-3 ${collapsed ? 'px-2' : 'px-3'}`}>
        <button
          type="button"
          onClick={() => openHomePanel(router, pathname, 'help')}
          className={linkItemClass(pathname === '/' && centralView === 'help')}
          title={collapsed ? 'Hilfe' : undefined}
        >
          <HelpIcon />
          {!collapsed && <span className="truncate">Hilfe</span>}
        </button>
        <button
          type="button"
          onClick={() => openHomePanel(router, pathname, 'updates')}
          className={linkItemClass(pathname === '/' && centralView === 'updates')}
          title={collapsed ? 'Updates' : undefined}
        >
          <DownloadIcon />
          {!collapsed && <span className="truncate">Updates</span>}
        </button>
        <button
          type="button"
          onClick={() => openHomePanel(router, pathname, 'settings')}
          className={`${linkItemClass(pathname === '/' && centralView === 'settings')} w-full`}
          title={collapsed ? 'Einstellungen' : undefined}
        >
          <GearIcon />
          {!collapsed && <span className="truncate">Einstellungen</span>}
        </button>
        <button
          type="button"
          onClick={() => openHomePanel(router, pathname, 'settings')}
          className={`flex w-full items-center rounded-lg text-left hover:bg-gray-100 dark:hover:bg-gray-800 ${
            collapsed ? 'justify-center px-2 py-2' : 'gap-2 px-3 py-2'
          }`}
          title={collapsed ? username || undefined : undefined}
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gray-200 text-xs font-semibold text-gray-700 dark:bg-gray-700 dark:text-gray-200">
            {(username || '?').slice(0, 1).toUpperCase()}
          </span>
          {!collapsed && (
            <span className="min-w-0 flex-1 truncate text-sm text-gray-700 dark:text-gray-300">
              {username}
              {isAdmin && <span className="ml-1 text-blue-600 dark:text-blue-400">(Admin)</span>}
            </span>
          )}
        </button>
      </div>
    </aside>
  );
}

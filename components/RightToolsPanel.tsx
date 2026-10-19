"use client";

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useIsNarrowViewport } from '@/lib/useNarrowViewport';

// --- Rechte Werkzeugleiste: Breite und Einklappen -------------------------
/** Breite im eingeklappten Zustand (nur eine Icon-Leiste). */
const COLLAPSED_WIDTH = 56;
/** Grenzen für die per Ziehen einstellbare Breite. */
const MIN_WIDTH = 200;
const MAX_WIDTH = 560;
/** Erst ab dieser Mausbewegung gilt es als Ziehen (sonst als Klick). */
const DRAG_THRESHOLD = 4;
const WIDTH_STORAGE_KEY = 'schreibdienst:tools-panel-width';
const COLLAPSED_STORAGE_KEY = 'schreibdienst:tools-panel-collapsed';
/** Standardbreite entspricht dem bisherigen `w-72` (18rem). */
const DEFAULT_WIDTH = 288;

function clampWidth(value: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, Math.round(value)));
}

export interface ToolsPanelSection {
  /** ID des Abschnitts im Inhalt — wird beim Aufklappen angesprungen. */
  id: string;
  /** Icon für die eingeklappte Leiste. */
  icon: string;
  /** Beschriftung, u. a. als Tooltip in der eingeklappten Leiste. */
  label: string;
  /**
   * Hebt den Eintrag in der eingeklappten Icon-Leiste hervor. Gedacht für
   * Abschnitte, die gerade etwas Neues anzeigen (z. B. ein erkannter Baustein),
   * damit das bei eingeklappter Leiste nicht übersehen wird.
   */
  highlight?: boolean;
}

interface RightToolsPanelProps {
  children: ReactNode;
  /**
   * Fest am unteren Rand der Leiste. Der Inhalt darüber scrollt, dieser
   * Bereich bleibt immer sichtbar (z. B. der KI-Assistent).
   */
  pinned?: ReactNode;
  /** Abschnitte für die eingeklappte Icon-Leiste. */
  sections: ToolsPanelSection[];
}

/**
 * Rahmen um die rechte Werkzeugleiste (KI-Assistent + Vorlagen).
 * Klick auf den Griff klappt ein/aus, Ziehen stellt die Breite ein — analog
 * zur linken Navigation, nur mit dem Griff an der linken Kante.
 */
export default function RightToolsPanel({ children, pinned, sections }: RightToolsPanelProps) {
  // Werte erst nach dem Mount laden und nur in den Interaktions-Handlern
  // zurückschreiben, damit kein Effekt die gespeicherten Werte überschreibt.
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [dragging, setDragging] = useState(false);
  const dragStateRef = useRef<{ startX: number; startWidth: number; moved: boolean } | null>(null);
  const collapsedRef = useRef(false);
  const widthRef = useRef(DEFAULT_WIDTH);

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

  // Schmalem Sichtfeld: die Leiste auf die Icon-Spalte einklappen, statt sie
  // (wie früher) komplett auszublenden. Beim Wechsel auf breit wird die
  // gespeicherte Nutzer-Präferenz wiederhergestellt.
  const isNarrowViewport = useIsNarrowViewport();
  useEffect(() => {
    if (isNarrowViewport) {
      collapsedRef.current = true;
      setCollapsed(true);
      return;
    }
    let restored = false;
    try {
      restored = window.localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1';
    } catch {
      // localStorage nicht verfügbar
    }
    collapsedRef.current = restored;
    setCollapsed(restored);
  }, [isNarrowViewport]);

  const applyWidth = (next: number, persistNow = false) => {
    const clamped = clampWidth(next);
    widthRef.current = clamped;
    setWidth(clamped);
    if (persistNow) persist({ width: clamped });
  };

  const setCollapsedState = (next: boolean) => {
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
    // Der Griff sitzt an der linken Kante: nach links ziehen = breiter.
    applyWidth(state.startWidth - deltaX);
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
      setCollapsedState(!collapsedRef.current);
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
      setCollapsedState(!collapsedRef.current);
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      if (collapsedRef.current) {
        setCollapsedState(false);
        return;
      }
      // Griff links: Pfeil nach links verbreitert, Pfeil nach rechts verschmälert.
      applyWidth(widthRef.current + (event.key === 'ArrowLeft' ? 16 : -16), true);
    }
  };

  /** Aus der eingeklappten Leiste heraus den gewünschten Abschnitt öffnen. */
  const expandToSection = (sectionId: string) => {
    setCollapsedState(false);
    // Nach dem Aufklappen (Animation) zum Abschnitt springen.
    window.setTimeout(() => {
      document.getElementById(sectionId)?.scrollIntoView({ block: 'nearest' });
    }, 220);
  };

  return (
    <div
      style={{ width: collapsed ? COLLAPSED_WIDTH : width }}
      // `--admin-console-h` wird von der Admin-Konsole gesetzt (0, wenn sie
      // fehlt), damit die Leiste nicht unter ihr durchrutscht. Die Höhe ist so
      // gewählt, dass der angepinnte KI-Assistent unten fast bündig mit dem
      // sichtbaren Bereich (Exportieren-Leiste) abschließt – 7.5rem sind
      // Header, Footer und etwas Luft.
      className={`relative h-[calc(100vh_-_7.5rem_-_var(--admin-console-h,0px))] ${dragging ? '' : 'transition-[width] duration-200'}`}
    >
      {/* Griffleiste: Klick klappt ein/aus, Ziehen stellt die Breite ein. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={
          collapsed
            ? 'Werkzeugleiste ausklappen (ziehen zum Anpassen der Breite)'
            : 'Werkzeugleiste einklappen (ziehen zum Anpassen der Breite)'
        }
        aria-valuenow={collapsed ? COLLAPSED_WIDTH : width}
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        tabIndex={0}
        title={
          collapsed
            ? 'Werkzeugleiste ausklappen · Ziehen: Breite anpassen'
            : 'Werkzeugleiste einklappen · Ziehen: Breite anpassen'
        }
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={cancelDrag}
        onKeyDown={handleHandleKeyDown}
        className="group absolute left-0 top-0 z-20 flex h-full w-4 -translate-x-1/2 cursor-col-resize touch-none select-none items-center justify-center focus-visible:outline-none"
      >
        {/* Sichtbarer Griff: deutlicher Tab mit Pfeil, der die Richtung zeigt,
            in die die Leiste fährt (› = einklappen, ‹ = ausklappen). */}
        <span
          className={`pointer-events-none flex h-11 w-4 items-center justify-center rounded-md border shadow-sm transition-colors ${
            dragging
              ? 'border-blue-500 bg-blue-50 text-blue-600 dark:border-blue-400 dark:bg-blue-900/40 dark:text-blue-300'
              : 'border-gray-300 bg-white text-gray-400 group-hover:border-blue-400 group-hover:text-blue-600 group-focus-visible:border-blue-400 group-focus-visible:text-blue-600 dark:border-zinc-600 dark:bg-zinc-800 dark:text-gray-500 dark:group-hover:border-blue-400 dark:group-hover:text-blue-400'
          }`}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            {collapsed ? (
              <polyline points="15 6 9 12 15 18" />
            ) : (
              <polyline points="9 6 15 12 9 18" />
            )}
          </svg>
        </span>
        {dragging && (
          <span className="pointer-events-none absolute right-full top-1/2 mr-2 -translate-y-1/2 whitespace-nowrap rounded bg-gray-900/90 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-white">
            {width} px
          </span>
        )}
      </div>

      {collapsed ? (
        <div className="flex flex-col items-center gap-2">
          {sections.map((section) => (
            <button
              key={section.id}
              type="button"
              onClick={() => expandToSection(section.id)}
              title={`${section.label} einblenden`}
              aria-label={`${section.label} einblenden`}
              className={`relative flex h-9 w-9 items-center justify-center rounded-lg border bg-white text-base transition-colors hover:bg-gray-50 dark:bg-gray-800 dark:hover:bg-gray-700 ${
                section.highlight
                  ? 'border-emerald-400 ring-2 ring-emerald-200 dark:border-emerald-500 dark:ring-emerald-900'
                  : 'border-gray-200 dark:border-gray-700'
              }`}
            >
              <span aria-hidden="true">{section.icon}</span>
              {section.highlight && (
                <span
                  aria-hidden="true"
                  className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-emerald-500"
                />
              )}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex h-full min-h-0 flex-col gap-4">
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
            {children}
          </div>
          {/* Angepinnter Abschnitt: bleibt beim Scrollen am unteren Rand. */}
          {pinned && <div className="shrink-0">{pinned}</div>}
        </div>
      )}
    </div>
  );
}

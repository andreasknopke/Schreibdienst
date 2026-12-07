'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  type TableColumnDef,
  type TableColumnState,
  type SortDirection,
  defaultColumnState,
  normalizeColumnState,
  loadColumnState,
  saveColumnState,
  clearColumnState,
  migrateColumnConfig,
  reorderColumn,
  toggleColumnHidden,
  moveColumnBy,
  visibleColumnDefs,
} from '@/lib/tableColumnConfig';

/**
 * Zustand + Aktionen für konfigurierbare Tabellenspalten: Reihenfolge per
 * Drag & Drop im Header, Sichtbarkeit per Menü, beides persistent in
 * localStorage. `storageKey` pro Tabelle und Nutzer eindeutig wählen, z. B.
 * 'schreibdienst:offline-queue-columns:max'. `legacyKey` (optional) ist der
 * alte browserweite Schluessel, von dem die Einstellung einmalig
 * uebernommen wird.
 */
export function useColumnConfig(storageKey: string, defs: TableColumnDef[], legacyKey?: string) {
  // Initial = Standard (SSR-kompatibel); der gespeicherte Zustand wird erst
  // nach dem Mount geladen – so wie bei den übrigen localStorage-Einstellungen
  // dieser App (kein Hydration-Mismatch).
  const [rawState, setRawState] = useState<TableColumnState>(() => defaultColumnState(defs));

  // Bei Schluesselwechsel (z. B. Nutzerwechsel ohne Seiten-Reload) die
  // Konfiguration des jeweiligen Nutzers nachladen.
  useEffect(() => {
    if (legacyKey) {
      migrateColumnConfig(legacyKey, storageKey);
    }
    setRawState(loadColumnState(storageKey, defs));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  // Gespeicherter Zustand kann veraltet sein (Spalten später ergänzt/entfernt)
  // – bei jedem Render gegen die aktuellen Definitionen normalisieren.
  const state = useMemo(() => normalizeColumnState(defs, rawState), [defs, rawState]);

  const persist = useCallback((next: TableColumnState) => {
    setRawState(next);
    saveColumnState(storageKey, next);
  }, [storageKey]);

  const toggleHidden = useCallback((id: string) => {
    persist(toggleColumnHidden(state, id));
  }, [persist, state]);

  const reorder = useCallback((fromId: string, toId: string) => {
    persist(reorderColumn(state, fromId, toId));
  }, [persist, state]);

  const moveBy = useCallback((id: string, delta: number) => {
    persist(moveColumnBy(state, id, delta));
  }, [persist, state]);

  const reset = useCallback(() => {
    setRawState(defaultColumnState(defs));
    clearColumnState(storageKey);
  }, [defs, storageKey]);

  // Drag-&-Drop-Zustand für die Header-Zellen
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);

  const dragHandlers = useMemo(() => ({
    draggingId,
    overId,
    /** Props, die ein <th> für Spalte `id` bekommt. */
    getProps: (id: string) => ({
      draggable: true,
      onDragStart: (e: React.DragEvent<HTMLElement>) => {
        setDraggingId(id);
        e.dataTransfer.effectAllowed = 'move';
        try {
          e.dataTransfer.setData('text/plain', id);
        } catch {
          // Manche Browser werfen hier – Fallback liest beim Drop aus dem State.
        }
      },
      onDragOver: (e: React.DragEvent<HTMLElement>) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setOverId(prev => (prev === id ? prev : id));
      },
      onDragLeave: (e: React.DragEvent<HTMLElement>) => {
        // Highlight nur zurücknehmen, wenn der Zeiger die Zelle wirklich
        // verlässt – nicht beim Wechsel in ein Kindelement (Label/Indicator).
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setOverId(prev => (prev === id ? null : prev));
      },
      onDrop: (e: React.DragEvent<HTMLElement>) => {
        e.preventDefault();
        let fromId: string | null = draggingId;
        if (!fromId) {
          try {
            fromId = e.dataTransfer.getData('text/plain') || null;
          } catch {
            fromId = null;
          }
        }
        if (fromId && fromId !== id) reorder(fromId, id);
        setDraggingId(null);
        setOverId(null);
      },
      onDragEnd: () => {
        setDraggingId(null);
        setOverId(null);
      },
    }),
  }), [draggingId, reorder]);

  const columns = useMemo(() => visibleColumnDefs(defs, state), [defs, state]);

  return {
    state,
    columns, // sichtbare Spalten in Anzeigereihenfolge
    allColumns: defs, // alle Definitionen (für das Konfigurationsmenü)
    toggleHidden,
    reorder,
    moveBy,
    reset,
    dragHandlers,
  };
}

interface ConfigurableThProps {
  column: TableColumnDef;
  /** Aktuell aktives Sortierfeld (oder null/undefined für keine Sortierung). */
  sortField?: string | null;
  sortDirection?: SortDirection;
  /** Wird bei Klick auf einen sortierbaren Header ausgelöst. */
  onSort?: (id: string) => void;
  /** Props aus useColumnConfig().dragHandlers.getProps(column.id). */
  dragProps?: Record<string, unknown>;
  isDragging?: boolean;
  isOver?: boolean;
  /** Zusätzliche Klassen (z. B. für eine eigene Header-Farbe). */
  className?: string;
}

/**
 * Header-Zelle mit Excel-Verhalten: Klick sortiert (↑/↓-Anzeige), Ziehen
 * verschiebt die Spalte. Nicht sortierbare Spalten lassen sich nur verschieben.
 */
export function ConfigurableTh({
  column,
  sortField,
  sortDirection,
  onSort,
  dragProps,
  isDragging,
  isOver,
  className,
}: ConfigurableThProps) {
  const isActive = sortField === column.id;
  const alignClass =
    column.align === 'center' ? 'text-center' : column.align === 'right' ? 'text-right' : 'text-left';

  return (
    <th
      {...dragProps}
      onClick={column.sortable && onSort ? () => onSort(column.id) : undefined}
      aria-sort={
        column.sortable
          ? isActive
            ? sortDirection === 'asc' ? 'ascending' : 'descending'
            : 'none'
          : undefined
      }
      title={
        column.sortable
          ? isActive
            ? `Sortiert ${sortDirection === 'asc' ? 'aufsteigend' : 'absteigend'} – Klick dreht die Richtung`
            : 'Klicken zum Sortieren · Ziehen zum Verschieben'
          : 'Ziehen zum Verschieben'
      }
      className={`px-3 py-2 font-medium text-gray-600 dark:text-gray-400 ${alignClass} ${
        column.sortable ? 'cursor-pointer select-none hover:text-gray-900 dark:hover:text-gray-200' : ''
      } ${isOver ? 'bg-blue-100 dark:bg-blue-900/40' : ''} ${isDragging ? 'opacity-40' : ''} ${className ?? ''}`}
    >
      <span className="inline-flex items-center gap-1">
        {column.label}
        {column.sortable && isActive && (
          <span aria-hidden="true" className="text-blue-600 dark:text-blue-400">
            {sortDirection === 'asc' ? '↑' : '↓'}
          </span>
        )}
      </span>
    </th>
  );
}

interface ColumnSettingsMenuProps {
  /** Alle Spalten der Tabelle (Menü listet sie in aktueller Reihenfolge). */
  columns: TableColumnDef[];
  state: TableColumnState;
  onToggle: (id: string) => void;
  onMove: (id: string, delta: number) => void;
  onReset: () => void;
}

/**
 * „Spalten“-Menü: Häkchen blenden Spalten aus/ein, ↑/↓ verschiebt sie
 * (Tastatur-Alternative zum Drag & Drop), „Zurücksetzen“ stellt den
 * Standardzustand wieder her.
 */
export function ColumnSettingsMenu({ columns, state, onToggle, onMove, onReset }: ColumnSettingsMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  // Schließen bei Klick außerhalb (Muster wie TemplateSelectorPopover)
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const orderedColumns = useMemo(() => {
    const byId = new Map(columns.map(c => [c.id, c]));
    return state.order
      .map(id => byId.get(id))
      .filter((c): c is TableColumnDef => Boolean(c));
  }, [columns, state.order]);

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        className="btn btn-outline px-2 py-1 text-xs"
        onClick={() => setOpen(o => !o)}
        aria-haspopup="true"
        aria-expanded={open}
        title="Spalten ein-/ausblenden und verschieben"
      >
        ⚙️ Spalten
      </button>
      {open && (
        <div className="absolute right-0 z-20 mt-1 w-64 rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--card))] p-1.5 shadow-lg">
          <div className="px-2 py-1 text-xs text-gray-500 dark:text-gray-400">
            Spalten ein-/ausblenden & verschieben
          </div>
          <ul className="max-h-64 overflow-y-auto">
            {orderedColumns.map((col, idx) => {
              const isHidden = state.hidden.includes(col.id);
              return (
                <li
                  key={col.id}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                >
                  <label className="flex flex-1 cursor-pointer items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="h-4 w-4 cursor-pointer accent-blue-600"
                      checked={!isHidden}
                      onChange={() => onToggle(col.id)}
                    />
                    <span className={isHidden ? 'text-gray-400 line-through' : ''}>{col.label}</span>
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost px-1 py-0.5 text-xs"
                    disabled={idx === 0}
                    onClick={() => onMove(col.id, -1)}
                    title={`${col.label} nach oben`}
                    aria-label={`${col.label} nach oben verschieben`}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost px-1 py-0.5 text-xs"
                    disabled={idx === orderedColumns.length - 1}
                    onClick={() => onMove(col.id, 1)}
                    title={`${col.label} nach unten`}
                    aria-label={`${col.label} nach unten verschieben`}
                  >
                    ↓
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-1 border-t border-[rgb(var(--border))] px-2 pt-1.5">
            <button
              type="button"
              className="btn btn-ghost px-2 py-1 text-xs"
              onClick={() => {
                onReset();
                setOpen(false);
              }}
            >
              ↺ Zurücksetzen
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

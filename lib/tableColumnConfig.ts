/**
 * Konfigurierbare Tabellenspalten (Reihenfolge + Sichtbarkeit) für die
 * Offline-Tabellen (Warteschlange und Archiv).
 *
 * Rein logisch (kein React), damit sich alles isoliert testen lässt. Die
 * Persistenz läuft über localStorage; veraltete oder manipulierte gespeicherte
 * Zustände werden gegen die aktuellen Spaltendefinitionen normalisiert.
 */

export interface TableColumnDef {
  /** Stabiler Identifier – zugleich das Sortierfeld (z. B. Feldname). */
  id: string;
  /** Sichtbarer Header-Text. */
  label: string;
  /** Darf per Klick im Header sortiert werden. */
  sortable?: boolean;
  /** Textausrichtung der Zellen (Standard: links). */
  align?: 'left' | 'center' | 'right';
}

export interface TableColumnState {
  /** Alle Spalten-IDs in Anzeigereihenfolge. */
  order: string[];
  /** Ausgeblendete Spalten-IDs. */
  hidden: string[];
}

export type SortDirection = 'asc' | 'desc';

/** Liefert den Sortierwert einer Zeile für ein Feld. */
export type SortAccessor<T> = (row: T) => string | number | null | undefined;

export function defaultColumnState(defs: TableColumnDef[]): TableColumnState {
  return { order: defs.map(d => d.id), hidden: [] };
}

/**
 * Bringt einen (ggf. veralteten) Zustand mit den aktuellen Definitionen in
 * Einklang: unbekannte IDs verwerfen, fehlende IDs hinten anhängen, Duplikate
 * entfernen. Gespeicherte Zustände überleben also Spalten-Änderungen.
 */
export function normalizeColumnState(defs: TableColumnDef[], stored: unknown): TableColumnState {
  const fallback = defaultColumnState(defs);
  if (!stored || typeof stored !== 'object') return fallback;
  const { order, hidden } = stored as Partial<TableColumnState>;
  const known = new Set(defs.map(d => d.id));

  const normalizedOrder: string[] = [];
  if (Array.isArray(order)) {
    for (const id of order) {
      if (typeof id === 'string' && known.has(id) && !normalizedOrder.includes(id)) {
        normalizedOrder.push(id);
      }
    }
  }
  // Neu hinzugekommene Spalten hinten anhängen
  for (const def of defs) {
    if (!normalizedOrder.includes(def.id)) normalizedOrder.push(def.id);
  }

  const normalizedHidden = Array.isArray(hidden)
    ? hidden.filter(
        (id): id is string =>
          typeof id === 'string' && known.has(id) && normalizedOrder.includes(id)
      ).filter((id, idx, arr) => arr.indexOf(id) === idx)
    : [];

  return { order: normalizedOrder, hidden: normalizedHidden };
}

export function loadColumnState(storageKey: string, defs: TableColumnDef[]): TableColumnState {
  if (typeof window === 'undefined') return defaultColumnState(defs);
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return defaultColumnState(defs);
    return normalizeColumnState(defs, JSON.parse(raw));
  } catch {
    return defaultColumnState(defs);
  }
}

export function saveColumnState(storageKey: string, state: TableColumnState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // Speicher voll/gesperrt: Konfiguration gilt dann nur für die Sitzung.
  }
}

export function clearColumnState(storageKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignore
  }
}

/**
 * Uebertraegt eine alte browserweite Einstellung einmalig auf den
 * nutzerspezifischen Schluessel, wenn dort noch keine existiert – fuer
 * Nutzer, die die Konfiguration vor dem Wechsel auf nutzerspezifische
 * Schluessel bereits angepasst haben.
 */
export function migrateColumnConfig(legacyKey: string, storageKey: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (!window.localStorage.getItem(storageKey) && window.localStorage.getItem(legacyKey)) {
      window.localStorage.setItem(storageKey, window.localStorage.getItem(legacyKey)!);
      window.localStorage.removeItem(legacyKey);
    }
  } catch {
    // Ignore
  }
}

/** Verschiebt `fromId` an die Position von `toId` (Drag & Drop im Header). */
export function reorderColumn(state: TableColumnState, fromId: string, toId: string): TableColumnState {
  const order = [...state.order];
  const fromIdx = order.indexOf(fromId);
  const toIdx = order.indexOf(toId);
  if (fromIdx === -1 || toIdx === -1 || fromId === toId) return state;
  order.splice(fromIdx, 1);
  order.splice(toIdx, 0, fromId);
  return { ...state, order };
}

/** Blendet eine Spalte ein oder aus. */
export function toggleColumnHidden(state: TableColumnState, id: string): TableColumnState {
  const hidden = state.hidden.includes(id)
    ? state.hidden.filter(h => h !== id)
    : [...state.hidden, id];
  return { ...state, hidden };
}

/** Verschiebt eine Spalte um `delta` Positionen (Tastaturbedienung im Menü). */
export function moveColumnBy(state: TableColumnState, id: string, delta: number): TableColumnState {
  const order = [...state.order];
  const idx = order.indexOf(id);
  const newIdx = idx + delta;
  if (idx === -1 || newIdx < 0 || newIdx >= order.length) return state;
  order.splice(idx, 1);
  order.splice(newIdx, 0, id);
  return { ...state, order };
}

/** Nur sichtbare Spalten, in der konfigurierten Reihenfolge. */
export function visibleColumnDefs(defs: TableColumnDef[], state: TableColumnState): TableColumnDef[] {
  const byId = new Map(defs.map(d => [d.id, d]));
  return state.order
    .filter(id => !state.hidden.includes(id))
    .map(id => byId.get(id))
    .filter((d): d is TableColumnDef => Boolean(d));
}

/**
 * Vergleichsfunktion für die Klick-Sortierung: Zahlen numerisch, Texte per
 * localeCompare('de'). null/undefined-Werte landen immer am Ende – unabhängig
 * von der Richtung (analog zu leeren Zellen bei Excel-Sortierungen).
 */
export function makeComparator<T>(
  accessor: SortAccessor<T>,
  direction: SortDirection
): (a: T, b: T) => number {
  return (a, b) => {
    const va = accessor(a);
    const vb = accessor(b);
    const aEmpty = va === null || va === undefined;
    const bEmpty = vb === null || vb === undefined;
    if (aEmpty || bEmpty) {
      if (aEmpty && bEmpty) return 0;
      return aEmpty ? 1 : -1;
    }
    let cmp: number;
    if (typeof va === 'number' && typeof vb === 'number') {
      cmp = va - vb;
    } else {
      cmp = String(va).localeCompare(String(vb), 'de');
    }
    return direction === 'asc' ? cmp : -cmp;
  };
}

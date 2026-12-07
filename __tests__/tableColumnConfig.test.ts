/**
 * Tests für die konfigurierbaren Tabellenspalten (Warteschlange + Archiv im
 * Offline-Modus): Normalisierung gespeicherter Zustände, Verschieben,
 * Ausblenden, Sichtbarkeits-Auflösung und die Klick-Sortierungs-Comparator.
 */
import {
  type TableColumnDef,
  type TableColumnState,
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
  makeComparator,
} from '@/lib/tableColumnConfig';

const DEFS: TableColumnDef[] = [
  { id: 'a', label: 'A', sortable: true },
  { id: 'b', label: 'B', sortable: true },
  { id: 'c', label: 'C', sortable: true },
];

describe('defaultColumnState', () => {
  it('nimmt die Definitionsreihenfolge und blendet nichts aus', () => {
    expect(defaultColumnState(DEFS)).toEqual({ order: ['a', 'b', 'c'], hidden: [] });
  });
});

describe('normalizeColumnState', () => {
  it('fällt bei ungültigem gespeicherten Wert auf den Standard zurück', () => {
    expect(normalizeColumnState(DEFS, null)).toEqual({ order: ['a', 'b', 'c'], hidden: [] });
    expect(normalizeColumnState(DEFS, 'kaputt')).toEqual({ order: ['a', 'b', 'c'], hidden: [] });
    expect(normalizeColumnState(DEFS, { order: 'kein array' })).toEqual({ order: ['a', 'b', 'c'], hidden: [] });
  });

  it('wirft unbekannte Spalten-IDs weg und hängt fehlende hinten an', () => {
    // 'x' ist unbekannt, 'c' fehlt in der Reihenfolge, 'd' ist neu dazugekommen
    const defs: TableColumnDef[] = [...DEFS, { id: 'd', label: 'D' }];
    const result = normalizeColumnState(defs, { order: ['x', 'b', 'c'], hidden: [] });
    expect(result.order).toEqual(['b', 'c', 'a', 'd']);
  });

  it('entfernt Duplikate in order und hidden', () => {
    const result = normalizeColumnState(DEFS, { order: ['a', 'a', 'b'], hidden: ['c', 'c'] });
    expect(result.order).toEqual(['a', 'b', 'c']);
    expect(result.hidden).toEqual(['c']);
  });

  it('filtert hidden-IDs, die nicht (mehr) existieren', () => {
    const result = normalizeColumnState(DEFS, { order: ['a', 'b', 'c'], hidden: ['x', 'b'] });
    expect(result.hidden).toEqual(['b']);
  });
});

describe('reorderColumn', () => {
  it('verschiebt eine Spalte an die Position der Ziel-Spalte', () => {
    const state: TableColumnState = { order: ['a', 'b', 'c'], hidden: [] };
    // 'a' auf 'c': a rutscht an c' Stelle, b und c rücken nach links
    expect(reorderColumn(state, 'a', 'c').order).toEqual(['b', 'c', 'a']);
    // 'c' auf 'a': c wird ganz nach vorne
    expect(reorderColumn(state, 'c', 'a').order).toEqual(['c', 'a', 'b']);
  });

  it('lässt unbekannte oder gleiche IDs unverändert', () => {
    const state: TableColumnState = { order: ['a', 'b', 'c'], hidden: [] };
    expect(reorderColumn(state, 'x', 'a')).toBe(state);
    expect(reorderColumn(state, 'a', 'a')).toBe(state);
  });

  it('ändert hidden nicht', () => {
    const state: TableColumnState = { order: ['a', 'b', 'c'], hidden: ['b'] };
    expect(reorderColumn(state, 'a', 'c').hidden).toEqual(['b']);
  });
});

describe('toggleColumnHidden', () => {
  it('blendet aus und wieder ein', () => {
    const state: TableColumnState = { order: ['a', 'b', 'c'], hidden: [] };
    const hidden = toggleColumnHidden(state, 'b');
    expect(hidden.hidden).toEqual(['b']);
    expect(toggleColumnHidden(hidden, 'b').hidden).toEqual([]);
  });
});

describe('moveColumnBy', () => {
  it('verschiebt um delta Positionen', () => {
    const state: TableColumnState = { order: ['a', 'b', 'c'], hidden: [] };
    expect(moveColumnBy(state, 'c', -1).order).toEqual(['a', 'c', 'b']);
    expect(moveColumnBy(state, 'a', 1).order).toEqual(['b', 'a', 'c']);
  });

  it('begrenzt an den Rändern und ignoriert unbekannte IDs', () => {
    const state: TableColumnState = { order: ['a', 'b', 'c'], hidden: [] };
    expect(moveColumnBy(state, 'a', -1)).toBe(state);
    expect(moveColumnBy(state, 'c', 1)).toBe(state);
    expect(moveColumnBy(state, 'x', 1)).toBe(state);
  });
});

describe('visibleColumnDefs', () => {
  it('liefert nur sichtbare Spalten in konfigurierter Reihenfolge', () => {
    const state: TableColumnState = { order: ['c', 'a', 'b'], hidden: ['a'] };
    expect(visibleColumnDefs(DEFS, state).map(d => d.id)).toEqual(['c', 'b']);
  });
});

describe('makeComparator', () => {
  interface Row { v: string | number | null | undefined }

  it('sortiert Zahlen numerisch auf-/absteigend', () => {
    const rows: Row[] = [{ v: 3 }, { v: 1 }, { v: 2 }];
    expect([...rows].sort(makeComparator<Row>(r => r.v, 'asc')).map(r => r.v)).toEqual([1, 2, 3]);
    expect([...rows].sort(makeComparator<Row>(r => r.v, 'desc')).map(r => r.v)).toEqual([3, 2, 1]);
  });

  it('sortiert Texte per localeCompare (de)', () => {
    const rows: Row[] = [{ v: 'birne' }, { v: 'apfel' }, { v: 'Kirsche' }];
    const asc = [...rows].sort(makeComparator<Row>(r => r.v, 'asc')).map(r => r.v);
    expect(asc[0]).toBe('apfel');
    expect(asc[asc.length - 1]).toBe('Kirsche' as string);
    const desc = [...rows].sort(makeComparator<Row>(r => r.v, 'desc')).map(r => r.v);
    expect(desc[0]).toBe('Kirsche');
  });

  it('null/undefined landen immer am Ende – unabhängig von der Richtung', () => {
    const rows: Row[] = [{ v: null }, { v: 'b' }, { v: undefined }, { v: 'a' }];
    const asc = [...rows].sort(makeComparator<Row>(r => r.v, 'asc'));
    const desc = [...rows].sort(makeComparator<Row>(r => r.v, 'desc'));
    expect(asc.slice(0, 2).map(r => r.v)).toEqual(['a', 'b']);
    expect(desc.slice(0, 2).map(r => r.v)).toEqual(['b', 'a']);
    // Die letzten beiden sind leer – Reihenfolge untereinander egal, aber nicht leer
    expect(asc[2].v === null || asc[2].v === undefined).toBe(true);
    expect(asc[3].v === null || asc[3].v === undefined).toBe(true);
  });

  it('leere Strings sind keine „leeren“ Werte und werden mitverglichen', () => {
    // So bleibt das bisherige Verhalten der Warteschlange erhalten
    // (fehlende Fachabteilung = '' sortiert vor allen Werten).
    const rows: Row[] = [{ v: '' }, { v: 'b' }, { v: 'a' }];
    const asc = [...rows].sort(makeComparator<Row>(r => r.v, 'asc')).map(r => r.v);
    expect(asc).toEqual(['', 'a', 'b']);
  });

  it('vermischt Typen per Stringvergleich', () => {
    // 10 wird zu '10' und steht vor '2' (lexikalisch: '1' < '2')
    const rows: Row[] = [{ v: 10 }, { v: '2' }];
    const asc = [...rows].sort(makeComparator<Row>(r => r.v, 'asc')).map(r => r.v);
    expect(asc).toEqual([10, '2']);
  });
});

describe('localStorage-Persistenz', () => {
  const store = new Map<string, string>();
  const KEY = 'test-columns';

  beforeAll(() => {
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      },
    };
  });

  afterAll(() => {
    delete (globalThis as any).window;
    store.clear();
  });

  it('speichert und lädt den Zustand rundherum', () => {
    const state: TableColumnState = { order: ['c', 'a', 'b'], hidden: ['b'] };
    saveColumnState(KEY, state);
    expect(loadColumnState(KEY, DEFS)).toEqual(state);
  });

  it('normalisiert beim Laden gegen veraltete Definitionen', () => {
    saveColumnState(KEY, { order: ['b', 'x'], hidden: ['b'] });
    expect(loadColumnState(KEY, DEFS)).toEqual({ order: ['b', 'a', 'c'], hidden: ['b'] });
  });

  it('clearColumnState entfernt den Eintrag', () => {
    saveColumnState(KEY, { order: ['a', 'b', 'c'], hidden: [] });
    clearColumnState(KEY);
    expect(loadColumnState(KEY, DEFS)).toEqual({ order: ['a', 'b', 'c'], hidden: [] });
  });

  it('beschädigter JSON-Inhalt fällt auf den Standard zurück', () => {
    store.set(KEY, '{kein json');
    expect(loadColumnState(KEY, DEFS)).toEqual({ order: ['a', 'b', 'c'], hidden: [] });
  });
});

describe('migrateColumnConfig (browserweit → nutzerspezifisch)', () => {
  const store = new Map<string, string>();
  const LEGACY = 'test-columns-legacy';
  const USER_KEY = 'test-columns:max';

  beforeAll(() => {
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      },
    };
  });

  afterAll(() => {
    delete (globalThis as any).window;
    store.clear();
  });

  it('uebernimmt die alte browserweite Einstellung, wenn noch keine nutzerspezifische existiert', () => {
    const state: TableColumnState = { order: ['c', 'b', 'a'], hidden: ['a'] };
    store.set(LEGACY, JSON.stringify(state));
    migrateColumnConfig(LEGACY, USER_KEY);
    expect(loadColumnState(USER_KEY, DEFS)).toEqual(state);
    expect(store.has(LEGACY)).toBe(false); // alter Key wird aufgeraeumt
  });

  it('ueberschreibt eine vorhandene nutzerspezifische Einstellung nicht', () => {
    const own: TableColumnState = { order: ['a', 'b', 'c'], hidden: [] };
    store.set(USER_KEY, JSON.stringify(own));
    store.set(LEGACY, JSON.stringify({ order: ['c', 'a', 'b'], hidden: [] }));
    migrateColumnConfig(LEGACY, USER_KEY);
    expect(loadColumnState(USER_KEY, DEFS)).toEqual(own);
  });

  it('ist ein No-op, wenn keine alte Einstellung vorhanden ist', () => {
    store.delete(USER_KEY);
    store.delete(LEGACY);
    migrateColumnConfig(LEGACY, USER_KEY);
    expect(store.has(USER_KEY)).toBe(false);
  });
});

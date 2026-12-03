/**
 * Tests für die reine Duplikat-Logik (`lib/duplicateDictations.ts`).
 *
 * Kernregeln:
 * - Duplikate werden über die Auftragsnummer erkannt (nicht über Zeitpunkt/ID).
 * - Als Keeper gewinnt der fortgeschrittenste Datensatz:
 *   completed > processing > pending > error, dann manually_edited, dann neuere ID.
 * - Gelöscht werden dürfen nur Nicht-Keeper aus einer echten Duplikatgruppe.
 */
import {
  compareKeeperCandidates,
  deletableDuplicateIds,
  describeDuplicateUpload,
  filterDeletableIds,
  groupDuplicateDictations,
  selectKeeper,
  summarizeDuplicateGroups,
  type DuplicateCandidate,
} from '@/lib/duplicateDictations';

const row = (
  id: number,
  status: DuplicateCandidate['status'],
  overrides: Partial<DuplicateCandidate> = {}
): DuplicateCandidate => ({
  id,
  order_number: '266037/0f3e326e',
  status,
  archived: false,
  manually_edited: false,
  created_at: '2026-12-03T18:00:00.000Z',
  ...overrides,
});

describe('selectKeeper', () => {
  it('bevorzugt das fertige Diktat gegenüber einem neueren wartenden Duplikat', () => {
    const completed = row(1, 'completed');
    const pending = row(2, 'pending');

    expect(selectKeeper([pending, completed])).toBe(completed);
  });

  it('bevorzugt in Bearbeitung gegenüber wartend', () => {
    const pending = row(1, 'pending');
    const processing = row(2, 'processing');

    expect(selectKeeper([pending, processing])).toBe(processing);
  });

  it('bevorzugt ein fehlerhaftes Diktat gegenüber gar keinem Keeper', () => {
    const failed = row(7, 'error');
    expect(selectKeeper([failed])).toBe(failed);
  });

  it('bevorzugt bei gleichem Status den manuell bearbeiteten Datensatz', () => {
    const edited = row(1, 'completed', { manually_edited: true });
    const newer = row(9, 'completed');

    expect(selectKeeper([newer, edited])).toBe(edited);
  });

  it('bevorzugt bei Gleichstand die neuere ID', () => {
    const older = row(3, 'completed');
    const newer = row(5, 'completed');

    expect(selectKeeper([older, newer])).toBe(newer);
  });

  it('liefert null für eine leere Liste', () => {
    expect(selectKeeper([])).toBeNull();
  });
});

describe('compareKeeperCandidates', () => {
  it('bewertet completed höher als error', () => {
    expect(compareKeeperCandidates(row(1, 'completed'), row(2, 'error'))).toBeGreaterThan(0);
    expect(compareKeeperCandidates(row(1, 'error'), row(2, 'completed'))).toBeLessThan(0);
  });

  it('liefert 0 für identische Kandidaten', () => {
    expect(compareKeeperCandidates(row(4, 'pending'), row(4, 'pending'))).toBe(0);
  });
});

describe('groupDuplicateDictations', () => {
  it('fasst gleiche Auftragsnummern zusammen und lässt Einzelstücke weg', () => {
    const groups = groupDuplicateDictations([
      row(1, 'completed', { order_number: 'A' }),
      row(2, 'pending', { order_number: 'A' }),
      row(3, 'completed', { order_number: 'B' }),
      row(4, 'error', { order_number: 'C' }),
      row(5, 'pending', { order_number: 'C' }),
    ]);

    expect(groups.map(group => group.orderNumber).sort()).toEqual(['A', 'C']);
    const groupA = groups.find(group => group.orderNumber === 'A')!;
    expect(groupA.count).toBe(2);
    expect(groupA.keeper.id).toBe(1);
    expect(groupA.duplicates.map(row => row.id)).toEqual([2]);
  });

  it('sortiert die Duplikate innerhalb einer Gruppe aufsteigend nach ID', () => {
    const groups = groupDuplicateDictations([
      row(9, 'error', { order_number: 'A' }),
      row(2, 'pending', { order_number: 'A' }),
      row(7, 'completed', { order_number: 'A' }),
    ]);

    expect(groups[0].keeper.id).toBe(7);
    expect(groups[0].duplicates.map(row => row.id)).toEqual([2, 9]);
  });

  it('sortiert Gruppen nach Anzahl absteigend, dann nach Auftragsnummer', () => {
    const groups = groupDuplicateDictations([
      row(1, 'pending', { order_number: 'B' }),
      row(2, 'pending', { order_number: 'B' }),
      row(3, 'pending', { order_number: 'A' }),
      row(4, 'pending', { order_number: 'A' }),
      row(5, 'pending', { order_number: 'A' }),
      row(6, 'pending', { order_number: 'C' }),
      row(7, 'pending', { order_number: 'C' }),
    ]);

    expect(groups.map(group => group.orderNumber)).toEqual(['A', 'B', 'C']);
    expect(groups.map(group => group.count)).toEqual([3, 2, 2]);
  });

  it('ignoriert leere Auftragsnummern', () => {
    const groups = groupDuplicateDictations([
      row(1, 'pending', { order_number: '' }),
      row(2, 'pending', { order_number: '   ' }),
    ]);

    expect(groups).toEqual([]);
  });

  it('behandelt archivierte fertige Diktate weiterhin als Keeper-Kandidaten', () => {
    const archived = row(1, 'completed', { archived: true });
    const pending = row(2, 'pending');

    const groups = groupDuplicateDictations([pending, archived]);
    expect(groups[0].keeper).toBe(archived);
    expect(groups[0].duplicates.map(row => row.id)).toEqual([2]);
  });
});

describe('deletableDuplicateIds', () => {
  it('liefert alle Nicht-Keeper', () => {
    const groups = groupDuplicateDictations([
      row(1, 'completed', { order_number: 'A' }),
      row(2, 'pending', { order_number: 'A' }),
      row(3, 'error', { order_number: 'A' }),
    ]);

    expect(deletableDuplicateIds(groups)).toEqual([2, 3]);
  });
});

describe('filterDeletableIds', () => {
  const groups = groupDuplicateDictations([
    row(1, 'completed', { order_number: 'A' }),
    row(2, 'pending', { order_number: 'A' }),
    row(3, 'completed', { order_number: 'B' }),
    row(4, 'error', { order_number: 'B' }),
  ]);

  it('lässt nur echte Duplikate durch und schützt den Keeper', () => {
    const result = filterDeletableIds([2, 1, 4, 99], groups);

    expect(result.deletable.sort()).toEqual([2, 4]);
    expect(result.skippedKeepers.sort()).toEqual([1]);
    expect(result.unknown).toEqual([99]);
  });

  it('enthält keine Duplikate in der Ausgabe, auch wenn IDs doppelt angefragt werden', () => {
    const result = filterDeletableIds([2, 2, 2], groups);
    expect(result.deletable).toEqual([2]);
  });

  it('ignoriert ungültige IDs (0, negativ, keine Zahl)', () => {
    const result = filterDeletableIds([0, -3, Number.NaN, 2] as number[], groups);
    expect(result.deletable).toEqual([2]);
    expect(result.unknown).toEqual([]);
    expect(result.skippedKeepers).toEqual([]);
  });

  it('liefert leere Listen, wenn keine Duplikatgruppen existieren', () => {
    expect(filterDeletableIds([1, 2], [])).toEqual({
      deletable: [],
      skippedKeepers: [],
      unknown: [1, 2],
    });
  });
});

describe('summarizeDuplicateGroups', () => {
  it('zählt Gruppen und zu löschende Datensätze', () => {
    const groups = groupDuplicateDictations([
      row(1, 'completed', { order_number: 'A' }),
      row(2, 'pending', { order_number: 'A' }),
      row(3, 'completed', { order_number: 'B' }),
      row(4, 'pending', { order_number: 'B' }),
      row(5, 'error', { order_number: 'B' }),
    ]);

    expect(summarizeDuplicateGroups(groups)).toEqual({ groupCount: 2, duplicateCount: 3 });
  });
});

describe('describeDuplicateUpload', () => {
  it('nennt ID, Status und den Hinweis auf die Duplikat-Ansicht', () => {
    const message = describeDuplicateUpload({ id: 42, status: 'completed', archived: false });

    expect(message).toContain('#42');
    expect(message).toContain('fertig');
    expect(message).toContain('Duplikat-Ansicht');
    expect(message).not.toContain('archiviert');
  });

  it('kennzeichnet archivierte Einträge', () => {
    const message = describeDuplicateUpload({ id: 7, status: 'pending', archived: true });

    expect(message).toContain('#7');
    expect(message).toContain('wartend');
    expect(message).toContain('archiviert');
  });
});

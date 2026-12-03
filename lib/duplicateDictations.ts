/**
 * Duplikat-Erkennung für Offline-Diktate.
 *
 * Diktate gelten als Duplikate, wenn sie dieselbe Auftragsnummer
 * (`subjectid/uid` aus dem SpeaKING-XML) tragen. Diese Datei enthält nur die
 * reine Gruppierungs-/Auswahl-Logik ohne Datenbankzugriff, damit sie
 * unabhängig testbar bleibt. Die DB-Schicht (`lib/offlineDictationDb.ts`)
 * liefert die Zeilen und ruft diese Funktionen auf.
 */

export type DuplicateStatus = 'pending' | 'processing' | 'completed' | 'error';

/** Minimal benötigte Felder einer Diktat-Zeile für die Duplikat-Logik. */
export interface DuplicateCandidate {
  id: number;
  order_number: string;
  status: DuplicateStatus;
  archived?: boolean | null;
  manually_edited?: boolean | null;
  created_at?: Date | string | null;
}

export interface DuplicateGroup<T extends DuplicateCandidate = DuplicateCandidate> {
  orderNumber: string;
  /** Anzahl aller Diktate dieser Auftragsnummer (inkl. Keeper). */
  count: number;
  /** Der Datensatz, der behalten wird. */
  keeper: T;
  /** Alle übrigen Datensätze – diese sind zum Löschen vorgesehen. */
  duplicates: T[];
}

/**
 * Fortschritts-Rang: Ein abgeschlossenes Diktat ist wertvoller als ein noch
 * wartendes oder fehlgeschlagenes. Bei Gleichstand entscheidet
 * `manually_edited`, danach die neuere ID (höhere ID = später angelegt).
 */
const STATUS_RANK: Record<DuplicateStatus, number> = {
  completed: 4,
  processing: 3,
  pending: 2,
  error: 1,
};

/**
 * Vergleich zweier Kandidaten: > 0, wenn `a` als Keeper besser geeignet ist
 * als `b`.
 */
export function compareKeeperCandidates(a: DuplicateCandidate, b: DuplicateCandidate): number {
  const statusA = STATUS_RANK[a.status] ?? 0;
  const statusB = STATUS_RANK[b.status] ?? 0;
  if (statusA !== statusB) return statusA - statusB;

  const editedA = a.manually_edited ? 1 : 0;
  const editedB = b.manually_edited ? 1 : 0;
  if (editedA !== editedB) return editedA - editedB;

  return a.id - b.id;
}

/** Wählt den zu behaltenden Datensatz aus einer Duplikatgruppe. */
export function selectKeeper<T extends DuplicateCandidate>(rows: readonly T[]): T | null {
  if (rows.length === 0) return null;
  let best = rows[0];
  for (let i = 1; i < rows.length; i++) {
    if (compareKeeperCandidates(rows[i], best) > 0) best = rows[i];
  }
  return best;
}

/**
 * Gruppiert Zeilen nach Auftragsnummer und behält nur echte Duplikate
 * (>= 2 Datensätze) übrig. Sortierung: größte Gruppen zuerst, danach
 * alphabetisch nach Auftragsnummer.
 */
export function groupDuplicateDictations<T extends DuplicateCandidate>(
  rows: readonly T[]
): DuplicateGroup<T>[] {
  const byOrderNumber = new Map<string, T[]>();

  for (const row of rows) {
    const key = (row.order_number ?? '').trim();
    if (!key) continue;
    const bucket = byOrderNumber.get(key);
    if (bucket) bucket.push(row);
    else byOrderNumber.set(key, [row]);
  }

  const groups: DuplicateGroup<T>[] = [];
  for (const [orderNumber, bucket] of byOrderNumber) {
    if (bucket.length < 2) continue;
    const keeper = selectKeeper(bucket);
    if (!keeper) continue;
    const duplicates = bucket
      .filter(row => row.id !== keeper.id)
      .sort((a, b) => a.id - b.id);
    groups.push({ orderNumber, count: bucket.length, keeper, duplicates });
  }

  groups.sort(
    (a, b) => b.count - a.count || a.orderNumber.localeCompare(b.orderNumber, 'de')
  );
  return groups;
}

/** Alle IDs, die laut Gruppen gelöscht werden dürfen (also nicht Keeper). */
export function deletableDuplicateIds<T extends DuplicateCandidate>(
  groups: readonly DuplicateGroup<T>[]
): number[] {
  return groups.flatMap(group => group.duplicates.map(row => row.id));
}

export interface DeletableSelection {
  /** IDs, die tatsächlich gelöscht werden dürfen. */
  deletable: number[];
  /** IDs, die als Keeper einer Gruppe geschützt sind. */
  skippedKeepers: number[];
  /** IDs, die in keiner Duplikatgruppe vorkommen (unbekannt/kein Duplikat). */
  unknown: number[];
}

/**
 * Filtert eine vom Client angeforderte ID-Liste gegen die serverseitig
 * ermittelten Duplikatgruppen. So kann ein fehlerhafter oder manipulierter
 * Client keinen Keeper (oder ein gar nicht doppeltes Diktat) löschen.
 */
export function filterDeletableIds<T extends DuplicateCandidate>(
  requestedIds: readonly number[],
  groups: readonly DuplicateGroup<T>[]
): DeletableSelection {
  const deletableSet = new Set(deletableDuplicateIds(groups));
  const keeperSet = new Set(groups.map(group => group.keeper.id));

  const unique = new Set<number>();
  for (const raw of requestedIds) {
    const id = Number(raw);
    if (Number.isInteger(id) && id > 0) unique.add(id);
  }

  const selection: DeletableSelection = { deletable: [], skippedKeepers: [], unknown: [] };
  for (const id of unique) {
    if (deletableSet.has(id)) selection.deletable.push(id);
    else if (keeperSet.has(id)) selection.skippedKeepers.push(id);
    else selection.unknown.push(id);
  }
  return selection;
}

export interface DuplicateSummary {
  groupCount: number;
  duplicateCount: number;
}

export function summarizeDuplicateGroups<T extends DuplicateCandidate>(
  groups: readonly DuplicateGroup<T>[]
): DuplicateSummary {
  return {
    groupCount: groups.length,
    duplicateCount: groups.reduce((sum, group) => sum + group.duplicates.length, 0),
  };
}

const STATUS_LABEL: Record<DuplicateStatus, string> = {
  pending: 'wartend',
  processing: 'in Bearbeitung',
  completed: 'fertig',
  error: 'fehlerhaft',
};

/**
 * Einheitliche Fehlermeldung für abgelehnte Uploads. Wird von beiden
 * Upload-Routen (`/api/import-dictation` und `/api/offline-dictations`)
 * verwendet, damit der Client denselben Text anzeigen kann.
 */
export function describeDuplicateUpload(existing: {
  id: number;
  status: DuplicateStatus;
  archived?: boolean | null;
}): string {
  const statusLabel = STATUS_LABEL[existing.status] ?? existing.status;
  const archiveNote = existing.archived ? ', archiviert' : '';
  return (
    `Für diese Auftragsnummer existiert bereits ein Diktat ` +
    `(#${existing.id}, ${statusLabel}${archiveNote}). Ein erneuter Upload ist ` +
    `nicht möglich – bitte den bestehenden Eintrag löschen oder die ` +
    `Duplikat-Ansicht verwenden.`
  );
}

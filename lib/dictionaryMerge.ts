/**
 * Wörterbuch-Zusammenführung — die eine Stelle, an der die Vorrang-Regel steht.
 *
 * Quellen und Vorrang (höchste zuerst): private > group > standard.
 * Der Modus 'alltag' schaltet alle Wörterbücher ab.
 *
 * Schlüssel ist `wrong.trim().toLowerCase()`: derselbe Fehlschreib-Name aus zwei
 * Quellen ist ein Eintrag, kein Duplikat.
 */

export type DictionarySet = 'alltag' | 'medical';

export type DictionarySource = 'private' | 'group' | 'standard';

/** Was das Modul von einem Eintrag braucht. */
export interface DictionaryEntryLike {
  wrong: string;
  correct: string;
}

/** Was ein zusammengeführter Eintrag trägt (Felder der drei Quellen vereinigt). */
export interface MergedDictionaryEntry extends DictionaryEntryLike {
  addedAt?: string;
  useInPrompt?: boolean;
  matchStem?: boolean;
  phoneticMinSimilarity?: number;
  category?: string;
  scope?: 'private' | 'group';
  groupId?: number;
  groupName?: string;
  source: DictionarySource;
}

export interface MergeDictionarySources {
  private?: DictionaryEntryLike[];
  group?: DictionaryEntryLike[];
  standard?: DictionaryEntryLike[];
  dictionarySet: DictionarySet;
}

function keyOf(entry: DictionaryEntryLike): string {
  return entry.wrong.trim().toLowerCase();
}

/**
 * Führt die drei Wörterbuch-Quellen zu einer Liste zusammen.
 *
 * - Innerhalb einer Quelle gewinnt der erste Eintrag; weitere gleiche Schlüssel
 *   werden verworfen und geloggt (die DB-Reihenfolge ist damit maßgeblich).
 * - Über Quellen hinweg gewinnt die höhere Priorität, ohne Warnung.
 * - Einträge behalten alle Felder; `source` wird ergänzt.
 */
export function mergeDictionary({
  private: privateEntries = [],
  group = [],
  standard = [],
  dictionarySet,
}: MergeDictionarySources): MergedDictionaryEntry[] {
  if (dictionarySet !== 'medical') {
    return [];
  }

  const sources: Array<[DictionarySource, DictionaryEntryLike[]]> = [
    ['private', privateEntries],
    ['group', group],
    ['standard', standard],
  ];

  const seen = new Set<string>();
  const merged: MergedDictionaryEntry[] = [];

  for (const [source, entries] of sources) {
    const seenInSource = new Set<string>();
    for (const entry of entries) {
      if (!entry?.wrong) continue;
      const key = keyOf(entry);
      if (seenInSource.has(key)) {
        console.warn(
          `[DictionaryMerge] Doppelter Eintrag "${entry.wrong}" in Quelle "${source}" — erster gewinnt`
        );
        continue;
      }
      seenInSource.add(key);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({ ...(entry as MergedDictionaryEntry), source });
    }
  }

  return merged;
}

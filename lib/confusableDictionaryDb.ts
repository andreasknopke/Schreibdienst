/**
 * DB-Funktionen für das Verwechslungs-Wörterbuch (global für alle Benutzer).
 * Tabelle: confusable_dictionary (ohne username — gilt systemweit).
 *
 * Format je Eintrag: ein geschriebenes Wort (`word`) und eine Liste möglicher
 * tatsächlich gesagter Wörter (`alternatives`, als JSON-Array gespeichert).
 */

import { NextRequest } from 'next/server';
import { query, execute, queryWithRequest, executeWithRequest } from './db';
import {
  CONFUSABLE_DICTIONARY_SEED,
  parseAlternatives,
  type ConfusableEntry,
} from './confusableDictionary';

interface ConfusableRow {
  word: string;
  alternatives: string | null;
}

// Tracking ob Tabelle+Seed schon geprüft wurde (pro Pool).
const tableCheckedPools = new Set<string>();

/** Akzeptiert JSON-Array oder (Alt-)Komma-Trennung. */
function parseStoredAlternatives(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) {
    try {
      return parseAlternatives(JSON.parse(trimmed));
    } catch {
      // fällt unten auf Text-Parsing zurück
    }
  }
  return parseAlternatives(trimmed);
}

async function ensureTable(request?: NextRequest): Promise<void> {
  const poolKey = request ? 'dynamic' : 'default';
  if (tableCheckedPools.has(poolKey)) return;

  const createSQL = `
    CREATE TABLE IF NOT EXISTS confusable_dictionary (
      id INT AUTO_INCREMENT PRIMARY KEY,
      word VARCHAR(500) NOT NULL,
      alternatives TEXT NOT NULL,
      added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY unique_word (word(191))
    )
  `;

  if (request) {
    await executeWithRequest(request, createSQL);
  } else {
    await execute(createSQL);
  }

  const countSQL = 'SELECT COUNT(*) as cnt FROM confusable_dictionary';
  let count: number;
  if (request) {
    const rows = await queryWithRequest<{ cnt: number }>(request, countSQL);
    count = rows[0]?.cnt ?? 0;
  } else {
    const rows = await query<{ cnt: number }>(countSQL);
    count = rows[0]?.cnt ?? 0;
  }

  if (count === 0) {
    console.log('[ConfusableDict] Tabelle leer, füge Seed-Daten ein...');
    await seedFromHardcoded(request);
  }

  tableCheckedPools.add(poolKey);
}

async function seedFromHardcoded(request?: NextRequest): Promise<void> {
  for (const entry of CONFUSABLE_DICTIONARY_SEED) {
    const sql = 'INSERT IGNORE INTO confusable_dictionary (word, alternatives) VALUES (?, ?)';
    const params = [entry.word, JSON.stringify(entry.alternatives)];
    if (request) {
      await executeWithRequest(request, sql, params);
    } else {
      await execute(sql, params);
    }
  }
  console.log('[ConfusableDict] Seed-Daten eingefügt:', CONFUSABLE_DICTIONARY_SEED.length, 'Einträge');
}

/** Alle Einträge laden. */
export async function getConfusableDictEntries(request?: NextRequest): Promise<ConfusableEntry[]> {
  try {
    await ensureTable(request);

    const sql = 'SELECT word, alternatives FROM confusable_dictionary ORDER BY word ASC';
    let rows: ConfusableRow[];
    if (request) {
      rows = await queryWithRequest<ConfusableRow>(request, sql);
    } else {
      rows = await query<ConfusableRow>(sql);
    }

    return rows.map((r) => ({
      word: r.word,
      alternatives: parseStoredAlternatives(r.alternatives),
    }));
  } catch (error) {
    console.error('[ConfusableDict] Fehler beim Laden, nutze Fallback:', error);
    return CONFUSABLE_DICTIONARY_SEED.map((e) => ({ ...e, alternatives: [...e.alternatives] }));
  }
}

/** Eintrag hinzufügen/überschreiben. */
export async function addConfusableDictEntry(
  request: NextRequest,
  word: string,
  alternatives: string[],
): Promise<{ success: boolean; error?: string }> {
  const wordTrimmed = (word || '').trim();
  const alts = parseAlternatives(alternatives);
  if (!wordTrimmed) return { success: false, error: 'Wort fehlt' };
  if (alts.length === 0) return { success: false, error: 'Mindestens eine Alternative angeben' };

  try {
    await ensureTable(request);
    await executeWithRequest(
      request,
      'INSERT INTO confusable_dictionary (word, alternatives) VALUES (?, ?) ON DUPLICATE KEY UPDATE alternatives = VALUES(alternatives)',
      [wordTrimmed, JSON.stringify(alts)],
    );
    console.log('[ConfusableDict] Eintrag gespeichert:', wordTrimmed, '→', alts.join(', '));
    return { success: true };
  } catch (error: any) {
    console.error('[ConfusableDict] Add error:', error);
    return { success: false, error: error.message };
  }
}

/** Eintrag löschen. */
export async function removeConfusableDictEntry(
  request: NextRequest,
  word: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    await ensureTable(request);
    const result = await executeWithRequest(
      request,
      'DELETE FROM confusable_dictionary WHERE word = ?',
      [word],
    );
    if ((result.affectedRows ?? 0) === 0) {
      return { success: false, error: 'Eintrag nicht gefunden' };
    }
    console.log('[ConfusableDict] Eintrag gelöscht:', word);
    return { success: true };
  } catch (error: any) {
    console.error('[ConfusableDict] Remove error:', error);
    return { success: false, error: error.message };
  }
}

/** Tabelle leeren und mit Seed neu befüllen. */
export async function resetConfusableDict(
  request: NextRequest,
): Promise<{ success: boolean; count: number; error?: string }> {
  try {
    await ensureTable(request);
    await executeWithRequest(request, 'DELETE FROM confusable_dictionary');
    await seedFromHardcoded(request);
    return { success: true, count: CONFUSABLE_DICTIONARY_SEED.length };
  } catch (error: any) {
    console.error('[ConfusableDict] Reset error:', error);
    return { success: false, count: 0, error: error.message };
  }
}

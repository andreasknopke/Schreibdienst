/**
 * Persistenz fuer das Stimmprofil eines Nutzers.
 *
 * Speichert in der config-Tabelle, exakt wie die benutzerdefinierten
 * Formattierungen (lib/promptOverrides.ts). Ein eigenes Table-Anlegen waere
 * unverhaeltnissmaessig: es geht um genau einen Wert pro Nutzer, und die
 * Migration in bestehende Installationen waere der teurere Teil.
 *
 * Das Profil ist ein 256-stelliger Vektor. Was der Nutzer damit teilt, ist
 * ausdruecklich keine Sprache, sondern eine nicht umkehrbare Zahlendarstellung
 * – aus dem Vektor laesst sich kein Audio rekonstruieren.
 */

import { NextRequest } from 'next/server';
import { getPoolForRequest } from '@/lib/db';

/** Groesse des Vektors. Muess zu lib/speakerGate.ts EMBEDDING_DIM passen. */
export const VOICEPRINT_DIM = 256;

function voiceprintKey(username: string): string {
  return `user_voiceprint:${username.toLowerCase()}`;
}

export interface VoiceprintRecord {
  /** L2-normierter Vektor. */
  embedding: number[];
  /** ISO-Zeitpunkt der letzten Aktualisierung. */
  updatedAt: string;
  /** Anzahl der fuer das Profil verwendeten Aufnahmen. */
  samplesUsed: number;
}

/**
 * Liest das Stimmprofil. Liefert undefined, wenn nachweislich keins angelegt ist.
 *
 * Ein Fehler beim Lesen wirft bewusst: "kein Profil" und "Profil nicht
 * abfragbar" sind zwei verschiedene Antworten, und die durften bisher nicht
 * verwechselt werden. Ein weicher Fehler fing die fruehere Fassung dieser
 * Funktion ab und lieferte undefined – die Seite hielt den Nutzer daraufhin
 * fuer unanlernt und schickte ihn zurueck in die Einlernphase, obwohl sein
 * Profil langst in der Datenbank stand.
 */
export async function getVoiceprintForUser(
  request: NextRequest,
  username: string
): Promise<VoiceprintRecord | undefined> {
  const db = await getPoolForRequest(request);
  const [rows] = await db.execute<any[]>(
    'SELECT config_value FROM config WHERE config_key = ?',
    [voiceprintKey(username)]
  );
  const value = (rows as any[])?.[0]?.config_value;
  if (!value) return undefined;
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  if (parsed && Array.isArray(parsed.embedding) && parsed.embedding.length === VOICEPRINT_DIM) {
    return parsed as VoiceprintRecord;
  }
  // Kappler oder halbvoller Eintrag (z.B. frueher Abbruch): wie "kein Profil".
  console.warn(`[Voiceprint] ungueltige Struktur fuer ${username}, ignoriere Eintrag`);
  return undefined;
}

/**
 * Speichert das Stimmprofil. Leeres Profil bedeutet Loeschen.
 *
 * Die Dimension wird vor dem Schreiben geprueft, damit ein halbes Embedding
 * nicht als funktionierendes Profil in die Datei kommt – der Fehler faellt
 * dann hier auf, nicht spaeter unbemerkt im Feld.
 */
export async function saveVoiceprintForUser(
  request: NextRequest,
  username: string,
  record: VoiceprintRecord | null
): Promise<void> {
  const db = await getPoolForRequest(request);
  const key = voiceprintKey(username);
  if (!record || !Array.isArray(record.embedding) || record.embedding.length === 0) {
    await db.execute('DELETE FROM config WHERE config_key = ?', [key]);
    return;
  }
  if (record.embedding.length !== VOICEPRINT_DIM) {
    throw new Error(`Stimmprofil hat ${record.embedding.length} statt ${VOICEPRINT_DIM} Werte`);
  }
  const content = JSON.stringify(record);
  await db.execute(
    `INSERT INTO config (config_key, config_value) VALUES (?, ?)
     ON DUPLICATE KEY UPDATE config_value = ?`,
    [key, content, content]
  );
}

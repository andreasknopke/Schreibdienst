/**
 * Normalisiert externe Datums-/Zeitangaben auf MySQL-taugliche Formate.
 *
 * Hintergrund: Das SpeaKING-XML liefert Werte so, wie .NET sie serialisiert –
 * also mit sieben Nachkommastellen und Offset, z. B.
 * `1952-05-24T00:00:00.0000000+02:00`. MySQL lehnt das mit
 * „Incorrect date value“ ab, und `new Date()` liefert dafür in JavaScript
 * `Invalid Date` (V8 akzeptiert nur genau drei Nachkommastellen). Deshalb
 * werden die Bestandteile hier per Regex gelesen statt über `Date` geparst.
 *
 * Bewusst ohne Datenbank-/Next-Abhängigkeit, damit die Logik isoliert
 * testbar bleibt.
 */

export interface ParsedDateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** ISO/.NET-Schreibweise, optional mit Zeit, Bruchteilen und Offset. */
const ISO_PATTERN =
  /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:[.,]\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** Deutsche Schreibweise: 24.05.1952 bzw. 24.05.1952 10:30:00. */
const GERMAN_PATTERN =
  /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

function toInt(value: string | undefined): number {
  return value ? parseInt(value, 10) : 0;
}

/**
 * Liest eine Datums-/Zeitangabe in ihre Bestandteile.
 * Gibt `null` zurück, wenn der Wert nicht interpretierbar ist.
 */
export function parseDateParts(value: unknown): ParsedDateParts | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (!raw) return null;

  const iso = ISO_PATTERN.exec(raw);
  if (iso) {
    return buildParts(
      toInt(iso[1]),
      toInt(iso[2]),
      toInt(iso[3]),
      toInt(iso[4]),
      toInt(iso[5]),
      toInt(iso[6]),
    );
  }

  const german = GERMAN_PATTERN.exec(raw);
  if (german) {
    return buildParts(
      toInt(german[3]),
      toInt(german[2]),
      toInt(german[1]),
      toInt(german[4]),
      toInt(german[5]),
      toInt(german[6]),
    );
  }

  return null;
}

function buildParts(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
): ParsedDateParts | null {
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  // Kalendertag validieren (verwirft z. B. den 31.02.).
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    return null;
  }
  return { year, month, day, hour, minute, second };
}

function pad(value: number): string {
  return value.toString().padStart(2, '0');
}

/**
 * Datum ohne Zeit → `YYYY-MM-DD` (für MySQL `DATE`, z. B. `patient_dob`).
 * Der Kalendertag bleibt unverändert: Ein Offset darf ein Geburtsdatum nicht
 * auf den Vor-/Folgetag verschieben.
 */
export function normalizeDateOnly(value: unknown): string | undefined {
  const parts = parseDateParts(value);
  if (!parts) return undefined;
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

/**
 * Datum mit Zeit → `YYYY-MM-DD HH:MM:SS` (für MySQL `DATETIME`, z. B.
 * `termin`). Die Uhrzeit wird als Wandzeit übernommen, so wie sie im
 * Quelldokument steht.
 */
export function normalizeDateTime(value: unknown): string | undefined {
  const parts = parseDateParts(value);
  if (!parts) return undefined;
  return `${normalizeDateOnly(value)} ${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
}

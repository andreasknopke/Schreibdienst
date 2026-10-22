/**
 * Persistierte Nutzer-Einstellung: Wo das Protokoll **Nicht eingebaut** erscheint.
 *
 * Bewusst ein **eigener** Schlüssel neben `schreibdienst:baustein-preview-location`:
 * Der Arzt kann die Baustein-Karte seitlich wollen (um Breite zu sparen) und das
 * Protokoll trotzdem zentral unter den Textfeldern, wo er den Text prüft. Ein
 * gemeinsamer Schlüssel würde beides immer zusammen bewegen.
 */
export type UnusedLogPosition = 'center' | 'side';

const STORAGE_KEY = 'schreibdienst:unused-location';
const DEFAULT_LOCATION: UnusedLogPosition = 'center';

/** Liest die gespeicherte Position; ohne Eintrag gilt `center`. */
export function getUnusedLocation(): UnusedLogPosition {
  if (typeof window === 'undefined') return DEFAULT_LOCATION;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === 'center' || stored === 'side' ? stored : DEFAULT_LOCATION;
  } catch {
    return DEFAULT_LOCATION;
  }
}

/** Speichert die Position und gibt sie zurück (für den React-State). */
export function setUnusedLocation(location: UnusedLogPosition): UnusedLogPosition {
  if (typeof window === 'undefined') return location;
  try {
    window.localStorage.setItem(STORAGE_KEY, location);
  } catch {
    // localStorage nicht verfügbar — nur im Speicher weiterleben lassen.
  }
  return location;
}

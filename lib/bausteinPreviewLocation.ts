/**
 * Persistierte Nutzer-Einstellung: Wo die Baustein-Vorschau erscheint.
 *
 * Ein Baustein lässt sich per Klick (Palette/Werkzeugleiste) oder per
 * Sprachbefehl („Vorlage …“) öffnen. Die Vorschau kann zentral im Editor oder
 * seitlich in der Werkzeugleiste erscheinen; die Wahl merkt sich die App im
 * Browser und behält sie über Sitzungen hinweg bei (gleiches Muster wie
 * `schreibdienst:vadThreshold` und `schreibdienst:targetWindowPattern`).
 */
export type BausteinLocation = 'center' | 'side';

const STORAGE_KEY = 'schreibdienst:baustein-preview-location';
const DEFAULT_LOCATION: BausteinLocation = 'center';

/** Liest die gespeicherte Position; ohne Eintrag gilt der Standard (zentral). */
export function getBausteinLocation(): BausteinLocation {
  if (typeof window === 'undefined') return DEFAULT_LOCATION;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === 'center' || stored === 'side' ? stored : DEFAULT_LOCATION;
  } catch {
    return DEFAULT_LOCATION;
  }
}

/** Speichert die Position und gibt sie zurück (für React-State-Synchronisierung). */
export function setBausteinLocation(location: BausteinLocation): BausteinLocation {
  if (typeof window === 'undefined') return location;
  try {
    window.localStorage.setItem(STORAGE_KEY, location);
  } catch {
    // localStorage nicht verfügbar (z. B. SSR) – nur im Speicher weiterleben lassen.
  }
  return location;
}

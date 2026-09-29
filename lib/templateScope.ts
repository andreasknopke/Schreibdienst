/**
 * Sichtbarkeit geteilter (Gruppen-/Abteilungs-)Bausteine.
 *
 * `GET /api/templates` liefert standardmäßig eigene UND geteilte Bausteine.
 * Ist ein eigener Baustein zusätzlich in eine Gruppe geteilt, tauchte er in
 * den Listen dadurch zweimal auf (einmal privat, einmal als Gruppen-Kopie).
 *
 * Deshalb werden vorerst nur die eigenen Bausteine geladen. Die geteilten
 * kommen wieder dazu, sobald die Dopplung sauber gelöst ist – dafür genügt es,
 * `SHOW_SHARED_TEMPLATES` auf `true` zu setzen; alle Ladestellen nutzen
 * `templatesListUrl()`.
 */
export const SHOW_SHARED_TEMPLATES = false;

/**
 * Sichtbarkeit der Komplexbriefe (🧩).
 *
 * Der Komplexbrief (mehrere Bausteine in fester Reihenfolge) wird in dieser
 * Form aktuell nicht genutzt. Ist das Flag `false`, werden alle Komplexbrief-
 * Elemente in der Oberfläche ausgeblendet (Werkzeugleiste, zentrale Verwaltung)
 * und der Erstellen-/Verwalten-Dialog nicht gerendert. Der Code bleibt erhalten
 * und wird durch Umstellen auf `true` wieder vollständig aktiviert.
 */
export const SHOW_COMPLEX_TEMPLATES = false;

/** URL der Baustein-Liste – berücksichtigt `SHOW_SHARED_TEMPLATES`. */
export function templatesListUrl(): string {
  return SHOW_SHARED_TEMPLATES ? '/api/templates' : '/api/templates?scope=private';
}

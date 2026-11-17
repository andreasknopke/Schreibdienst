/**
 * Nutzer-Aktivität über Diktat/Ereignisse melden.
 *
 * Die automatische Abmeldung richtet sich nach Inaktivität (siehe
 * `components/AuthProvider.tsx`). In einem Spracherkennungssystem ist die
 * entscheidende Aktivität aber das Sprechen bzw. die erkannte Äußerung – nicht
 * nur Maus/Tastatur. Deshalb feuern die Diktat-Pfade dieses Event, und der
 * AuthProvider setzt damit den Inaktivitäts-Timer zurück.
 */

export const USER_ACTIVITY_EVENT = 'schreibdienst:user-activity';

/** Als Nutzer-Aktivität werten (setzt den Inaktivitäts-Timer zurück). */
export function notifyUserActivity(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(USER_ACTIVITY_EVENT));
}

export const AUTO_LOGOUT_SUPPRESS_EVENT = 'schreibdienst:auto-logout-suppress';

let suppressAutoLogout = false;

/**
 * Automatische Abmeldung vorübergehend unterdrücken.
 *
 * Im aktiven Ziel-App-Modus diktiert der Nutzer fortlaufend in eine fremde
 * Anwendung. Dabei entstehen weder Maus-/Tastatur-Events in dieser Ansicht noch
 * zwingend erkannte Äußerungen im gleichen Takt – ein Auto-Logout würde mitten
 * im Diktat die Sitzung beenden. Deshalb kann der Ziel-App-Modus die automatische
 * Abmeldung komplett ausschalten, solange er aktiv ist.
 */
export function setAutoLogoutSuppressed(suppressed: boolean): void {
  if (typeof window === 'undefined') return;
  if (suppressAutoLogout === suppressed) return;
  suppressAutoLogout = suppressed;
  window.dispatchEvent(
    new CustomEvent(AUTO_LOGOUT_SUPPRESS_EVENT, { detail: { suppressed } })
  );
}

/** Aktuelle Unterdrückung der automatischen Abmeldung. */
export function isAutoLogoutSuppressed(): boolean {
  return suppressAutoLogout;
}

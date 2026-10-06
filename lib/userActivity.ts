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

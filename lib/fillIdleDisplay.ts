/**
 * Anzeige des **Leerlaufs** im Füll-Modus (Ticket 08).
 *
 * Der Zustandswechsel bleibt **faul**: Erst die nächste Äußerung setzt den
 * Baustein ein. Das ist Absicht — ein Zeitgeber, der von selbst Text schreibt
 * oder den Modus beendet, würde dem Arzt die Kontrolle über das Feld nehmen.
 *
 * Damit die Karte nicht „aktiv“ aussieht, während der Modus beim nächsten Wort
 * endet, gibt es einen **Anzeige**-Zeitgeber in der Seitenkomponente. Die
 * Rechnung dafür steht hier, damit sie ohne Browser prüfbar ist.
 */

/** Wortlaut der Anzeige, wenn die Leerlaufzeit abgelaufen ist. */
export const FILL_IDLE_NOTICE = 'abgelaufen — nächste Äußerung setzt ein';

/**
 * Restzeit bis zum Leerlauf in Millisekunden; `0`, wenn bereits abgelaufen.
 *
 * Bezugspunkt ist `lastValueAt` — die letzte Äußerung, die einen **Wert**
 * beigetragen hat. „ähm“ hält den Füll-Modus offen, verschiebt die Frist aber
 * nicht; genau so verhält sich auch die Zustandslogik (`isFillIdle` in
 * `lib/templateFillSession.ts`).
 */
export function fillIdleRemainingMs(
  lastValueAt: number,
  now: number,
  timeoutMs: number,
): number {
  return Math.max(0, lastValueAt + timeoutMs - now);
}

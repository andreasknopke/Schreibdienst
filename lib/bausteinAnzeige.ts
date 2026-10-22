/**
 * Wo der aktive Baustein angezeigt wird — **genau eine** Stelle.
 *
 * Es gibt zwei Anzeigen für denselben Baustein: die grüne Box (zentral) und die
 * Karte in der Werkzeugleiste (seitlich). Bis zum 22.10.2026 entschied jede
 * Anzeige für sich, ob sie erscheint. Nachdem Ticket 02 den Baustein auch
 * während des **Füll-Modus** aktiv machte, waren beide Bedingungen gleichzeitig
 * wahr: Der Arzt sah denselben Baustein zentral **und** in der Leiste.
 *
 * Deshalb entscheidet jetzt **eine** reine Funktion. Sie kann nur ein Ergebnis
 * liefern, also kann die Doppelung nicht wiederkehren — auch nicht, wenn später
 * eine dritte Anzeige dazukommt, ohne dass jemand an die anderen denkt.
 */

export type BausteinAnzeige = 'green-box' | 'card' | 'none';

export interface BausteinAnzeigeInput {
  /** Ein Baustein ist aktiv (auch während eines Füll-Modus). */
  hasActiveBaustein: boolean;
  /**
   * Eine Vorschau-Sicht existiert. Die Karte braucht sie; sie entsteht beim
   * Öffnen eines Bausteins und bei jedem Füll-Modus neu.
   */
  hasRecognition: boolean;
  /** Der Füll-Modus läuft: Die Karte zeigt dann die noch fehlenden Werte. */
  fillMode: boolean;
  /** Persistierte Einstellung des Arztes. */
  location: 'center' | 'side';
}

/**
 * Bestimmt die **eine** Anzeige.
 *
 * Reihenfolge ist die Aussage:
 *
 * 1. **Karte**, wenn ein Füll-Modus läuft (sie zeigt, was noch fehlt) oder der
 *    Arzt die seitliche Position gewählt hat.
 * 2. **Grüne Box**, wenn der Baustein aktiv ist und die Position zentral ist.
 * 3. Sonst nichts.
 *
 * Punkt 1 gewinnt bewusst gegen Punkt 2: Im Füll-Modus ist die Werte-Checkliste
 * die wichtigere Information, und die Karte wird dort ohnehin seitlich
 * eingeblendet.
 */
export function bausteinAnzeige(input: BausteinAnzeigeInput): BausteinAnzeige {
  if (input.hasRecognition && (input.fillMode || input.location === 'side')) {
    return 'card';
  }
  if (input.hasActiveBaustein && input.location === 'center') {
    return 'green-box';
  }
  return 'none';
}

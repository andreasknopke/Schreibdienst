/**
 * Wo der aktive Baustein angezeigt wird — **genau eine** Stelle (22.10.2026,
 * erweitert 26.10.2026).
 *
 * Es gibt zwei **Formen** derselben Anzeige:
 *
 * - **Grüne Box** — der aktive Baustein mit optionale Sätzen, „Audio
 *   automatisch“ und „Fertig“.
 * - **Karte** — dieselbe Sache, aber mit der Liste der Werte (im Füll-Modus
 *   zeigt sie, was noch fehlt).
 *
 * Und es gibt **zwei Orte**: zentral unter der Mikrofon-Box oder seitlich in
 * der Werkzeugleiste. Bis zum 26.10.2026 war der Ort der Karte fest verdrahtet
 * (Füll-Modus → immer seitlich), weshalb die Vorschau im Füll-Modus **blau**
 * und ohne Weg in die Mitte erschien — optisch eine zweite, parallele Anzeige
 * neben der grünen Box. Es ist derselbe Baustein, nur anders dargestellt.
 *
 * Deshalb entscheidet jetzt **eine** reine Funktion über Form **und** Ort. Sie
 * kann nur ein Ziel liefern, also kann die Doppelung nicht wiederkehren — auch
 * nicht, wenn später eine dritte Anzeige dazukommt, ohne dass jemand an die
 * anderen denkt.
 */

export type BausteinAnzeigeArt = 'green-box' | 'card' | 'none';

/** Zentral unter der Mikrofon-Box oder seitlich in der Werkzeugleiste. */
export type BausteinAnzeigePlace = 'center' | 'side';

export interface BausteinAnzeige {
  /** Welche Form gezeigt wird. `'none'` = gar nichts. */
  kind: BausteinAnzeigeArt;
  /** Wo sie steht. Bei `kind === 'none'` ohne Bedeutung. */
  place: BausteinAnzeigePlace;
}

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
  location: BausteinAnzeigePlace;
}

/**
 * Bestimmt **eine** Anzeige samt Ort.
 *
 * Reihenfolge ist die Aussage:
 *
 * 1. **Karte**, wenn ein Füll-Modus läuft (sie zeigt, was noch fehlt) oder der
 *    Arzt die seitliche Position gewählt hat — am **gewählten** Ort.
 * 2. **Grüne Box**, wenn der Baustein aktiv ist und die Position zentral ist.
 * 3. Sonst nichts.
 *
 * Punkt 1 gewinnt bewusst gegen Punkt 2: Im Füll-Modus ist die Werte-Checkliste
 * die wichtigere Information. Der **Ort** bleibt aber die Entscheidung des
 * Arztes — früher zwang der Füll-Modus die Karte auf die Seite.
 */
export function bausteinAnzeige(input: BausteinAnzeigeInput): BausteinAnzeige {
  if (input.hasRecognition && (input.fillMode || input.location === 'side')) {
    return { kind: 'card', place: input.location };
  }
  if (input.hasActiveBaustein && input.location === 'center') {
    return { kind: 'green-box', place: 'center' };
  }
  return { kind: 'none', place: input.location };
}

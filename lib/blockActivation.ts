/**
 * Wohin geht ein Diktat in einem Block? (geschärft 26.10.2026)
 *
 * Ein Block ist zunächst einmal Text: Es wird diktiert und der Text angehängt.
 * Nur **ein** Grund ändert das — der Baustein ist noch **offen** (Einfüge-Modus:
 * Füll-Modus, Vorschau, optionale Sätze). Dann gehört die Äußerung zu ihm.
 *
 * Der Bereich im KI-Chat („Abschnitt“ / „Ganzes Textfeld“ / „Ganzer Brief“)
 * spielt hier **nicht** mit: Er bestimmt, welchen Text eine **getippte**
 * Anfrage bearbeitet; das Mikrofon diktiert weiterhin normal (Wunsch
 * 26.10.2026).
 *
 * Der Blocktyp `'baustein'` allein sagt **nichts** über die Einarbeitung aus:
 * Nach „fertig“ bleibt der Block ein Baustein-Block (er kennt seine Vorlage
 * weiter), ist aber reiner Text. Wer dann hineindiktiert, will ergänzen, nicht
 * die Vorlage umschreiben (gemeldet 26.10.2026: der Block zeigte „Diktat“,
 * verschluckte den Text aber im Modellaufruf).
 */

export interface ActivatableBlock {
  type: 'baustein' | 'freitext';
  templateId?: number;
}

export type BlockDictationTarget = 'integrate' | 'append';

export interface BlockDictationContext {
  /**
   * ID des gerade **offenen** Bausteins, `null` = keiner. Nach „fertig“ ist
   * hier `null`, auch wenn der Block seine `templateId` noch trägt.
   */
  openBausteinId: number | null;
}

/** Bestimmt, ob dieses Diktat per KI eingearbeitet wird oder Text anhängt. */
export function blockDictationTarget(
  block: ActivatableBlock | undefined,
  context: BlockDictationContext,
): BlockDictationTarget {
  if (!block) return 'append';
  if (block.type !== 'baustein' || context.openBausteinId === null) return 'append';
  // Fremder Baustein-Block bei offenem Baustein: Der Arzt hat den Baustein
  // gewechselt, ohne den anderen zu schließen — der Text gehört dorthin, wo er
  // steht, also angehängt.
  if (typeof block.templateId === 'number' && block.templateId !== context.openBausteinId) {
    return 'append';
  }
  return 'integrate';
}

/**
 * Was passiert, wenn der Arzt in einen Block klickt? (gemeldet 23.10.2026)
 *
 * Fehlerbild: Zwei Vorlagen eingesetzt. Danach in den Block der ersten Vorlage
 * geklickt und diktieren wollen — der Text lief wieder in die
 * LLM-Einarbeitung statt frei ins Feld. Bei der zuletzt eingesetzten Vorlage
 * war es umgekehrt: Dort *will* man ergänzen.
 *
 * Ursache: Der Klick setzte nur `activeBlockId`. Der Lebenszyklus zeigte
 * weiterhin auf den zuletzt eingesetzten Baustein, und `autoIntegrate` blieb an.
 * Der nächste Diktat-Stopp ging deshalb an `applyTemplateChanges`.
 *
 * Deshalb entscheidet jetzt der **angeklickte Block**, in welchem Modus
 * diktiert wird:
 *
 * - **Baustein-Block** → Einarbeitung in *diesen* Baustein (ergänzen).
 * - **Freitext-Block** → freies Diktat, keine Einarbeitung.
 *
 * Ohne Baustein-Bezug (`templateId` fehlt) bleibt es freies Diktat: Ein Block,
 * der keine Vorlage kennt, kann nicht eingearbeitet werden.
 */

export type BlockActivation =
  | { kind: 'integrate'; templateId: number }
  | { kind: 'freitext' };

export interface ActivatableBlock {
  type: 'baustein' | 'freitext';
  templateId?: number;
}

/** Bestimmt den Diktat-Modus für den angeklickten Block. */
export function blockActivation(block: ActivatableBlock | undefined): BlockActivation {
  if (!block) return { kind: 'freitext' };
  if (block.type === 'baustein' && typeof block.templateId === 'number') {
    return { kind: 'integrate', templateId: block.templateId };
  }
  return { kind: 'freitext' };
}

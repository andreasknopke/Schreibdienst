/**
 * Wie kommt der Arzt in einen Block? (gemeldet 23.10.2026)
 *
 * Es gibt **zwei** Wege, und sie bedeuten seit dieser Änderung
 * Unterschiedliches:
 *
 * - **Klick ins Textfeld** → normales Diktat. Auch ein abgeschlossener
 *   („fertiger“) Baustein ist danach wieder Text, den man frei ergänzen kann.
 *   Vorher schaltete der Klick die KI-Einarbeitung ein — der Baustein begann
 *   also wieder im Modus „Baustein bearbeiten“, obwohl der Arzt nur diktieren
 *   wollte.
 * - **Stern-Button rechts über dem Textfeld** → „Baustein bearbeiten“: Das
 *   Diktat wird per LLM in *diesen* Baustein eingearbeitet.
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

/**
 * Wie der Arzt den Block betreten hat.
 *
 * - `diktat` – Klick ins Textfeld (Default): immer freies Diktat.
 * - `bearbeiten` – Stern-Button: KI-Einarbeitung in den Baustein.
 */
export type BlockIntent = 'diktat' | 'bearbeiten';

/** Bestimmt den Diktat-Modus für den Block, den der Arzt betritt. */
export function blockActivation(
  block: ActivatableBlock | undefined,
  intent: BlockIntent = 'diktat',
): BlockActivation {
  if (!block || intent !== 'bearbeiten') return { kind: 'freitext' };
  if (block.type === 'baustein' && typeof block.templateId === 'number') {
    return { kind: 'integrate', templateId: block.templateId };
  }
  return { kind: 'freitext' };
}

/** Bietet dieser Block den Stern-Button „Baustein bearbeiten“ an? */
export function canEditBaustein(block: ActivatableBlock | undefined): boolean {
  return blockActivation(block, 'bearbeiten').kind === 'integrate';
}

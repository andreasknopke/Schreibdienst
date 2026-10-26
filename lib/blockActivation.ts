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
 * - **Stern-Button rechts über dem Textfeld** → „bearbeiten“: Das Diktat wird
 *   per LLM in den vorhandenen Text eingearbeitet — bei einem Baustein in
 *   diesen Baustein, bei reinem Freitext in diesen Text. Der Stern steht
 *   deshalb an **jedem** Block (Wunsch 23.10.2026): „Ich diktiere einen
 *   Befund, fällt mir später etwas ein“ ist genau der Freitext-Fall.
 *
 * Der Stern erscheint aber erst, wenn der Block **Text enthält** — aus Diktat
 * oder aus der Vorlage (Wunsch 26.10.2026). Ohne Text gibt es nichts
 * einzuarbeiten; der Knopf wäre nur eine leere Zusage.
 */

export type BlockActivation =
  | { kind: 'integrate'; templateId?: number }
  | { kind: 'freitext' };

export interface ActivatableBlock {
  type: 'baustein' | 'freitext';
  templateId?: number;
}

/**
 * Wie der Arzt den Block betreten hat.
 *
 * - `diktat` – Klick ins Textfeld (Default): immer freies Diktat.
 * - `bearbeiten` – Stern-Button: KI-Einarbeitung in den vorhandenen Text.
 */
export type BlockIntent = 'diktat' | 'bearbeiten';

/** Bestimmt den Diktat-Modus für den Block, den der Arzt betritt. */
export function blockActivation(
  block: ActivatableBlock | undefined,
  intent: BlockIntent = 'diktat',
): BlockActivation {
  if (!block || intent !== 'bearbeiten') return { kind: 'freitext' };
  // Ein Baustein-Block kennt seine Vorlage; Freitext bringt keine mit und wird
  // anhand seines eigenen Textes eingearbeitet.
  if (block.type === 'baustein' && typeof block.templateId === 'number') {
    return { kind: 'integrate', templateId: block.templateId };
  }
  return { kind: 'integrate' };
}

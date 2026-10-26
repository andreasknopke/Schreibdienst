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

/**
 * Wohin geht ein Diktat, das **nicht** über den Stern kam?
 *
 * `'integrate'` = das Modell arbeitet die Äußerung ein, `'append'` = der Text
 * wird angehängt (normales Diktat).
 *
 * Der Unterschied zum Typ `'baustein'` ist der Punkt: **Ein Block ist kein
 * offener Baustein.** Nach „fertig“ bleibt der Block `type: 'baustein'` (er
 * kennt seine Vorlage weiter, damit der Stern ihn später wieder einarbeiten
 * kann), aber der Baustein ist geschlossen. Wer dann in den Block klickt,
 * will diktieren — nicht die Vorlage umschreiben (gemeldet 26.10.2026: der
 * Block zeigte „Diktat“, verschluckte den Text aber im Modellaufruf).
 */
export type BlockDictationTarget = 'integrate' | 'append';

export interface BlockDictationContext {
  /** Der Stern ist für **genau diesen** Block eingeschaltet („bearbeiten“). */
  starArmed: boolean;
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
  if (context.starArmed) return 'integrate';
  if (block.type !== 'baustein' || context.openBausteinId === null) return 'append';
  // Fremder Baustein-Block bei offenem Baustein: Der Arzt hat den Baustein
  // gewechselt, ohne den anderen zu schließen — der Text gehört dorthin, wo er
  // steht, also angehängt.
  if (typeof block.templateId === 'number' && block.templateId !== context.openBausteinId) {
    return 'append';
  }
  return 'integrate';
}

/**
 * Wie kommt der Arzt in einen Block? (gemeldet 23.10.2026, geschärft 26.10.2026)
 *
 * Ein Block hat **zwei** erlaubte Zustände, und der Weg hinein entscheidet,
 * welcher gilt:
 *
 * - **Klick ins Textfeld** → normales Diktat. Der Block ist Text wie jeder
 *   andere: angehängt, nichts umgeschrieben.
 * - **Stern-Button rechts über dem Textfeld** → „bearbeiten“: Das Diktat wird
 *   per LLM in den vorhandenen Blocktext eingearbeitet — **unabhängig davon,
 *   ob der Block aus einer Vorlage stammt**. Es gibt genau eine solche
 *   Einarbeitung; sie ist dieselbe wie bei reinem Freitext.
 *
 * Der **Einfüge-Modus** („Aktiver Baustein“: Füll-Modus, Vorschau, optionale
 * Sätze) gehört dagegen **nicht** hierher, sondern zum offenen Baustein: Er
 * gilt nur, solange der Baustein geführt wird, und endet mit „fertig“,
 * „abbrechen“ oder dem Schließen. Danach ist der Baustein-Block reiner Text.
 *
 * Deshalb kennt diese Funktion **keine** Sonderbehandlung für Bausteine: Ein
 * Block, der seine `templateId` noch trägt, ist trotzdem erst einmal Text. Die
 * Einordnung „wird gerade eingearbeitet?“ steht in `blockDictationTarget`,
 * weil sie den offenen Baustein braucht.
 *
 * Der Stern erscheint erst, wenn der Block **Text enthält** — aus Diktat oder
 * aus der Vorlage (Wunsch 26.10.2026). Ohne Text gibt es nichts einzuarbeiten;
 * der Knopf wäre nur eine leere Zusage.
 */

export type BlockActivation =
  /** Normal diktieren — der Standardweg. */
  | { kind: 'dictate' }
  /** „Bearbeiten“ (Stern): KI-Einarbeitung in den Blocktext. */
  | { kind: 'edit' };

export interface ActivatableBlock {
  type: 'baustein' | 'freitext';
  templateId?: number;
}

/**
 * Wie der Arzt den Block betreten hat.
 *
 * - `diktat` – Klick ins Textfeld (Default): immer freies Diktat.
 * - `bearbeiten` – Stern-Button: KI-Einarbeitung in den vorhandenen Blocktext.
 */
export type BlockIntent = 'diktat' | 'bearbeiten';

/** Bestimmt, was der Klick in den Block bedeutet. */
export function blockActivation(
  block: ActivatableBlock | undefined,
  intent: BlockIntent = 'diktat',
): BlockActivation {
  // Ohne Block gibt es nichts zu bearbeiten — der Klick bleibt Diktat.
  if (!block || intent !== 'bearbeiten') return { kind: 'dictate' };
  return { kind: 'edit' };
}

/**
 * Wohin geht ein Diktat, das **nicht** über den Stern kam?
 *
 * `'integrate'` = das Modell arbeitet die Äußerung ein, `'append'` = der Text
 * wird angehängt (normales Diktat).
 *
 * Der Unterschied zum Typ `'baustein'` ist der Punkt: **Ein Block ist kein
 * offener Baustein.** Nach „fertig“ bleibt der Block `type: 'baustein'` (er
 * kennt seine Vorlage weiter — nötig für den Stern, der den Block als
 * Vorlagen-Baustein wiedererkennt), aber der Einfüge-Modus ist beendet. Wer
 * dann in den Block diktiert, will Text ergänzen — nicht die Vorlage
 * umschreiben (gemeldet 26.10.2026: der Block zeigte „Diktat“, verschluckte
 * den Text aber im Modellaufruf).
 *
 * Reihenfolge ist die Aussage: Der **Stern** gewinnt immer — er ist der
 * ausdrückliche Wunsch, den Text umzuschreiben. Erst danach zählt, ob der
 * Baustein noch offen ist.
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

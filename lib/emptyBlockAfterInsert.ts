/**
 * Entscheidung: leerer Freitext-Block **jetzt**, **später** oder **gar nicht**?
 *
 * Nach „fertig“ soll hinter dem eingesetzten Baustein ein leerer Block stehen,
 * damit weiteres Diktat normalen Text ergibt statt per LLM in die Vorlage zu
 * laufen.
 *
 * Im **Block-Modus** ist das unproblematisch: Es gibt bereits Blöcke, der
 * eingesetzte ist der Anker. Im **Textstrom-Modus** gibt es noch keine Blöcke —
 * der vorhandene Text wird zum ersten Freitext-Block und der neue kommt dahinter.
 * Dafür muss der Text aber **im Feld stehen**.
 *
 * Genau das ist nicht immer der Fall: Enthält der Baustein
 * **Klammer-Einschübe**, wird sein Text bis zum Ende der **Einarbeitung**
 * zurückgehalten (die Anzeige soll nicht kurz die Klammer-Fassung zeigen). Das
 * Feld ist dann noch leer, und „jetzt anlegen“ hieße: den Block überspringen.
 * Er entstünde nie (gemeldet 23.10.2026).
 *
 * Deshalb: `wait` — und der Aufrufer versucht es nach dem Schreiben erneut.
 */
export type EmptyBlockDecision = 'create' | 'wait' | 'skip';

export interface EmptyBlockInput {
  /** Läuft der Editor im Mehr-Baustein-Modus? */
  multiBlock: boolean;
  /** Der aktuelle Feldinhalt. */
  fieldText: string;
  /** Ist ein Baustein zurückgehalten, weil seine Einarbeitung noch läuft? */
  deferredPending: boolean;
}

export function decideEmptyBlock(input: EmptyBlockInput): EmptyBlockDecision {
  if (input.multiBlock) return 'create';
  if (input.fieldText.trim()) return 'create';
  if (input.deferredPending) return 'wait';
  return 'skip';
}

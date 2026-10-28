/**
 * textInsertion — Cursor-/Einfüge-Logik als tiefes Modul.
 *
 * Die zentrale Invariante: „eine gespeicherte Einfügeposition gehört nur dann
 * zum aktuellen Text, wenn die Textlänge seit der Speicherung unverändert ist"
 * (Stale-Check). Vorher musste das jeder Caller in `page.tsx` selbst prüfen;
 * jetzt ist es Teil des Interfaces (`isInsertionSelectionStale`).
 *
 * `insertTextAtSelection` fügt Text an einer (gespeicherten) Position ein,
 * behandelt Trennzeichen-Logik an den Rändern und liefert die neue Caret-
 * Position sowie die eingefügten Bereichsgrenzen (für Format-Remapping)
 * zurück. Keine React-Abhängigkeit — reine Funktionen, direkt testbar.
 */

/** Eine Caret-Position oder Auswahl in logischen Text-Offsets. */
export interface CaretSelection {
  start: number;
  end: number;
  direction: 'forward' | 'backward' | 'none';
}

/** Ergebnis einer Text-Einfügung: neuer Text + neue Selection + eingefügter Bereich. */
export interface TextInsertionResult {
  text: string;
  selection: CaretSelection;
  insertedStart: number;
  insertedEnd: number;
}

/** Standard-Selection: Caret am Textende (Einfügen anhängen). */
export function getDefaultSelection(text: string): CaretSelection {
  return {
    start: text.length,
    end: text.length,
    direction: 'none',
  };
}

/**
 * Hängt einen **fertigen Block** (Vorlage, Baustein) ans Textende an und setzt
 * den Caret dorthin — unabhängig davon, wo der Cursor gerade steht.
 *
 * Eigene Funktion, obwohl sie dasselbe tut wie
 * `insertTextAtSelection(existing, block, getDefaultSelection(existing))`:
 * Der Name sagt die Absicht, und die Absicht ist eine Invariante. Blöcke werden
 * im gesamten Diktatfluss hinten angehängt (der Textlauf kennt nur „anhängen“).
 * Wird beim Einsetzen der Cursor beachtet, laufen Feld und Textlauf auseinander,
 * sobald der Cursor nicht am Ende steht — und er steht häufig nicht dort: Nach
 * einem externen Schreibvorgang fällt die DOM-Selection im Browser auf 0
 * zusammen. Der nächste Block landete dann **vor** dem ersten.
 */
export function appendBlockAtEnd(existing: string, block: string): TextInsertionResult {
  return insertTextAtSelection(existing, block, getDefaultSelection(existing));
}

/**
 * Stale-Check: Prüft, ob eine gespeicherte Einfügeposition noch zum
 * aktuellen Text passt.
 *
 * Grund: Wurde der Text zwischen Speicherung und Einfügen verändert
 * (z. B. durch Vollersetzung, Feld-Alias `befund`/`transcript` oder eine
 * Korrektur), zeigt die gespeicherte Position mitten in einen anderen
 * Text — dann darf nicht dort eingefügt, sondern muss ans Ende angehängt
 * werden, sonst landet neuer Text mitten im Dokument.
 *
 * @param storedTextLength Textlänge zum Zeitpunkt der Speicherung (undefined = unbekannt/immer gültig)
 * @param currentText      aktueller Feldtext
 */
export function isInsertionSelectionStale(
  storedTextLength: number | undefined,
  currentText: string,
): boolean {
  return storedTextLength !== undefined && storedTextLength !== currentText.length;
}

/**
 * Dezimalkomma an einer Textfuge: „…18“ + „,5“ oder „…18,“ + „5“.
 *
 * Bei wortweisem Diktat (`VOXTRAL_LOCAL_URL2`) landen Vorkomma- und
 * Nachkommateil oft in getrennten Chunks. Ein Dezimalkomma klebt an seiner
 * Ziffer, ein Satzkomma folgt auf einen Buchstaben – daran lässt sich die Fuge
 * ohne Wörterbuchwissen unterscheiden. Ein Trenner würde „18, 5“ ergeben.
 */
export function isDecimalNumberJunction(before: string, after: string): boolean {
  const left = before.trimEnd();
  const right = after.trimStart();
  if (!left || !right) return false;
  if (/\d$/.test(left) && /^,\s*\d/.test(right)) return true;
  return /\d,$/.test(left) && /^\d/.test(right);
}

/** Entfernt ein Leerzeichen hinter einem führenden Dezimalkomma („, 5“ → „,5“). */
function stripSpaceAfterLeadingDecimalComma(text: string): string {
  return text.replace(/^,\s+(?=\d)/, ',');
}

/**
 * Fügt zwei Textstücke an einer Dezimalkomma-Fuge ohne Trenner zusammen
 * („…18“ + „, 5“ → „…18,5“). Gibt `null` zurück, wenn keine Dezimalkomma-Fuge
 * vorliegt.
 */
export function joinAtDecimalJunction(before: string, after: string): string | null {
  if (!isDecimalNumberJunction(before, after)) return null;
  return `${before.trimEnd()}${stripSpaceAfterLeadingDecimalComma(after.trimStart())}`;
}

/** Satzzeichen beginnen nie mit einem Trenner davor. */
const LEADING_PUNCTUATION = /^[,.;:!?)\]]/;

/**
 * Dezimalkomma an einer Position: Ziffer davor, Ziffer danach („18,5“).
 * Ein Satzkomma folgt dagegen auf einen Buchstaben oder Leerraum.
 */
export function isDecimalCommaAt(text: string, index: number): boolean {
  return text[index] === ','
    && /\d/.test(text[index - 1] ?? '')
    && /\d/.test(text[index + 1] ?? '');
}

/**
 * Hängt einen fertigen Baustein an den laufenden Diktattext an.
 * Kein Trennzeichen, wenn der bisherige Text schon mit Leerraum endet oder der
 * Baustein selbst mit einem Umbruch beginnt – so kann eine Vorlage bewusst mit
 * einer neuen Zeile bzw. einem Absatz anfangen. Auch an einer Dezimalkomma-Fuge
 * („18,“ + „5“) steht kein Trenner, sonst entsteht „18, 5“.
 */
export function appendVoiceBlock(base: string, inserted: string): string {
  const decimalJunction = joinAtDecimalJunction(base, inserted);
  if (decimalJunction !== null) return decimalJunction;
  const separator = !base || /[\s]$/.test(base) || /^\s/.test(inserted) ? '' : ' ';
  return `${base}${separator}${inserted}`;
}

/**
 * Fügt `incomingText` an der gegebenen Selection in `existing` ein.
 *
 * Rand-Regeln:
 * - Führende horizontale Leerzeichen des eingefügten Texts werden entfernt
 *   (Zeilenumbrüche bleiben).
 * - Trenn-Leerzeichen werden nur gesetzt, wenn an den Nahtstellen noch keines
 *   (und kein Zeilenumbruch / kein anschließendes Satzzeichen) steht.
 * - Die neue Selection ist der Caret unmittelbar nach dem eingefügten Text.
 */
export function insertTextAtSelection(
  existing: string,
  incomingText: string,
  selection?: CaretSelection | null,
): TextInsertionResult {
  // Führende horizontale Leerzeichen entfernen, aber Zeilenumbrüche bewahren
  const normalizedIncomingText = incomingText.replace(/^[^\S\n]+/, '');
  const baseSelection = selection ?? getDefaultSelection(existing);
  const start = Math.max(0, Math.min(baseSelection.start, existing.length));
  const end = Math.max(start, Math.min(baseSelection.end, existing.length));

  if (!normalizedIncomingText) {
    return {
      text: existing,
      selection: baseSelection,
      insertedStart: start,
      insertedEnd: end,
    };
  }

  const before = existing.slice(0, start);
  const after = existing.slice(end);
  const decimalJunction = isDecimalNumberJunction(before, normalizedIncomingText);
  const incoming = decimalJunction
    ? stripSpaceAfterLeadingDecimalComma(normalizedIncomingText)
    : normalizedIncomingText;
  const needsPrefixSeparator = before.length > 0
    && !before.endsWith('\n')
    && !before.endsWith(' ')
    && !incoming.startsWith('\n')
    && !LEADING_PUNCTUATION.test(incoming)
    && !decimalJunction;
  const prefix = needsPrefixSeparator ? ' ' : '';
  const inserted = `${before}${prefix}${incoming}`;
  const insertedStart = before.length + prefix.length;
  const insertedEnd = insertedStart + incoming.length;
  const caretIndex = inserted.length;

  if (!after) {
    return {
      text: inserted,
      selection: {
        start: caretIndex,
        end: caretIndex,
        direction: 'none',
      },
      insertedStart,
      insertedEnd,
    };
  }

  const needsSuffixSeparator = !inserted.endsWith('\n')
    && !inserted.endsWith(' ')
    && !after.startsWith('\n')
    && !after.startsWith(' ')
    && !/^[,.;:!?)]/.test(after);

  return {
    text: `${inserted}${needsSuffixSeparator ? ' ' : ''}${after}`,
    selection: {
      start: caretIndex,
      end: caretIndex,
      direction: 'none',
    },
    insertedStart,
    insertedEnd,
  };
}

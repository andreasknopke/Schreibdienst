/**
 * Kleine, dependency-freie Wort-Ähnlichkeit für **verhörte Wörter**.
 *
 * Anwendungsfall: Diktat/STT hört eine Beschriftung leicht falsch („Schuber“
 * statt „Schober“, „Ort“ statt „Ott“). Beim Einsetzen der Werte in einen
 * Baustein soll so ein verhörtes Wort als *Beschriftung* erkannt – und damit
 * **nicht** als Inhalt in den Befund geschrieben – werden.
 *
 * Bewusst NICHT wird `lib/phoneticMatch.ts` (Kölner Phonetik + Levenshtein)
 * verwendet: das zieht `diff` und die Wörterbuch-Logik in den Client-Bundle.
 * Hier genügt die Einschränkung auf maximal eine Editier-Operation – das ist
 * genau der typische Verhörer-Fall (ein Buchstabe vertauscht/ergänzt) und
 * erzeugt kaum Fehltreffer.
 */

/** Normalisiert ein Wort für den Vergleich: klein, nur Buchstaben/Ziffern. */
export function normalizeWord(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/** Länge der kürzeren Zeichenkette, ab der Fuzzy-Vergleiche sinnvoll sind. */
export const MIN_FUZZY_WORD_LENGTH = 3;

/**
 * `true`, wenn `a` in höchstens einer Editier-Operation (Einfügen, Löschen,
 * Ersetzen) aus `b` entsteht. Umlaute werden vorher kleingeschrieben, sind aber
 * eigenständige Zeichen („öß“ ≠ „os“).
 */
export function isWithinOneEdit(a: string, b: string): boolean {
  const x = normalizeWord(a);
  const y = normalizeWord(b);

  if (x === y) return true;
  if (Math.abs(x.length - y.length) > 1) return false;

  let i = 0;
  let j = 0;
  let edits = 0;

  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      i += 1;
      j += 1;
      continue;
    }

    edits += 1;
    if (edits > 1) return false;

    if (x.length > y.length) i += 1;
    else if (x.length < y.length) j += 1;
    else {
      i += 1;
      j += 1;
    }
  }

  if (i < x.length || j < y.length) edits += 1;
  return edits <= 1;
}

/**
 * `true`, wenn zwei Wörter als „dasselbe Wort, nur verhört“ gelten:
 * exakt gleich (normalisiert) oder höchstens eine Editier-Operation entfernt.
 *
 * Sehr kurze Wörter (< {@link MIN_FUZZY_WORD_LENGTH}) werden nur bei exakter
 * Gleichheit akzeptiert – „Ott“/„Ort“ ist der Grenzfall, den wir zulassen
 * wollen, „am“/„an“ dagegen nicht.
 */
export function isSimilarWord(a: string, b: string): boolean {
  const x = normalizeWord(a);
  const y = normalizeWord(b);
  if (!x || !y) return false;
  if (x === y) return true;
  if (Math.min(x.length, y.length) < MIN_FUZZY_WORD_LENGTH) return false;
  return isWithinOneEdit(x, y);
}

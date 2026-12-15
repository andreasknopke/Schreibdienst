import { numToWord } from 'num-words-de';

/**
 * Wandelt ausgeschriebene deutsche Zahlwörter in Ziffern um.
 *
 * Hintergrund: Das zweite Online-Modell (`VOXTRAL_LOCAL_URL2`) schreibt Zahlen
 * grundsätzlich als Wort aus („zweiundzwanzig Milligramm“). Für den Befund ist
 * die Ziffernschreibweise gewünscht („22 Milligramm“).
 *
 * Das Vokabular (Einer, Zehner, Hunderter) wird aus dem MIT-lizenzierten Paket
 * `num-words-de` erzeugt; die Komposition über Tausend/Million/Milliarde und die
 * Textanalyse (Wortgrenzen, Komma-Dezimalzahlen, Artikel „ein/eine“) passiert hier.
 */

const THOUSAND_WORD = 'tausend';
const HUNDRED_WORD = 'hundert';
const DECIMAL_WORD = 'komma';

/** Skalenwörter inkl. Wert; längere Variante zuerst, damit „millionen“ nicht als „million“ endet. */
const SCALE_WORDS: ReadonlyArray<{ word: string; value: number }> = [
  { word: 'milliarden', value: 1_000_000_000 },
  { word: 'milliarde', value: 1_000_000_000 },
  { word: 'millionen', value: 1_000_000 },
  { word: 'million', value: 1_000_000 },
];

/** „ein/eine/…“ ist für sich genommen ein Artikel – nur in Komposita eine Zahl. */
const INDEFINITE_ONE_WORDS = new Set(['ein', 'eine', 'einen', 'einem', 'einer', 'eines']);

/** Ziffernwörter für Nachkommastellen („zwei Komma fünf“ → „2,5“). */
const DIGIT_WORDS = new Map<string, string>();

/** 0–999 als Nachschlagetabelle, erzeugt aus `num-words-de`. */
const SMALL_NUMBER_WORDS = new Map<string, number>();

for (let value = 0; value <= 999; value += 1) {
  const word = numToWord(value).trim().toLowerCase();
  if (word) SMALL_NUMBER_WORDS.set(word, value);
  if (value <= 9 && word) DIGIT_WORDS.set(word, String(value));
}

// `numToWord` liefert für 0 einen leeren String.
SMALL_NUMBER_WORDS.set('null', 0);
DIGIT_WORDS.set('null', '0');

function findEarliestScaleWord(word: string): { index: number; length: number; value: number } | null {
  let best: { index: number; length: number; value: number } | null = null;

  for (const { word: scaleWord, value } of SCALE_WORDS) {
    const index = word.indexOf(scaleWord);
    if (index < 0) continue;
    if (
      !best ||
      index < best.index ||
      (index === best.index && scaleWord.length > best.length)
    ) {
      best = { index, length: scaleWord.length, value };
    }
  }

  return best;
}

/** Zerlegt 0–999 („einhundertdreiundzwanzig“, „hundert“, „dreißig“). */
function parseSmallGroup(word: string): number | null {
  if (!word) return 0;

  const direct = SMALL_NUMBER_WORDS.get(word);
  if (direct !== undefined) return direct;

  const hundredIndex = word.indexOf(HUNDRED_WORD);
  if (hundredIndex >= 0) {
    const prefix = word.slice(0, hundredIndex);
    const rest = word.slice(hundredIndex + HUNDRED_WORD.length);
    const hundreds =
      prefix === '' || INDEFINITE_ONE_WORDS.has(prefix) ? 1 : SMALL_NUMBER_WORDS.get(prefix);
    if (hundreds === undefined || hundreds < 1 || hundreds > 9) return null;
    const remainder = parseSmallGroup(rest);
    if (remainder === null || remainder > 99) return null;
    return hundreds * 100 + remainder;
  }

  return null;
}

/**
 * Zahlwort vor einem Skalenwort: „(eine) Million“, „eintausend“, „zweitausend“.
 * Ohne Präfix oder mit Artikel ergibt sich 1.
 */
function parseScaleCount(prefix: string): number | null {
  if (!prefix) return 1;
  if (INDEFINITE_ONE_WORDS.has(prefix)) return 1;
  return parseSmallGroup(prefix);
}

/** Zerlegt 0–999999 über „tausend“. */
function parseBelowMillion(word: string): number | null {
  const thousandIndex = word.indexOf(THOUSAND_WORD);
  if (thousandIndex >= 0) {
    const prefix = word.slice(0, thousandIndex);
    const rest = word.slice(thousandIndex + THOUSAND_WORD.length);
    const thousands = parseScaleCount(prefix);
    if (thousands === null || thousands === 0) return null;
    const remainder = parseSmallGroup(rest);
    if (remainder === null) return null;
    return thousands * 1000 + remainder;
  }

  return parseSmallGroup(word);
}

/** Zerlegt beliebige Zahlwörter inkl. Million/Milliarde. */
function parseNumberWord(word: string): number | null {
  if (!word) return null;

  const scale = findEarliestScaleWord(word);
  if (scale) {
    const prefix = word.slice(0, scale.index);
    const rest = word.slice(scale.index + scale.length);
    const count = parseScaleCount(prefix);
    if (count === null) return null;
    const remainder = rest ? parseNumberWord(rest) : 0;
    if (remainder === null) return null;
    return count * scale.value + remainder;
  }

  return parseBelowMillion(word);
}

/** Wandelt ein einzelnes deutsches Zahlwort (z. B. „neunundneunzig“) in eine Zahl um. */
export function parseGermanNumberWord(word: string): number | null {
  if (!word) return null;
  const normalized = word.trim().toLowerCase();
  if (!normalized) return null;
  return parseNumberWord(normalized);
}

function isNumberWordToken(lowerWord: string): boolean {
  if (!lowerWord) return false;
  // „ein/eine/…“ sind für sich genommen Artikel und werden erst im Verbund zur Zahl.
  if (INDEFINITE_ONE_WORDS.has(lowerWord)) return true;
  return parseNumberWord(lowerWord) !== null;
}

interface NumberToken {
  word: string;
}

function parseJoinedTokens(tokens: NumberToken[]): number | null {
  const joined = tokens.map((token) => token.word).join('');
  if (!joined) return null;
  return parseNumberWord(joined);
}

/**
 * Wandelt eine Folge zusammenhängender Zahlwörter um. Gibt `null` zurück, wenn
 * die Folge kein gültiges Zahlwort ergibt (dann bleibt der Text unverändert).
 */
function convertTokenSequence(tokens: NumberToken[]): string | null {
  const decimalIndex = tokens.findIndex((token) => token.word === DECIMAL_WORD);

  if (decimalIndex >= 0) {
    if (decimalIndex === 0) return null;
    const integerValue = parseScaleCount(
      tokens.slice(0, decimalIndex).map((token) => token.word).join('')
    );
    const fractionTokens = tokens.slice(decimalIndex + 1);
    const fractionDigits = fractionTokens.map((token) => DIGIT_WORDS.get(token.word));
    if (
      integerValue !== null &&
      fractionTokens.length > 0 &&
      fractionDigits.every((digit): digit is string => digit !== undefined)
    ) {
      return `${integerValue},${fractionDigits.join('')}`;
    }
    return null;
  }

  const value = parseJoinedTokens(tokens);
  return value === null ? null : String(value);
}

/**
 * Ersetzt ausgeschriebene deutsche Zahlwörter durch Ziffern.
 *
 * - „zweiundzwanzig Milligramm“ → „22 Milligramm“
 * - „eine Million fünfhunderttausend“ → „1500000“
 * - „zwei Komma fünf“ → „2,5“
 * - „Dreieck“, „einseitig“, „ein Mann“, „eine Fraktur“ bleiben unverändert
 */
export function convertGermanNumbersToDigits(text: string): string {
  if (!text || !/\p{L}/u.test(text)) return text;

  // Ungerade Indizes enthalten die Wörter, gerade Indizes den Text dazwischen.
  const parts = text.split(/(\p{L}+)/u);
  let result = '';
  let index = 0;

  while (index < parts.length) {
    if (index % 2 === 0) {
      result += parts[index];
      index += 1;
      continue;
    }

    const word = parts[index];
    const lowerWord = word.toLowerCase();
    if (!isNumberWordToken(lowerWord)) {
      result += word;
      index += 1;
      continue;
    }

    // Zusammenhängende Zahlwörter einsammeln (nur durch Leerraum getrennt).
    const tokens: NumberToken[] = [{ word: lowerWord }];
    let cursor = index + 2;
    while (cursor < parts.length) {
      const separator = parts[cursor - 1];
      const nextWord = parts[cursor].toLowerCase();
      if (!isNumberWordToken(nextWord) && nextWord !== DECIMAL_WORD) break;
      if (!/^\s*$/.test(separator)) break;
      tokens.push({ word: nextWord });
      cursor += 2;
    }

    // Längstes umwandelbares Präfix verwenden, Rest bleibt für den nächsten Durchlauf.
    let consumed = 0;
    let replacement = '';
    for (let count = tokens.length; count >= 1; count -= 1) {
      const candidate = convertTokenSequence(tokens.slice(0, count));
      if (candidate !== null) {
        consumed = count;
        replacement = candidate;
        break;
      }
    }

    if (consumed === 0) {
      result += word;
      index += 1;
      continue;
    }

    result += replacement;
    // Der Trenner hinter dem letzten verbrauchten Wort folgt als nächstes Element.
    index += consumed * 2 - 1;
  }

  return result;
}

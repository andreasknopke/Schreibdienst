/**
 * Satzpunkt-Rettungsnetz über die Phone-Kette des Phonem-Sidecars.
 *
 * Hintergrund: Das Cohere-Transcribe-Modell auf der Voxtral-Lane schreibt ein
 * diktiertes „Punkt" nicht immer mit – weder als Wort noch als „." (Voxtral
 * setzt an derselben Stelle korrekt einen Punkt). Akustisch ist die Äußerung
 * identisch: Die Phone-Kette endet auf /p ʊ ŋ k t/. Deshalb ergänzt diese
 * Prüfung den Punkt am Textende, wenn
 *   1. die Phone-Kette am Ende das Wort „Punkt" enthält und
 *   2. der Text dort noch kein Satzendezeichen hat.
 *
 * Hier stehen ausschließlich reine Funktionen (kein Netz, kein Env). Die
 * Verdrahtung mit dem Sidecar passiert in `lib/phonemCorrection.ts` (offline)
 * und `app/api/transcribe/route.ts` (online).
 */

import {
  getPhoneFeatures,
  phoneIndelCost,
  phoneSubstitutionCost,
  preparePhones,
} from './ipaAlignment';
import { wordToIpaVariants } from './germanG2p';

/**
 * Maximal erlaubte Alignment-Kosten pro Phone für „Punkt" am Kettenende.
 * 0 = exakt; allophonische Abweichungen (t→d, ŋ→n) bleiben darunter, ein
 * anderes Wort der gleichen Länge (z. B. „bunt") liegt deutlich darüber.
 */
export const SPOKEN_PERIOD_MAX_COST = 0.25;

export interface SpokenPunctuationMatch {
  /** Satzzeichen, das das gesprochene Wort ersetzt. */
  punctuation: '.';
  /** Wortlaut, der in der Phone-Kette erkannt wurde. */
  word: string;
  /** Die übereinstimmenden Phone am Ende der Kette. */
  phones: string[];
  /** Normalisierte Alignment-Kosten (0 = exakt). */
  cost: number;
}

/**
 * Gesprochene Wörter, die ein Satzzeichen setzen. Erweiterbar – aktuell nur
 * „Punkt", weil nur dieser Fall im Feld aufgetreten ist.
 */
const SPOKEN_PUNCTUATION_WORDS: Array<{ word: string; punctuation: SpokenPunctuationMatch['punctuation'] }> = [
  { word: 'punkt', punctuation: '.' },
];

/** Tokens, die der Sidecar an Wortgrenzen/Pausen liefern kann – keine Phone. */
const NON_PHONE_TOKEN = /^(<[^>]+>|\||_|sp|sil|·|#|\.)$/i;

function isPhoneSymbol(phone: string): boolean {
  if (!phone || NON_PHONE_TOKEN.test(phone)) return false;
  return getPhoneFeatures(phone).category !== 'other';
}

/**
 * Kette normalisieren (wie im Alignment) und nicht-Phone-Tokens am Ende
 * abschneiden – nur der Schluss der Kette ist für den Satzpunkt relevant.
 */
function trimToPhoneTail(phones: string[]): string[] {
  const prepared = preparePhones(phones);
  let end = prepared.length;
  while (end > 0 && !isPhoneSymbol(prepared[end - 1])) end--;
  return prepared.slice(0, end);
}

/**
 * Alignment-Kosten zweier Phone-Folgen (Levenshtein mit artikulatorischen
 * Kosten aus `ipaAlignment`), damit ein fehlendes/überzähliges Phone an der
 * Wortgrenze den Treffer nicht verhindert.
 */
export function sequenceCost(reference: string[], observed: string[]): number {
  let prev = new Array<number>(observed.length + 1).fill(0);
  let cur = new Array<number>(observed.length + 1).fill(0);
  for (let j = 1; j <= observed.length; j++) {
    prev[j] = prev[j - 1] + phoneIndelCost(observed[j - 1]);
  }
  for (let i = 1; i <= reference.length; i++) {
    cur = new Array<number>(observed.length + 1).fill(0);
    cur[0] = prev[0] + phoneIndelCost(reference[i - 1]);
    for (let j = 1; j <= observed.length; j++) {
      const substitute = prev[j - 1] + phoneSubstitutionCost(reference[i - 1], observed[j - 1]);
      const del = prev[j] + phoneIndelCost(reference[i - 1]);
      const ins = cur[j - 1] + phoneIndelCost(observed[j - 1]);
      cur[j] = Math.min(substitute, del, ins);
    }
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return prev[observed.length];
}

/**
 * Prüft, ob die Phone-Kette am Ende ein gesprochenes Satzzeichen-Wort enthält.
 * Liefert null, wenn der Schluss nicht (mehr) dazu passt.
 */
export function detectTrailingSpokenPunctuation(phones: string[]): SpokenPunctuationMatch | null {
  const tail = trimToPhoneTail(phones);
  if (tail.length < 3) return null;

  let best: { cost: number; slice: string[]; word: string; punctuation: SpokenPunctuationMatch['punctuation'] } | null = null;

  for (const { word, punctuation } of SPOKEN_PUNCTUATION_WORDS) {
    for (const variant of wordToIpaVariants(word)) {
      if (variant.length === 0) continue;
      // Die Kette darf am Ende ein Phone mehr belegen als das Wort hat – so
      // wird auch ein akustisch verschmolzenes „Satzpunkt" erkannt. Weniger
      // Phone als das Wort werden NICHT akzeptiert: sonst passt z. B.
      // „spuckt" (p ʊ k t) auf „Punkt" und der Text bekäme einen falschen Punkt.
      for (const extra of [0, 1]) {
        const len = variant.length + extra;
        if (len < 3 || len > tail.length) continue;
        const slice = tail.slice(tail.length - len);
        const cost = sequenceCost(variant, slice) / Math.max(variant.length, len);
        if (!best || cost < best.cost) best = { cost, slice, word, punctuation };
      }
    }
  }

  if (!best || best.cost > SPOKEN_PERIOD_MAX_COST) return null;
  return { punctuation: best.punctuation, word: best.word, phones: best.slice, cost: best.cost };
}

/** Schließende Anführungszeichen/Klammern, hinter die der Punkt gehört. */
const TRAILING_CLOSERS = /["'»“”›)\]]*$/;

/**
 * Ergänzt einen Satzpunkt – aber nur, wenn am Textende noch keiner steht.
 * Ein nachlaufendes Komma/Semikolon wird durch den diktierten Punkt ersetzt.
 */
export function ensureTrailingPeriod(text: string): { text: string; appended: boolean } {
  if (!text || !text.trim()) return { text, appended: false };

  const trimmed = text.replace(/[ \t]+$/, '');
  const closers = (trimmed.match(TRAILING_CLOSERS) ?? [''])[0];
  const core = trimmed.slice(0, trimmed.length - closers.length);

  if (!core.trim()) return { text, appended: false };
  // Satzendezeichen (auch innerhalb von Anführungszeichen) bleibt unangetastet.
  if (/[.!?…]["'»“”›)\]]*$/.test(trimmed)) return { text, appended: false };

  return { text: `${core.replace(/[,;]+$/, '')}.${closers}`, appended: true };
}

/**
 * Endet der Text bereits auf „…punkt"? Dann entscheidet die Textseite:
 * „Satz Punkt" übersetzt die Steuerwort-Logik in einen Punkt, und echte
 * Komposita (Schwerpunkt, Doppelpunkt, Mittelpunkt …) dürfen keinen Punkt
 * bekommen. Nur wenn das Wort akustisch da ist, im Text aber komplett fehlt,
 * wird ergänzt.
 */
const TEXT_ENDS_WITH_PUNKT = /punkt$/iu;

export type SpokenPeriodSkipReason =
  | 'leerer Text'
  | 'kein Punkt in der Phone-Kette'
  | 'Text endet bereits mit Satzzeichen'
  | 'Text endet bereits auf „…punkt"'
  | 'Modus detect';

export interface SpokenPeriodRescue {
  /** Text nach der Prüfung; identisch zum Input, wenn nichts ergänzt wurde. */
  text: string;
  /** true, wenn ein Satzpunkt ergänzt wurde. */
  appended: boolean;
  /** Erkennung in der Phone-Kette (null = kein „Punkt" am Ende). */
  match: SpokenPunctuationMatch | null;
  /** Grund, warum nichts ergänzt wurde (nur für Log/Diagnose). */
  skipped?: SpokenPeriodSkipReason;
}

/**
 * Kernregel: Wenn die Akustik am Ende „Punkt" gehört hat und im Text kein
 * Satzendezeichen steht, wird der Punkt ergänzt.
 *
 * Endet der Text bereits auf „…punkt", wird nichts getan – dann entscheidet die
 * Textseite: „Satz Punkt" übersetzt `applyOnlineDictationControlWords()` in
 * einen Punkt, und echte Komposita (Schwerpunkt, Doppelpunkt …) bleiben ohne
 * Satzpunkt.
 */
export function rescueTrailingSpokenPeriod(text: string, phones: string[]): SpokenPeriodRescue {
  if (!text || !text.trim()) {
    return { text, appended: false, match: null, skipped: 'leerer Text' };
  }

  const match = detectTrailingSpokenPunctuation(phones);
  if (!match) return { text, appended: false, match: null, skipped: 'kein Punkt in der Phone-Kette' };

  if (TEXT_ENDS_WITH_PUNKT.test(text.replace(/[ \t]+$/, ''))) {
    return { text, appended: false, match, skipped: 'Text endet bereits auf „…punkt"' };
  }

  const ensured = ensureTrailingPeriod(text);
  if (!ensured.appended) {
    return { text, appended: false, match, skipped: 'Text endet bereits mit Satzzeichen' };
  }
  return { text: ensured.text, appended: true, match };
}

// ────────────────────────────────────────────────────────────────────────────
// Gesprochener „Schrägstrich" → „/"
//
// Cohere schreibt ein diktiertes „Schrägstrich" nur dann als Wort mit, wenn es
// allein zwischen zwei Pausen steht. Zwischen zwei kurzen Wörtern/Zahlen zieht
// das Modell die Äußerung zu einem Bindestrich zusammen („120 Schrägstrich 80"
// → „120-80", „Männer Schrägstrich Frauen" → „Männer-Frauen"). Aus dem Text
// allein ist das nicht mehr von einem diktierten „Bindestrich" zu
// unterscheiden – beide ergeben „-".
//
// Akustisch sind sie aber klar verschieden (/ʃ ʁ ɛː k ʃ t ʁ ɪ ç/ gegen
// /b ɪ n d ə ʃ t ʁ ɪ ç/). Deshalb zählt diese Prüfung, wie oft „Schrägstrich"
// in der Phone-Kette steckt, und wandelt entsprechend viele Bindestriche in
// Schrägstriche um.
// ────────────────────────────────────────────────────────────────────────────

/**
 * Maximal erlaubte Alignment-Kosten pro Phone für ein gesprochenes
 * „Schrägstrich". Das Wort ist lang und markant; Allophon-Varianten
 * (ɡ→k) bleiben deutlich darunter, „Bindestrich" liegt weit darüber.
 */
export const SPOKEN_SLASH_MAX_COST = 0.25;

/** Wortlaut des gesprochenen Schrägstrichs (IPA-Varianten aus der G2P). */
const SPOKEN_SLASH_WORD = 'schrägstrich';

export interface SpokenWordOccurrence {
  word: string;
  /** Startindex in der gefilterten Phone-Kette. */
  start: number;
  /** Endindex (exklusiv) in der gefilterten Phone-Kette. */
  end: number;
  cost: number;
  phones: string[];
}

/** Nur Phone der Kette, ohne Wortgrenzen-/Pausen-Tokens. */
export function phoneChain(phones: string[]): string[] {
  return preparePhones(phones).filter(isPhoneSymbol);
}

/**
 * Sucht alle Vorkommen eines gesprochenen Wortes in der Phone-Kette.
 * Wie beim Satzpunkt darf ein Vorkommen ein Phone mehr belegen (verschmolzene
 * Aussprache), aber nie weniger – sonst passt ein kürzeres Wort auf das längere.
 */
export function findSpokenWordOccurrences(
  phones: string[],
  word: string,
  maxCost = SPOKEN_SLASH_MAX_COST,
): SpokenWordOccurrence[] {
  const chain = phoneChain(phones);
  const variants = wordToIpaVariants(word).filter((variant) => variant.length > 0);
  if (chain.length < 3 || variants.length === 0) return [];

  const occurrences: SpokenWordOccurrence[] = [];
  let index = 0;
  while (index + 3 <= chain.length) {
    let best: { cost: number; length: number } | null = null;
    for (const variant of variants) {
      // Billiger Vorfilter: Ohne passendes Start-Phone kann das Wort nicht
      // an dieser Stelle beginnen. Ohne ihn kostet ein langes Diktat
      // (~13 000 Phone) spürbar Rechenzeit.
      if (chain[index] !== variant[0]) continue;
      for (const extra of [0, 1]) {
        const length = variant.length + extra;
        if (length < 3 || index + length > chain.length) continue;
        const slice = chain.slice(index, index + length);
        const cost = sequenceCost(variant, slice) / Math.max(variant.length, length);
        if (cost <= maxCost && (!best || cost < best.cost)) best = { cost, length };
      }
    }
    if (!best) {
      index += 1;
      continue;
    }
    occurrences.push({
      word,
      start: index,
      end: index + best.length,
      cost: best.cost,
      phones: chain.slice(index, index + best.length),
    });
    index += best.length;
  }
  return occurrences;
}

export type SpokenSlashSkipReason =
  | 'leerer Text'
  | 'kein Schrägstrich in der Phone-Kette'
  | 'Schrägstrich im Text bereits enthalten'
  | 'kein Bindestrich im Text'
  | 'Modus detect';

export interface SpokenSlashRescue {
  /** Text nach der Prüfung; identisch zum Input, wenn nichts ersetzt wurde. */
  text: string;
  /** Anzahl der in „/" umgewandelten Bindestriche. */
  replaced: number;
  /** Anzahl der „Schrägstrich"-Vorkommen in der Phone-Kette. */
  occurrences: number;
  /** Grund, warum nichts ersetzt wurde (nur für Log/Diagnose). */
  skipped?: SpokenSlashSkipReason;
}

/** Bindestrich, der zwei Wörter/Zahlen verbindet (auch mit Leerzeichen). */
const HYPHEN_BETWEEN_WORDS = /(?<=[\p{L}\p{N}])[^\S\n]*-[^\S\n]*(?=[\p{L}\p{N}])/gu;

/** Textstellen, die ein diktiertes „Schrägstrich" bereits abbilden. */
const SLASH_IN_TEXT = /schrägstrich|\//giu;

/**
 * Kernregel: Hat die Akustik „Schrägstrich" gehört, im Text steht dafür aber
 * noch kein „/" (sondern ein vom Modell daraus gemachter Bindestrich), wird
 * der Bindestrich zum Schrägstrich.
 *
 * Bereits abgebildete Schrägstriche (Wort oder „/") werden gegengerechnet,
 * damit ein echtes Kompositum („Kinn-Jugulum") unangetastet bleibt.
 */
export function rescueSpokenSlashes(text: string, phones: string[]): SpokenSlashRescue {
  if (!text || !text.trim()) return { text, replaced: 0, occurrences: 0, skipped: 'leerer Text' };

  const occurrences = findSpokenWordOccurrences(phones, SPOKEN_SLASH_WORD);
  if (occurrences.length === 0) {
    return { text, replaced: 0, occurrences: 0, skipped: 'kein Schrägstrich in der Phone-Kette' };
  }

  const alreadyRepresented = (text.match(SLASH_IN_TEXT) ?? []).length;
  const budget = occurrences.length - alreadyRepresented;
  if (budget <= 0) {
    return { text, replaced: 0, occurrences: occurrences.length, skipped: 'Schrägstrich im Text bereits enthalten' };
  }

  const candidates = [...text.matchAll(HYPHEN_BETWEEN_WORDS)].map((match) => ({
    index: match.index ?? 0,
    length: match[0].length,
  }));
  if (candidates.length === 0) {
    return { text, replaced: 0, occurrences: occurrences.length, skipped: 'kein Bindestrich im Text' };
  }

  // Welcher Bindestrich gemeint ist, verrät die Position des gesprochenen
  // Wortes in der Phone-Kette: Der Kandidat mit dem geringsten Abstand zur
  // relativen Position im Audio wird zuerst umgewandelt.
  const chainLength = Math.max(1, phoneChain(phones).length);
  const occurrencePositions = occurrences.map((o) => ((o.start + o.end) / 2) / chainLength);
  const textLength = Math.max(1, text.length);
  const chosen = candidates
    .map((candidate) => {
      const relative = (candidate.index + candidate.length / 2) / textLength;
      const distance = Math.min(...occurrencePositions.map((p) => Math.abs(p - relative)));
      return { ...candidate, distance };
    })
    .sort((a, b) => a.distance - b.distance || a.index - b.index)
    .slice(0, budget);

  let rescued = text;
  for (const candidate of chosen.sort((a, b) => b.index - a.index)) {
    rescued = `${rescued.slice(0, candidate.index)}/${rescued.slice(candidate.index + candidate.length)}`;
  }

  return { text: rescued, replaced: chosen.length, occurrences: occurrences.length };
}

/**
 * Verwechslungs-Wörterbuch: gezielte akustische Korrektur bekannter
 * Verwechslungen des Live-Transkripts.
 *
 * Problem: Voxtral (Live) ersetzt unbekannte Wörter durch bekannte, klanglich
 * ähnliche (Realfall: „Gonalgie" → „Gonarthrose", „Arteria" → „Atria").
 * Der Phonem-Sidecar hört aber das tatsächlich gesprochene Wort.
 *
 * Lösung: Ein kleines, kuratiertes Wörterbuch `geschriebenesWort → [Alternativen]`.
 * NUR wenn ein solches Wort im Transkript steht, wird die Phone-Kette überhaupt
 * abgefragt – und dann ausschließlich dieses Wort und seine Alternativen geprüft.
 *
 * Die eigentliche Erkennung läuft in `lib/phonemeMatcher.ts` (G2P +
 * artikulatorisches IPA-Alignment, siehe `lib/germanG2p.ts` und
 * `lib/ipaAlignment.ts`). Dieses Modul bleibt die stabile, wörterbuchnahe
 * Fassade: Aktivierungs-Gate, Wortgrenzen, Formatierung der Einträge.
 *
 *   - Stützt die Akustik das geschriebene Wort → bleibt unverändert.
 *   - Stützt sie eine Alternative klar → wird ersetzt (still).
 *   - Ist der Befund knapp → Klammer-Option `[geschrieben/alternative]`.
 */

import { matchConfusableWordsWithIpa, type PhonemeAction, type PhonemeDecision } from './phonemeMatcher';
import { normalizeWord } from './audioPhoneticMatch';

export interface ConfusableEntry {
  /** Wort, das das STT schreibt (Schlüssel für die Aktivierung). */
  word: string;
  /** Mögliche tatsächlich gesagte Wörter (Reihenfolge = Priorität bei Gleichstand). */
  alternatives: string[];
}

export interface ConfusableCorrection {
  /** Geschriebenes Wort (Schlüssel). */
  from: string;
  /** Akustisch belegte Alternative, die eingesetzt wurde. */
  to: string;
}

export interface ConfusableCorrectionResult {
  /** Korrigierter Text (unverändert, wenn nichts ersetzt wurde). */
  text: string;
  /** Angewandte stille Ersetzungen (für Logging/Korrekturprotokoll). */
  corrections: ConfusableCorrection[];
  /** Alle Einzelentscheidungen inkl. Scores (Diagnose). */
  decisions?: PhonemeDecision[];
  /** Klammer-Vorschläge `[geschrieben/alternative]` (nur bei knappem Befund). */
  suggestions?: PhonemeDecision[];
  /** Behandelte Textbereiche (für Stufe B). */
  coveredRanges?: { start: number; end: number }[];
}

export interface ConfusableCorrectionOptions {
  /** `full` = Phonem gewinnt; `detect` = nur vorschlagen/markieren. */
  mode?: 'full' | 'detect';
}

/**
 * Startbestand. Wird beim ersten Start in die DB übernommen; danach ist die
 * DB führend (Admin-UI). Beispiele:
 *   Voxtral schreibt „Gonarthrose", obwohl „Gonalgie" gesagt wurde.
 *   Voxtral schreibt „Atria", obwohl „Arteria" gesagt wurde (und umgekehrt).
 */
export const CONFUSABLE_DICTIONARY_SEED: ConfusableEntry[] = [
  { word: 'Gonarthrose', alternatives: ['Gonalgie'] },
  { word: 'Atria', alternatives: ['Arteria'] },
  { word: 'Arteria', alternatives: ['Atria'] },
];

const WORD_RE = /[A-Za-zÄÖÜäöüß]+(?:-[A-Za-zÄÖÜäöüß]+)*/g;

/** Zerlegt Text in Wörter (Buchstaben inkl. Umlaute und Bindestriche). */
export function tokenizeWords(text: string): string[] {
  return text?.match(WORD_RE) || [];
}

/** Ersetzt ein ganzes Wort (case-insensitiv, Unicode-Buchstaben als Grenzen). */
export function replaceWholeWord(text: string, word: string, replacement: string): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![A-Za-zÄÖÜäöüß])${escaped}(?![A-Za-zÄÖÜäöüß])`, 'gi');
  return text.replace(re, replacement);
}

/**
 * Wandelt eine Nutzereingabe in eine Alternativen-Liste um.
 * Akzeptiert Arrays sowie durch Komma/Semikolon/Zeile getrennte Strings.
 */
export function parseAlternatives(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input.map((x) => String(x))
    : String(input ?? '').split(/[\n,;]+/);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const term = item.trim();
    const norm = normalizeWord(term);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(term);
  }
  return out;
}

/**
 * Schnelle Vorprüfung: Kommt überhaupt ein Schlüsselwort im Text vor?
 * Nur dann lohnt sich der Sidecar-Aufruf (Performance-kritisch im Stop-Pfad).
 */
export function hasActiveConfusableWord(text: string, entries: ConfusableEntry[]): boolean {
  if (!text || !entries || entries.length === 0) return false;
  const norms = new Set(tokenizeWords(text).map(normalizeWord));
  return entries.some((e) => e.word && norms.has(normalizeWord(e.word)));
}

/**
 * Alle Vorkommen eines Wortes im Text (ganze Wörter, case-insensitiv), in
 * Reihenfolge. Grundlage für die positionsgenaue Ersetzung.
 */
export function findWordOccurrences(text: string, word: string): { start: number; end: number }[] {
  if (!text || !word) return [];
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(?<![A-Za-zÄÖÜäöüß])${escaped}(?![A-Za-zÄÖÜäöüß])`, 'gi');
  const out: { start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push({ start: m.index, end: m.index + m[0].length });
    if (re.lastIndex === m.index) re.lastIndex++;
  }
  return out;
}

/** Historischer Platzhalter – die frühere DP-Zuordnung wurde durch das
 * satzverankerte IPA-Alignment in `lib/phonemeMatcher.ts` ersetzt. */
export const LEGACY_ALIGNMENT_REMOVED = true;

/**
 * Korrigiert akustisch belegte Verwechslungen – positionsgenau.
 *
 * Es werden ausschließlich Einträge betrachtet, deren `word` im Text vorkommt.
 * Kommt kein Schlüsselwort vor, passiert nichts (und der Aufrufer ruft den
 * Sidecar gar nicht erst ab).
 *
 * Jedes Vorkommen erhält über das satzverankerte Alignment sein eigenes
 * Phone-Fenster. Darin wird das geschriebene Wort gegen alle Alternativen
 * gescort:
 *
 *  - klarer Vorteil der Alternative → stille Ersetzung (`mode = 'full'`)
 *  - knapper Vorteil                → Klammer-Option `[geschrieben/alternative]`
 *  - kein Vorteil                   → unverändert
 *
 * Im Modus `detect` wird nie still ersetzt: dort entstehen ausschließlich
 * Klammer-Optionen (Trockenlauf/Diagnose).
 */
export function correctConfusableWords(
  text: string,
  phones: string[],
  entries: ConfusableEntry[],
  options: ConfusableCorrectionOptions = {},
): ConfusableCorrectionResult {
  const result = matchConfusableWordsWithIpa(text, phones, entries, { mode: options.mode });
  return {
    text: result.text,
    corrections: result.corrections,
    decisions: result.decisions,
    suggestions: result.suggestions,
    // Alle von Stufe A geprüften Vorkommen (auch 'keep') als abgedeckt melden:
    // wenn Stufe A ein Schlüsselwort ausdrücklich als akustisch bestätigt
    // behalten hat, soll Stufe B es nicht erneut anfechten.
    coveredRanges: result.decisions.map((d: PhonemeDecision) => ({ start: d.start, end: d.end })),
  };
}

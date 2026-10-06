/**
 * Verwechslungs-Wörterbuch: gezielte akustische Korrektur bekannter
 * Verwechslungen des Live-Transkripts.
 *
 * Problem: Voxtral (Live) ersetzt unbekannte Wörter durch bekannte, klanglich
 * ähnliche (Realfall: „Gonalgie" → „Gonarthrose"). Der Phonem-Sidecar hört aber
 * das tatsächlich gesprochene Wort.
 *
 * Lösung: Ein kleines, kuratiertes Wörterbuch `geschriebenesWort → [Alternativen]`.
 * NUR wenn ein solches Wort im Transkript steht, wird die Phone-Kette überhaupt
 * abgefragt – und dann ausschließlich dieses Wort und seine Alternativen geprüft.
 *   - Steht das geschriebene Wort selbst in der Akustik → bleibt unverändert.
 *   - Sonst wird die akustisch belegte Alternative gezogen (still, ohne Rückfrage).
 *
 * Das ist schnell (keine Ausrichtung der kompletten Phone-Kette auf alle Wörter)
 * und praktisch rauschfrei (winzige, explizit konfigurierte Kandidatenmenge).
 */

import { buildKpTermIndex, findTermMatches, type PhonemeDictMatch } from './phonemeCologne';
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
  /** Angewandte Ersetzungen (für Logging/Korrekturprotokoll). */
  corrections: ConfusableCorrection[];
}

/**
 * Startbestand. Wird beim ersten Start in die DB übernommen; danach ist die
 * DB führend (Admin-UI). Beispiel:
 *   Voxtral schreibt „Gonarthrose", obwohl „Gonalgie" gesagt wurde.
 */
export const CONFUSABLE_DICTIONARY_SEED: ConfusableEntry[] = [
  { word: 'Gonarthrose', alternatives: ['Gonalgie'] },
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

/** Kosten, ein Vorkommen unzugeordnet zu lassen (hoch → möglichst alle zuordnen). */
const SKIP_OCCURRENCE = 1e6;

/**
 * Ordnet Text-Vorkommen (in Reihenfolge) den Phone-Funden (in Zeitordnung) zu.
 *
 * Warum: ein Wort kann in einem Diktat mehrfach und gemischt vorkommen
 * („… eine Gonalgie … und eine Gonarthrose …"). Ein globaler Fund der Phone
 * darf dann NICHT alle gleich geschriebenen Wörter bestätigen. Deshalb wird
 * jedes Vorkommen seiner lokalen Phone-Region zugeordnet.
 *
 * Nicht-kreuzende Zuordnung per DP: jedes Vorkommen wird möglichst zugeordnet
 * (fehlende Zuordnung ist teuer), überschüssige Funde sind billig zu überspringen.
 * Distanz = Betrag zwischen geschätzter Phone-Position (Textanteil) und Fund.
 */
function alignOccurrencesToMatches(
  occurrences: { start: number; end: number }[],
  matches: PhonemeDictMatch[],
  textLen: number,
  phoneLen: number,
): (PhonemeDictMatch | null)[] {
  const n = occurrences.length;
  const m = matches.length;
  const result: (PhonemeDictMatch | null)[] = new Array(n).fill(null);
  if (n === 0 || m === 0) return result;

  const estimate = (o: { start: number; end: number }) =>
    textLen > 0 ? ((o.start + o.end) / 2 / textLen) * phoneLen : 0;

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  const back: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 1; i <= n; i++) { dp[i][0] = dp[i - 1][0] + SKIP_OCCURRENCE; back[i][0] = 1; }
  for (let j = 1; j <= m; j++) { dp[0][j] = dp[0][j - 1]; back[0][j] = 2; }

  for (let i = 1; i <= n; i++) {
    const est = estimate(occurrences[i - 1]);
    for (let j = 1; j <= m; j++) {
      const assign = dp[i - 1][j - 1] + Math.abs(est - matches[j - 1].startPhoneIdx);
      const skipOcc = dp[i - 1][j] + SKIP_OCCURRENCE;
      const skipMatch = dp[i][j - 1];
      let best = assign;
      let b = 0;
      if (skipOcc < best) { best = skipOcc; b = 1; }
      if (skipMatch < best) { best = skipMatch; b = 2; }
      dp[i][j] = best;
      back[i][j] = b;
    }
  }

  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const b = back[i][j];
    if (b === 0) { result[i - 1] = matches[j - 1]; i--; j--; }
    else if (b === 1) { i--; }
    else { j--; }
  }
  return result;
}

/**
 * Korrigiert akustisch belegte Verwechslungen – positionsgenau.
 *
 * Es werden ausschließlich Einträge betrachtet, deren `word` im Text vorkommt.
 * Kommt kein Schlüsselwort vor, passiert nichts (und der Aufrufer ruft den
 * Sidecar gar nicht erst ab).
 *
 * Jedes Vorkommen wird einzeln über `alignOccurrencesToMatches` seiner lokalen
 * Phone-Region zugeordnet: bestätigt die Akustik dort das geschriebene Wort,
 * bleibt es; ist dort eine Alternative belegt, wird nur dieses Vorkommen ersetzt.
 */
export function correctConfusableWords(
  text: string,
  phones: string[],
  entries: ConfusableEntry[],
): ConfusableCorrectionResult {
  if (!text || !phones || phones.length === 0 || !entries || entries.length === 0) {
    return { text, corrections: [] };
  }

  // Aktive Einträge samt ihrer Vorkommen im Text.
  const active: { entry: ConfusableEntry; occurrences: { start: number; end: number }[] }[] = [];
  for (const entry of entries) {
    if (!entry.word) continue;
    const occurrences = findWordOccurrences(text, entry.word);
    if (occurrences.length === 0) continue;
    active.push({ entry, occurrences });
  }
  if (active.length === 0) return { text, corrections: [] };

  // Kandidaten = Schlüsselwörter + Alternativen der aktiven Einträge (Original-
  // schreibweise zählt für die Ersetzung, Dubletten werden über die Norm erkannt).
  const candidateTerms: string[] = [];
  const seen = new Set<string>();
  const addCandidate = (term: string) => {
    const norm = normalizeWord(term);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    candidateTerms.push(term);
  };
  for (const { entry } of active) {
    addCandidate(entry.word);
    for (const alt of entry.alternatives) addCandidate(alt);
  }

  // Mehrere (nicht-überlappende) Funde je Term – für positionsgenaue Zuordnung.
  const allMatches = findTermMatches(phones, buildKpTermIndex(candidateTerms));

  const replacements: { start: number; end: number; replacement: string; from: string; to: string }[] = [];

  for (const { entry, occurrences } of active) {
    const keyNorm = normalizeWord(entry.word);
    const candidateNorms = new Set<string>([keyNorm, ...entry.alternatives.map(normalizeWord)]);
    const matches = allMatches.filter((m) => candidateNorms.has(normalizeWord(m.term)));
    if (matches.length === 0) continue;

    const assigned = alignOccurrencesToMatches(occurrences, matches, text.length, phones.length);
    occurrences.forEach((occ, idx) => {
      const match = assigned[idx];
      if (!match) return;
      // Geschriebenes Wort an dieser Stelle akustisch bestätigt → stehen lassen.
      if (normalizeWord(match.term) === keyNorm) return;
      replacements.push({
        start: occ.start,
        end: occ.end,
        replacement: match.term,
        from: entry.word,
        to: match.term,
      });
    });
  }

  if (replacements.length === 0) return { text, corrections: [] };

  // Von hinten nach vorne anwenden, damit die Offsets gültig bleiben.
  let out = text;
  for (const r of [...replacements].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, r.start) + r.replacement + out.slice(r.end);
  }

  return { text: out, corrections: replacements.map((r) => ({ from: r.from, to: r.to })) };
}

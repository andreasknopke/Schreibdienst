/**
 * Phonem-Matching-Engine: entscheidet anhand der akustischen Phone-Kette,
 * ob ein geschriebenes Wort durch eine Alternative ersetzt, ergänzt
 * (`[A/B]`) oder unverändert gelassen wird.
 *
 * Zwei Stufen:
 *
 *  **Stufe A – Verwechslungs-Wörterbuch** (`matchConfusableWordsWithIpa`)
 *  Ausgangspunkt ist ein kuratiertes Wörterbuch `geschriebenesWort → [Alternativen]`
 *  (siehe `lib/confusableDictionary.ts`). Für jedes Vorkommen im Text wird das
 *  lokale Phone-Fenster bestimmt (satzverankert über die Nachbarwörter) und
 *  darin `Kosten(geschrieben)` gegen `Kosten(Alternative)` verglichen. Der
 *  Unterschied ist der Margin und bestimmt die Aktion:
 *
 *    - hoher Margin, niedrige Kosten  → still ersetzen (Modus `full`)
 *    - mittlerer Margin               → Klammer-Option `[geschrieben/alternative]`
 *    - kein Vorteil                   → unverändert (konservativ)
 *
 *  **Stufe B – generelle Abweichung** (`detectGeneralPhonemeDeviations`)
 *  Opt-in (`PHONEM_GENERAL_CHECK=1`). Sucht Wörter, denen die Akustik klar
 *  widerspricht, und schlägt – ausschließlich als Klammer-Option – einen
 *  phonetisch passenden Wörterbuchterm vor. Läuft nur, wenn links und rechts
 *  ein sicher verankertes Nachbarwort existiert; ohne Anker wird nichts
 *  vorgeschlagen. Das verhindert die früheren False Positives aus
 *  unkontrollierter Phonem-Segmentierung.
 *
 * Beide Stufen sind reine Funktionen (kein I/O) und damit unit-testbar.
 */

import { tokenizeTranscriptWithG2p, wordToIpaVariants, type TranscriptWordToken } from './germanG2p';
import {
  alignTranscriptToPhones,
  preparePhones,
  scoreCandidatesInRegion,
  ANCHOR_GOOD_COST,
  type RegionScore,
} from './ipaAlignment';
import { normalizeWord, COMMON_WORDS } from './audioPhoneticMatch';
import { applyDictionaryReplacementCase } from './replacementCase';

/** Minimal struktureller Eintrag (kompatibel zu `ConfusableEntry`). */
export interface ConfusablePair {
  /** Wort, das das STT schreibt (Aktivierungsschlüssel). */
  word: string;
  /** Mögliche tatsächlich gesagte Wörter. */
  alternatives: string[];
}

export type PhonemeAction = 'keep' | 'replace' | 'suggest';

export interface PhonemeDecision {
  /** Geschriebenes Wort (Original im Text). */
  written: string;
  /** Bester Kandidat (bei `keep` leer). */
  alternative: string;
  action: PhonemeAction;
  /** Normalisierte Kosten des geschriebenen Wortes im akustischen Fenster. */
  writtenCost: number;
  /** Normalisierte Kosten des besten Kandidaten. */
  candidateCost: number;
  /** `writtenCost - candidateCost` (positiv = Akustik stützt den Kandidaten). */
  margin: number;
  /** Akustisches Fenster (aufbereitete Phone) – für Diagnose. */
  slicePhones: string[];
  /** Zeichen-Offsets des Vorkommens im Ausgangstext. */
  start: number;
  end: number;
  /** Fertiger Ersatztext (nur bei `replace`/`suggest`). */
  replacement?: string;
}

export interface PhonemeMatchOptions {
  /** `full` ersetzt bei sicherem Befund; `detect` schlägt nur vor. Default `full`. */
  mode?: 'full' | 'detect';
  /** Ab dieser Alignment-Qualität werden Satzanker verwendet. Default 0.45. */
  minAnchorQuality?: number;
}

export interface PhonemeMatchResult {
  text: string;
  decisions: PhonemeDecision[];
  /** Angewendete stille Ersetzungen (nur `replace`). */
  corrections: { from: string; to: string }[];
  /** Klammer-Vorschläge (`[geschrieben/alternative]`). */
  suggestions: PhonemeDecision[];
}

// ── Schwellen (zentral kalibrierbar) ─────────────────────────────────────

/** Bis zu diesen Kosten gilt eine Alternative als akustisch plausibel. */
export const CONFUSABLE_REPLACE_MAX_COST = 0.32;
/** Ab diesem Margin wird in Modus `full` still ersetzt. */
export const CONFUSABLE_REPLACE_MIN_MARGIN = 0.12;
/** Bis zu diesen Kosten lohnt sich noch eine Klammer-Option. */
export const CONFUSABLE_SUGGEST_MAX_COST = 0.45;
/** Ab diesem Margin wird eine Klammer-Option angeboten. */
export const CONFUSABLE_SUGGEST_MIN_MARGIN = 0.06;

/** Nachbarwort gilt ab diesen Kosten als sicherer Anker. */
export const GENERAL_ANCHOR_MAX_COST = ANCHOR_GOOD_COST;
/** Ab diesen Kosten widerspricht die Akustik dem geschriebenen Wort klar. */
export const GENERAL_ANOMALY_MIN_COST = 0.16;
/** Bis zu diesen Kosten gilt ein Wörterbuchterm als akustisch belegt. */
export const GENERAL_CANDIDATE_MAX_COST = 0.12;
/** Ab diesem Margin wird ein Klammer-Vorschlag erzeugt. */
export const GENERAL_MIN_MARGIN = 0.12;
/** Maximale Anzahl Vorschläge pro Chunk (Konservativität). */
export const GENERAL_MAX_SUGGESTIONS = 3;

// ── Hilfsfunktionen ──────────────────────────────────────────────────────

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

interface SliceHint {
  start: number;
  end: number;
  searchPad: number;
}

/**
 * Bestimmt das akustische Fenster für ein Wort.
 *
 * Bevorzugt das satzverankerte Fenster (Nachbarwörter als Anker). Ist das
 * Alignment unbrauchbar (z. B. weil nur ein einzelnes Wort als Phone-Kette
 * vorliegt), wird die Position proportional zur Textposition geschätzt – die
 * eigentliche Präzisierung übernimmt dann die Fenstersuche.
 */
function sliceHintFor(
  token: TranscriptWordToken,
  alignedStart: number | null,
  alignedEnd: number | null,
  textLength: number,
  audioLength: number,
  useAnchors: boolean,
): SliceHint {
  if (useAnchors && alignedStart != null && alignedEnd != null && alignedEnd > alignedStart) {
    return { start: alignedStart, end: alignedEnd, searchPad: 3 };
  }
  const primaryLen = Math.max(1, token.primary.length);
  const centerRatio = textLength > 0 ? (token.start + token.end) / 2 / textLength : 0.5;
  const center = centerRatio * audioLength;
  const half = Math.max(2, primaryLen / 2 + 1);
  const start = clamp(Math.round(center - half), 0, Math.max(0, audioLength - 1));
  const end = clamp(Math.round(center + half), start + 1, audioLength);
  return { start, end, searchPad: 4 };
}

function rangesOverlap(a: { start: number; end: number }, b: { start: number; end: number }): boolean {
  return a.start < b.end && b.start < a.end;
}

function applyDecisions(text: string, decisions: PhonemeDecision[]): string {
  const applicable = decisions
    .filter((d) => d.action !== 'keep' && d.replacement !== undefined)
    .sort((a, b) => b.start - a.start);
  let out = text;
  for (const d of applicable) {
    out = out.slice(0, d.start) + d.replacement + out.slice(d.end);
  }
  return out;
}

// ── Stufe A: Verwechslungs-Wörterbuch ────────────────────────────────────

/**
 * Prüft alle aktiven Verwechslungs-Einträge gegen die Phone-Kette.
 * Liefert den (ggf. veränderten) Text sowie die Einzelentscheidungen.
 */
export function matchConfusableWordsWithIpa(
  text: string,
  phones: string[],
  entries: ConfusablePair[],
  opts: PhonemeMatchOptions = {},
): PhonemeMatchResult {
  const mode = opts.mode === 'detect' ? 'detect' : 'full';
  const empty: PhonemeMatchResult = { text, decisions: [], corrections: [], suggestions: [] };
  if (!text || !phones || phones.length === 0 || !entries || entries.length === 0) return empty;

  // Nur Einträge, deren Wort tatsächlich im Text vorkommt.
  const activeEntries = entries.filter((e) => e && e.word && e.alternatives && e.alternatives.length > 0);
  if (activeEntries.length === 0) return empty;

  const tokens = tokenizeTranscriptWithG2p(text);
  if (tokens.length === 0) return empty;

  const byWord = new Map<string, ConfusablePair>();
  for (const entry of activeEntries) {
    const key = normalizeWord(entry.word);
    if (key && !byWord.has(key)) byWord.set(key, entry);
  }

  const occurrences: { token: TranscriptWordToken; entry: ConfusablePair }[] = [];
  for (const token of tokens) {
    const entry = byWord.get(token.normalized);
    if (entry) occurrences.push({ token, entry });
  }
  if (occurrences.length === 0) return empty;

  const prepared = preparePhones(phones);
  if (prepared.length === 0) return empty;

  const alignment = alignTranscriptToPhones(tokens, prepared);
  const useAnchors = alignment.quality >= (opts.minAnchorQuality ?? 0.45);
  const alignedByToken = new Map<TranscriptWordToken, { start: number | null; end: number | null }>();
  for (const w of alignment.words) alignedByToken.set(w.token, { start: w.phoneStart, end: w.phoneEnd });

  const decisions: PhonemeDecision[] = [];

  for (const { token, entry } of occurrences) {
    const aligned = alignedByToken.get(token);
    const hint = sliceHintFor(
      token,
      aligned?.start ?? null,
      aligned?.end ?? null,
      text.length,
      prepared.length,
      useAnchors,
    );

    const alternatives = entry.alternatives
      .map((alt) => alt.trim())
      .filter((alt) => alt && normalizeWord(alt) !== token.normalized);
    if (alternatives.length === 0) continue;

    const candidateVariants: string[][][] = [
      token.variants,
      ...alternatives.map((alt) => wordToIpaVariants(alt)),
    ];
    if (candidateVariants.some((v) => v.length === 0)) continue;

    const region: RegionScore = scoreCandidatesInRegion(
      candidateVariants,
      prepared,
      hint.start,
      hint.end,
      { searchPad: hint.searchPad },
    );

    const writtenScore = region.scores[0];
    let bestIdx = -1;
    let bestScore = Number.POSITIVE_INFINITY;
    for (let i = 1; i < region.scores.length; i++) {
      if (region.scores[i].normalizedCost < bestScore) {
        bestScore = region.scores[i].normalizedCost;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) continue;

    const writtenCost = writtenScore.normalizedCost;
    const candidateCost = bestScore;
    const margin = writtenCost - candidateCost;
    const slicePhones = prepared.slice(region.windowStart, region.windowEnd);

    const decision: PhonemeDecision = {
      written: token.word,
      alternative: '',
      action: 'keep',
      writtenCost,
      candidateCost,
      margin,
      slicePhones,
      start: token.start,
      end: token.end,
    };

    if (margin >= CONFUSABLE_SUGGEST_MIN_MARGIN && candidateCost <= CONFUSABLE_SUGGEST_MAX_COST) {
      const alternative = alternatives[bestIdx - 1];
      const casedAlternative = applyDictionaryReplacementCase(token.word, alternative);
      decision.alternative = casedAlternative;
      if (mode === 'full' && margin >= CONFUSABLE_REPLACE_MIN_MARGIN && candidateCost <= CONFUSABLE_REPLACE_MAX_COST) {
        decision.action = 'replace';
        decision.replacement = casedAlternative;
      } else {
        decision.action = 'suggest';
        decision.replacement = `[${token.word}/${casedAlternative}]`;
      }
    }

    decisions.push(decision);
  }

  const applicable = decisions.filter((d) => d.action !== 'keep');
  if (applicable.length === 0) {
    return { text, decisions, corrections: [], suggestions: [] };
  }

  const correctedText = applyDecisions(text, decisions);
  return {
    text: correctedText,
    decisions,
    corrections: decisions
      .filter((d) => d.action === 'replace')
      .map((d) => ({ from: d.written, to: d.alternative })),
    suggestions: decisions.filter((d) => d.action === 'suggest'),
  };
}

// ── Stufe B: generelle Abweichungs-/Wörterbuch-Prüfung ───────────────────

export interface GeneralCheckOptions {
  /** Wörterbuchterme, gegen die geprüft werden soll (Deduplizierung intern). */
  terms: string[];
  /** Bereits von Stufe A behandelte Textbereiche (werden übersprungen). */
  coveredRanges?: { start: number; end: number }[];
  /** Maximale Anzahl geprüfter Kandidaten je Wort. Default 40. */
  maxCandidates?: number;
}

export interface DeviationSuggestion {
  written: string;
  candidate: string;
  replacement: string;
  start: number;
  end: number;
  writtenCost: number;
  candidateCost: number;
  margin: number;
  slicePhones: string[];
}

export interface GeneralCheckResult {
  suggestions: DeviationSuggestion[];
  /** Text mit angewendeten Klammer-Optionen. */
  text: string;
}

/**
 * Sucht Wörter, denen die Akustik klar widerspricht, und schlägt einen
 * phonetisch passenden Wörterbuchterm als Klammer-Option vor.
 *
 * Bewusst konservativ: nie stille Ersetzung, nur mit sicheren Nachbarankern,
 * maximal `GENERAL_MAX_SUGGESTIONS` Vorschläge pro Chunk.
 */
export function detectGeneralPhonemeDeviations(
  text: string,
  phones: string[],
  opts: GeneralCheckOptions,
): GeneralCheckResult {
  const noop: GeneralCheckResult = { suggestions: [], text };
  if (!text || !phones || phones.length === 0) return noop;
  const terms = (opts.terms ?? []).map((t) => t.trim()).filter(Boolean);
  if (terms.length === 0) return noop;

  const tokens = tokenizeTranscriptWithG2p(text);
  if (tokens.length < 3) return noop; // ohne Kontext keine Anker → nichts tun

  const prepared = preparePhones(phones);
  const alignment = alignTranscriptToPhones(tokens, prepared);
  // Ohne saubere Satzausrichtung gibt es keine verlässlichen Anker.
  if (alignment.quality < 0.5) return noop;

  const covered = opts.coveredRanges ?? [];
  const maxCandidates = opts.maxCandidates ?? 40;

  // Kandidatenindex: normalisiertes Wort → Originalterm (dedupliziert).
  const termIndex = new Map<string, string>();
  for (const term of terms) {
    const norm = normalizeWord(term);
    if (!norm || norm.length < 5) continue;
    if (!termIndex.has(norm)) termIndex.set(norm, term);
  }
  if (termIndex.size === 0) return noop;

  const suggestions: DeviationSuggestion[] = [];

  for (let i = 0; i < alignment.words.length; i++) {
    if (suggestions.length >= GENERAL_MAX_SUGGESTIONS) break;
    const word = alignment.words[i];
    const token = word.token;
    if (token.normalized.length < 5) continue;
    if (COMMON_WORDS.has(token.normalized)) continue;
    if (covered.some((r) => rangesOverlap(r, { start: token.start, end: token.end }))) continue;
    if (word.phoneStart == null || word.phoneEnd == null) continue;
    // Nur Wörter, deren akustische Lage durch das Satz-Alignment belegt ist.
    if (word.coverage < 0.6) continue;

    // Schritt 1: Ist das geschriebene Wort akustisch auffällig?
    // Das Fenster kommt direkt aus dem satzverankerten Alignment (die
    // Nachbarwörter sind die Anker); es wird NICHT nachträglich gesucht, damit
    // die anschließende Kandidatenbewertung auf exakt demselben Fenster läuft.
    const writtenRegion = scoreCandidatesInRegion([token.variants], prepared, word.phoneStart, word.phoneEnd, {
      fixedWindow: true,
    });
    const writtenCost = writtenRegion.scores[0].normalizedCost;
    if (writtenCost < GENERAL_ANOMALY_MIN_COST) continue;

    // Ankerpflicht: ein sicheres Nachbarwort muss existieren.
    const prev = alignment.words[i - 1];
    const next = alignment.words[i + 1];
    const prevOk = !!prev && prev.cost <= GENERAL_ANCHOR_MAX_COST && prev.phoneStart != null;
    const nextOk = !!next && next.cost <= GENERAL_ANCHOR_MAX_COST && next.phoneStart != null;
    if (!prevOk && !nextOk) continue;

    // Wörterbuchkandidaten vorfiltern (gleicher Anfangsbuchstabe, ähnliche Länge).
    const firstLetter = token.normalized[0];
    const prefiltered: string[] = [];
    for (const [norm, term] of termIndex) {
      if (norm === token.normalized) continue;
      if (norm[0] !== firstLetter) continue;
      if (Math.abs(norm.length - token.normalized.length) > 4) continue;
      prefiltered.push(term);
      if (prefiltered.length >= maxCandidates) break;
    }
    if (prefiltered.length === 0) continue;

    // Schritt 2: Kandidaten nur auf dem bereits gefundenen Fenster bewerten.
    const candidateVariants: string[][][] = prefiltered.map((term) => wordToIpaVariants(term));
    if (candidateVariants.some((v) => v.length === 0)) continue;

    const region = scoreCandidatesInRegion(
      candidateVariants,
      prepared,
      writtenRegion.windowStart,
      writtenRegion.windowEnd,
      { fixedWindow: true },
    );

    let bestIdx = -1;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let c = 0; c < region.scores.length; c++) {
      const cost = region.scores[c].normalizedCost;
      if (cost < bestCost) {
        bestCost = cost;
        bestIdx = c;
      }
    }
    if (bestIdx < 0) continue;

    const margin = writtenCost - bestCost;
    if (bestCost > GENERAL_CANDIDATE_MAX_COST || margin < GENERAL_MIN_MARGIN) continue;

    const candidate = applyDictionaryReplacementCase(token.word, prefiltered[bestIdx]);
    suggestions.push({
      written: token.word,
      candidate,
      replacement: `[${token.word}/${candidate}]`,
      start: token.start,
      end: token.end,
      writtenCost,
      candidateCost: bestCost,
      margin,
      slicePhones: prepared.slice(writtenRegion.windowStart, writtenRegion.windowEnd),
    });
  }

  if (suggestions.length === 0) return noop;

  let out = text;
  for (const s of [...suggestions].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, s.start) + s.replacement + out.slice(s.end);
  }
  return { suggestions, text: out };
}

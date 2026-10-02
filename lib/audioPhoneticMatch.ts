/**
 * Phone-Arbiter: entscheidet anhand der akustischen Kandidaten-Rangliste des
 * Phonem-Sidecars, ob ein von Voxtral geschriebenes Wort durch einen
 * Wörterbuch-Fachbegriff ersetzt, als Option angeboten oder nur markiert wird.
 *
 * Hintergrund: Voxtral-Mini-3B interpretiert seltene Fachwörter
 * („Gonalgie" → „Gonarthrose"). Das textbasierte Kölner-Phonetik-Matching kann
 * das prinzipiell nicht auffangen, weil die akustische Evidenz im Text bereits
 * verloren ist. Der Phone-Kanal liefert einen unabhängigen zweiten Zeugen.
 *
 * Der Sidecar rechnet die Ähnlichkeit selbst: `similarity = 1 − distance /
 * max(ref_len, fensterlänge)`, Fenster = Kandidatenlänge ±4. Wir schicken die
 * geschriebenen Wörter UND die Kandidatenterme mit und vergleichen nur noch die
 * zurückgegebenen Werte – reine, testbare Logik ohne eigenen G2P.
 *
 * Entscheidungsregeln (siehe tickets/phonem-sidecar/README.md):
 *   A — Unsinnswort:   W ist kein attestiertes Wort, Marge ≥ Δ  → ersetzen (nur mode 'full')
 *   B — reales Wort:   W ist ein häufiges Wort, Marge ≥ Δ       → Option [W|T] vorschlagen
 *   C — zwei Fachbegriffe: W und T attestiert                  → nur markieren [???]
 *   D — Marge zu klein: s(T) − s(W) < Δ (Startwert Δ = 0.15)   → keine Aktion
 */

import { colognePhonetic, levenshtein } from './phoneticMatch';

export type AudioPhoneticAction = 'replace' | 'suggest' | 'mark';

export interface AudioPhoneticOperation {
  /** Das von Voxtral geschriebene Wort (Original). */
  originalText: string;
  /** Der Wörterbuch-Fachbegriff, den die Akustik stützt. */
  suggestedText: string;
  /** 'replace' nur für Regel A im Modus 'full'; sonst 'suggest'/'mark'. */
  action: AudioPhoneticAction;
  /** Akustische Ähnlichkeit des geschriebenen Wortes. */
  similarityWritten: number;
  /** Akustische Ähnlichkeit des Kandidaten. */
  similarityCandidate: number;
  /** similarityCandidate − similarityWritten. */
  margin: number;
  /** Fundstelle im Chunk (Sekunden). */
  atSeconds: number;
}

/** Ein Kandidatenwort mit akustischer Ähnlichkeit (aus dem Sidecar). */
export interface CandidateScore {
  word: string;
  similarity: number;
  at?: number;
}

export interface AudioPhoneticArbiterInput {
  /** Der von Voxtral transkribierte Text des Chunks. */
  text: string;
  /** Kandidaten-Rangliste des Sidecars (enthält auch die geschriebenen Wörter). */
  candidateScores: CandidateScore[];
  /** Alle attestierten Fachbegriffe (correct-Wörter aus dem Wörterbuch). */
  terms: string[];
  /** 'detect' markiert/empfiehlt nur; 'full' darf Regel A ersetzen. */
  mode?: 'detect' | 'full';
  /** Mindestmarge Δ (Default 0.15). */
  delta?: number;
  /** Absolute Mindest-Ähnlichkeit des Kandidaten (Default 0 = aus). */
  minSimilarity?: number;
  /** Obergrenze der je Wort geprüften Kandidaten (Default 24). */
  candidateLimit?: number;
  /** Text-Ähnlichkeits-Untergrenze für die Kandidatenvorauswahl (Default 0.30). */
  candidateFloor?: number;
}

// ── Häufige deutsche Wörter ───────────────────────────────────────────────
// Diese Wörter sind legitimer Alltagstext und dürfen NIE still ersetzt werden
// (Regel B → nur Option). Deckt die im Vorschlag gemessenen Risikofälle ab.
const COMMON_WORDS = new Set<string>([
  'haushalt', 'haushalte', 'haushalts', 'forschung', 'vorstellung', 'vorstellungen',
  'behandlung', 'untersuchung', 'untersuchungen', 'befund', 'befunde', 'therapie',
  'patient', 'patientin', 'patienten', 'klinik', 'kliniken', 'arzt', 'ärztin', 'ärzte',
  'medizin', 'diagnose', 'prognose', 'operation', 'funktion', 'funktionen',
  'kontrolle', 'krankheit', 'schmerzen', 'bewegung', 'bewegungen', 'stellung',
]);

const MEDICAL_SUFFIX = /(algie|itis|ose|pathie|ämie|amie|urie|logie|skopie|plastik|ektomie|tomie|stomie|zyste|gie|throse|arthrose)$/;

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Normalisiert ein Wort für Vergleiche/Attestierung (klein, nur Buchstaben). */
export function normalizeWord(w: string): string {
  return (w || '').toLowerCase().replace(/[^a-zäöüß]/g, '');
}

/** Sieht das Wort wie ein medizinischer Fachbegriff aus (Regel-Kandidat)? */
export function isSuspiciousWord(word: string): boolean {
  if (!/^[A-ZÄÖÜ][a-zäöüß-]{4,}$/.test(word)) return false;
  const lower = word.toLowerCase();
  if (MEDICAL_SUFFIX.test(lower)) return true;
  // Häufige Alltagswörter mitprüfen: Sie dürfen nie still ersetzt werden
  // (Regel B → nur Option), müssen also überhaupt erst betrachtet werden.
  if (COMMON_WORDS.has(lower)) return true;
  return lower.length >= 9;
}

/** Zerlegt den Text in großgeschriebene, verdächtige Wörter (Reihenfolge erhalten). */
export function extractSuspiciousWords(text: string): string[] {
  const matches = (text || '').match(/[A-ZÄÖÜ][a-zäöüß-]{4,}/g) || [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const w of matches) {
    if (!isSuspiciousWord(w)) continue;
    const norm = normalizeWord(w);
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(w);
  }
  return out;
}

/** Ähnlichkeit zweier Wörter auf Zeichenebene (für die Kandidatenvorauswahl). */
function charSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const dist = levenshtein(a, b);
  return Math.max(0, 1 - dist / Math.max(a.length, b.length));
}

/**
 * Vorauswahl möglicher Kandidaten für ein geschriebenes Wort (rein textbasiert,
 * keine Phone nötig): gleicher Kölner-Code ODER Zeichen-Ähnlichkeit ≥ floor.
 * Begrenzt auf `limit`, nach Ähnlichkeit sortiert.
 */
export function prefilterCandidates(
  word: string,
  terms: string[],
  floor = 0.3,
  limit = 24,
): string[] {
  const normW = normalizeWord(word);
  if (!normW) return [];
  const codeW = colognePhonetic(word);
  const prefix3 = normW.slice(0, 3);
  const prefix4 = normW.slice(0, 4);
  const scored: Array<{ term: string; score: number }> = [];
  const seen = new Set<string>();
  for (const term of terms) {
    const normT = normalizeWord(term);
    if (!normT || normT === normW || seen.has(normT)) continue;
    const sim = charSimilarity(normW, normT);
    const codeCollision = !!codeW && codeW === colognePhonetic(term);
    // Gemeinsamer Wortanfang ist ein starkes Signal für Verwechslung (z. B.
    // "Gon…": Gonalgie ↔ Gonarthrose). Solche Terme NIE abschneiden, auch wenn
    // andere Kandidaten textuell näher liegen.
    const sharedPrefixLen = normW.length >= 4 && normT.length >= 4
      ? (prefix4 === normT.slice(0, 4) ? 4 : (prefix3 === normT.slice(0, 3) ? 3 : 0))
      : 0;
    if (sim >= floor || codeCollision || sharedPrefixLen >= 3) {
      seen.add(normT);
      // Score: Textähnlichkeit, angehoben bei Code-Kollision/Anfangsgleichheit
      scored.push({
        term,
        score: Math.max(sim, codeCollision ? floor + 0.01 : 0, sharedPrefixLen >= 4 ? 0.5 : sharedPrefixLen >= 3 ? 0.45 : 0),
      });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.term);
}

/**
 * Baut die `words`-Liste für den Sidecar-Aufruf: alle verdächtigen
 * geschriebenen Wörter UND deren vorausgewählte Kandidaten (dedupliziert).
 * Nur so kann der Arbiter s(W) UND s(T) aus derselben Rangliste vergleichen.
 */
export function buildCandidateWords(
  text: string,
  terms: string[],
  opts: { floor?: number; limit?: number } = {},
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (w: string) => {
    const norm = normalizeWord(w);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    out.push(w);
  };
  for (const w of extractSuspiciousWords(text)) {
    add(w);
    for (const c of prefilterCandidates(w, terms, opts.floor, opts.limit)) add(c);
  }
  return out;
}

/**
 * Kernfunktion: liefert für den Text alle Phone-begründeten Operationen.
 * Leere Liste, wenn keine Kandidaten/Terme vorliegen oder nichts die Marge
 * erreicht. Reine Funktion – kein I/O, wirft nie.
 */
export function arbitrate(input: AudioPhoneticArbiterInput): AudioPhoneticOperation[] {
  const delta = typeof input.delta === 'number' ? input.delta : 0.15;
  const minSim = typeof input.minSimilarity === 'number' ? input.minSimilarity : 0;
  return evaluateArbitration(input)
    .filter((d): d is WordEvaluation & { term: string; simWritten: number; simBest: number; action: AudioPhoneticAction } =>
      d.margin >= delta && d.simBest !== null && d.simBest >= minSim
      && d.term !== null && d.simWritten !== null && d.action !== null)
    .map((d) => ({
      originalText: d.word,
      suggestedText: d.term,
      action: d.action,
      similarityWritten: round3(d.simWritten),
      similarityCandidate: round3(d.simBest),
      margin: round3(d.margin),
      atSeconds: round3(d.at),
    }));
}

export interface ArbitrationDiagnosis {
  word: string;
  /** Akustische Ähnlichkeit des geschriebenen Wortes (null wenn nicht gesendet). */
  simWritten: number | null;
  term: string | null;
  simBest: number | null;
  margin: number;
  /** Würde die Aktion die Schwelle erreichen? */
  passesThreshold: boolean;
  /** Erreicht der Kandidat die absolute Mindest-Ähnlichkeit? */
  passesMinSim: boolean;
  action: AudioPhoneticAction | null;
}

/**
 * Diagnose: bewertet ALLE verdächtigen Wörter und liefert auch diejenigen, die
 * die Marge NICHT erreichen. Nur für Logging/Debug – ändert nichts.
 */
export function diagnoseArbitration(input: AudioPhoneticArbiterInput): ArbitrationDiagnosis[] {
  const delta = typeof input.delta === 'number' ? input.delta : 0.15;
  const minSim = typeof input.minSimilarity === 'number' ? input.minSimilarity : 0;
  return evaluateArbitration(input).map((d) => ({
    word: d.word,
    simWritten: d.simWritten === null ? null : round3(d.simWritten),
    term: d.term,
    simBest: d.simBest === null ? null : round3(d.simBest),
    margin: round3(d.margin),
    passesThreshold: d.margin >= delta,
    passesMinSim: d.simBest !== null && d.simBest >= minSim,
    action: d.action,
  }));
}

interface WordEvaluation {
  word: string;
  simWritten: number | null;
  term: string | null;
  simBest: number | null;
  margin: number;
  at: number;
  action: AudioPhoneticAction | null;
}

/**
 * Gemeinsame Bewertung aller verdächtigen Wörter (ohne Schwellenfilter).
 * Reine Funktion.
 */
function evaluateArbitration(input: AudioPhoneticArbiterInput): WordEvaluation[] {
  const { text, candidateScores, terms } = input;
  if (!text || !candidateScores || candidateScores.length === 0 || !terms || terms.length === 0) {
    return [];
  }
  const mode: 'detect' | 'full' = input.mode === 'full' ? 'full' : 'detect';
  const limit = typeof input.candidateLimit === 'number' ? input.candidateLimit : 24;
  const floor = typeof input.candidateFloor === 'number' ? input.candidateFloor : 0.3;

  const scoreMap = new Map<string, CandidateScore>();
  for (const c of candidateScores) {
    const norm = normalizeWord(c.word);
    if (!norm) continue;
    const prev = scoreMap.get(norm);
    if (!prev || c.similarity > prev.similarity) scoreMap.set(norm, c);
  }

  const termsNorm = new Set(terms.map(normalizeWord).filter(Boolean));
  const out: WordEvaluation[] = [];
  const handled = new Set<string>();

  for (const word of extractSuspiciousWords(text)) {
    const normW = normalizeWord(word);
    if (!normW || handled.has(normW)) continue;

    const written = scoreMap.get(normW);
    if (!written) {
      // Kein akustischer Score → Wort wurde nicht mitgesendet; nicht beurteilbar.
      out.push({ word, simWritten: null, term: null, simBest: null, margin: 0, at: 0, action: null });
      continue;
    }
    const simW = written.similarity;

    let best: { term: string; sim: number; at: number } | null = null;
    for (const term of prefilterCandidates(word, terms, floor, limit)) {
      const sc = scoreMap.get(normalizeWord(term));
      if (!sc) continue;
      if (!best || sc.similarity > best.sim) best = { term, sim: sc.similarity, at: sc.at ?? 0 };
    }
    if (!best) {
      out.push({ word, simWritten: simW, term: null, simBest: null, margin: 0, at: 0, action: null });
      continue;
    }

    const writtenAttested = termsNorm.has(normW);
    const candidateAttested = termsNorm.has(normalizeWord(best.term));
    let action: AudioPhoneticAction;
    if (writtenAttested && candidateAttested) {
      action = 'mark'; // Regel C: zwei Fachbegriffe → nie automatisch tauschen
    } else if (COMMON_WORDS.has(normW)) {
      action = 'suggest'; // Regel B: reales Alltagswort → nur Option
    } else {
      action = mode === 'full' ? 'replace' : 'suggest'; // Regel A
    }
    if (mode === 'detect' && action === 'replace') action = 'mark';

    out.push({
      word,
      simWritten: simW,
      term: best.term,
      simBest: best.sim,
      margin: best.sim - simW,
      at: best.at,
      action,
    });
    handled.add(normW);
  }

  return out;
}

// ── Anwendung der Hinweise auf den Text ──────────────────────────────────

/** Unicode-sichere Wortgrenzen (wie im Wörterbuch-Matching). */
function replaceWholeWord(text: string, word: string, replacement: string): string {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(?<![A-ZÄÖÜa-zäöüß])${escaped}(?![A-ZÄÖÜa-zäöüß])`, 'g');
  return text.replace(regex, replacement);
}

/**
 * Wendet die Phone-Hinweise auf den Text an.
 *
 * - `replace` (nur Modus `full`, Regel A): Wort wird direkt ersetzt.
 * - `suggest`/`mark`: das Wort wird durch eine Klammer-Option
 *   `[geschrieben/kandidat]` ersetzt. Die bestehende Klammer-UI
 *   (BracketHighlight / bracketOptionSplit, Trenner `/`) lässt den Nutzer
 *   entscheiden – nichts wird still geändert. Regel C (zwei Fachbegriffe)
 *   landet bewusst ebenfalls nur als Option im Text, nie als Ersetzung.
 *
 * Reine Funktion – kein I/O.
 */
export function applyAudioPhoneticHints(
  text: string,
  operations: AudioPhoneticOperation[],
): string {
  if (!text || !operations || operations.length === 0) return text;
  let out = text;
  for (const op of operations) {
    if (!op.originalText || !op.suggestedText) continue;
    if (op.originalText === op.suggestedText) continue;
    const replacement = op.action === 'replace'
      ? op.suggestedText
      : `[${op.originalText}/${op.suggestedText}]`;
    out = replaceWholeWord(out, op.originalText, replacement);
  }
  return out;
}

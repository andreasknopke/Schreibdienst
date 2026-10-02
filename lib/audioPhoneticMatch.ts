/**
 * Phone-Arbiter: entscheidet anhand akustischer Evidenz (Phone aus dem
 * Phonem-Sidecar), ob ein von Voxtral geschriebenes Wort durch einen
 * Wörterbuch-Fachbegriff ersetzt, als Option angeboten oder nur markiert wird.
 *
 * Hintergrund: Voxtral-Mini-3B interpretiert seltene Fachwörter
 * („Gonalgie" → „Gonarthrose"). Das textbasierte Kölner-Phonetik-Matching kann
 * das prinzipiell nicht auffangen, weil die akustische Evidenz im Text bereits
 * verloren ist. Der Phone-Kanal liefert einen unabhängigen zweiten Zeugen.
 *
 * Entscheidungsregeln (siehe tickets/phonem-sidecar/README.md):
 *   A — Unsinnswort:   W ist kein attestiertes Wort, Marge ≥ Δ  → ersetzen (nur mode 'full')
 *   B — reales Wort:   W ist ein häufiges Wort, Marge ≥ Δ       → Option [W|T] vorschlagen
 *   C — zwei Fachbegriffe: W und T attestiert                  → nur markieren [???]
 *   D — Marge zu klein: |s(T) − s(W)| < Δ                      → keine Aktion
 *
 * Die Funktion ist bewusst rein (kein I/O außer der injizierten g2p-Funktion)
 * und damit vollständig unit-testbar.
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
  /** Phone-Ähnlichkeit des geschriebenen Wortes zur Akustik. */
  similarityWritten: number;
  /** Phone-Ähnlichkeit des Kandidaten zur Akustik. */
  similarityCandidate: number;
  /** similarityCandidate − similarityWritten. */
  margin: number;
  /** Geschätzte Position im Chunk (Sekunden). */
  atSeconds: number;
}

export interface AudioPhoneticArbiterInput {
  /** Der von Voxtral transkribierte Text des Chunks. */
  text: string;
  /** Die Phone der Akustik (IPA). */
  phones: string[];
  /** Startzeit je Phone (s, relativ zum Chunk). */
  frames?: number[];
  /** Alle attestierten Fachbegriffe (correct-Wörter aus dem Wörterbuch). */
  terms: string[];
  /** G2P-Funktion für ein Wort (IPA-Token). null, wenn nicht verfügbar. */
  g2p: (word: string) => Promise<string[] | null>;
  /** 'detect' markiert/empfiehlt nur; 'full' darf Regel A ersetzen. */
  mode?: 'detect' | 'full';
  /** Mindestmarge Δ (Default 0.15). */
  delta?: number;
  /** Obergrenze der je Wort geprüften Kandidaten (Default 24). */
  candidateLimit?: number;
  /** Text-Ähnlichkeits-Untergrenze für die Kandidatenvorauswahl (Default 0.30). */
  candidateFloor?: number;
}

// ── Häufige deutsche Wörter ───────────────────────────────────────────────
// Diese Wörter sind legitimer Alltagstext und dürfen NIE still ersetzt werden
// (Regel B → nur Option). Deckt genau die im Vorschlag gemessenen Risikofälle ab.
const COMMON_WORDS = new Set<string>([
  'haushalt', 'haushalte', 'haushalts', 'forschung', 'vorstellung', 'vorstellungen',
  'behandlung', 'untersuchung', 'untersuchungen', 'befund', 'befunde', 'therapie',
  'patient', 'patientin', 'patienten', 'klinik', 'kliniken', 'arzt', 'ärztin', 'ärzte',
  'medizin', 'diagnose', 'prognose', 'operation', 'funktion', 'funktionen',
  'kontrolle', 'krankheit', 'schmerzen', 'bewegung', 'bewegungen', 'stellung',
]);

const MEDICAL_SUFFIX = /(algie|itis|ose|pathie|ämie|amie|urie|logie|skopie|plastik|ektomie|tomie|stomie|zyste|gie|throse|arthrose)$/;

function round2(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/** Normalisiert ein Wort für Vergleiche/Attestierung (klein, nur Buchstaben). */
export function normalizeWord(w: string): string {
  return (w || '').toLowerCase().replace(/[^a-zäöüß]/g, '');
}

/** IPA-Token in Vokalklassen überführen (u/uː/ʊ → U, o/oː/ɔ → O, …). */
function vowelClass(token: string): string | null {
  if (/[uʊ]/.test(token)) return 'U';
  if (/[oɔ]/.test(token)) return 'O';
  if (/[iɪ]/.test(token)) return 'I';
  if (/[yʏ]/.test(token)) return 'Y';
  if (/[øœ]/.test(token)) return 'OE';
  if (/[eɛəɐ]/.test(token)) return 'E';
  if (/[aɑ]/.test(token)) return 'A';
  return null;
}

/** Vokal-Klassen + Längenkollaps: identische Nachbarn zusammenfassen. */
export function collapsePhones(tokens: string[]): string[] {
  const mapped = tokens.filter(Boolean).map((t) => vowelClass(t) ?? t);
  const out: string[] = [];
  for (const t of mapped) {
    if (out.length === 0 || out[out.length - 1] !== t) out.push(t);
  }
  return out;
}

/** Ähnlichkeit zweier Phone-Ketten (1 − Levenshtein/maxLänge). */
export function phoneSimilarity(a: string[], b: string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const maxLen = Math.max(a.length, b.length);
  return Math.max(0, 1 - tokenLevenshtein(a, b) / maxLen);
}

/** Token-Levenshtein über zwei Token-Arrays. */
function tokenLevenshtein(a: string[], b: string[]): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[n];
}

export interface WindowMatch {
  similarity: number;
  startIdx: number;
  length: number;
}

/**
 * Sucht das ähnlichste Fenster in `phones` für die Referenzkette `ref`.
 * Fensterlänge variiert um ±slack (Standard 4), um Dehnungen/Übersprechen
 * abzufangen.
 */
export function bestWindow(phones: string[], ref: string[], slack = 4): WindowMatch {
  if (phones.length === 0 || ref.length === 0) {
    return { similarity: 0, startIdx: 0, length: ref.length };
  }
  const minLen = Math.max(1, ref.length - slack);
  const maxLen = Math.min(phones.length, ref.length + slack);
  let best: WindowMatch = { similarity: 0, startIdx: 0, length: ref.length };
  for (let len = minLen; len <= maxLen; len++) {
    for (let start = 0; start + len <= phones.length; start++) {
      const sim = phoneSimilarity(phones.slice(start, start + len), ref);
      if (sim > best.similarity) {
        best = { similarity: sim, startIdx: start, length: len };
      }
    }
  }
  return best;
}

/** Ähnlichkeit zweier Wörter auf Zeichenebene (für die Kandidatenvorauswahl). */
function charSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  const dist = levenshtein(a, b);
  return Math.max(0, 1 - dist / Math.max(a.length, b.length));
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

/**
 * Vorauswahl möglicher Kandidaten für ein geschriebenes Wort.
 * Rein textbasiert (keine Phone nötig): gleicher Kölner-Code ODER
 * Zeichen-Ähnlichkeit ≥ floor. Begrenzt auf `limit` nach Ähnlichkeit sortiert.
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
  const scored: Array<{ term: string; score: number }> = [];
  const seen = new Set<string>();
  for (const term of terms) {
    const normT = normalizeWord(term);
    if (!normT || normT === normW || seen.has(normT)) continue;
    const sim = charSimilarity(normW, normT);
    const codeT = colognePhonetic(term);
    const codeCollision = !!codeW && codeW === codeT;
    if (sim >= floor || codeCollision) {
      seen.add(normT);
      scored.push({ term, score: Math.max(sim, codeCollision ? floor + 0.01 : 0) });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.term);
}

/** Zerlegt den Text in großgeschriebene Wörter (deutsche Fachbegriffe). */
function extractWords(text: string): string[] {
  const matches = text.match(/[A-ZÄÖÜ][a-zäöüß-]{4,}/g);
  return matches || [];
}

/**
 * Kernfunktion: liefert für den Text alle Phone-begründeten Operationen.
 * Leere Liste, wenn keine Phone/Einträge vorliegen oder der Arbiter nichts
 * sicheres findet. Wirft nie – Fehler in g2p führen nur zum Überspringen.
 */
export async function arbitrate(input: AudioPhoneticArbiterInput): Promise<AudioPhoneticOperation[]> {
  const { text, phones, frames = [], terms, g2p } = input;
  if (!text || !phones || phones.length === 0 || !terms || terms.length === 0) {
    return [];
  }
  const mode: 'detect' | 'full' = input.mode === 'full' ? 'full' : 'detect';
  const delta = typeof input.delta === 'number' ? input.delta : 0.15;
  const limit = typeof input.candidateLimit === 'number' ? input.candidateLimit : 24;
  const floor = typeof input.candidateFloor === 'number' ? input.candidateFloor : 0.3;

  const termsNorm = new Set(terms.map(normalizeWord).filter(Boolean));
  const collapsedPhones = collapsePhones(phones);
  const words = extractWords(text);
  const operations: AudioPhoneticOperation[] = [];
  const handled = new Set<string>();

  for (const word of words) {
    if (!isSuspiciousWord(word)) continue;
    const normW = normalizeWord(word);
    if (!normW || handled.has(normW)) continue;

    const rawW = await safeG2P(g2p, word);
    if (!rawW || rawW.length === 0) continue;
    const refW = collapsePhones(rawW);
    const simW = bestWindow(collapsedPhones, refW).similarity;

    const candidates = prefilterCandidates(word, terms, floor, limit);
    let best: { term: string; sim: number; startIdx: number } | null = null;
    for (const term of candidates) {
      const rawT = await safeG2P(g2p, term);
      if (!rawT || rawT.length === 0) continue;
      const win = bestWindow(collapsedPhones, collapsePhones(rawT));
      if (!best || win.similarity > best.sim) {
        best = { term, sim: win.similarity, startIdx: win.startIdx };
      }
    }
    if (!best) continue;

    const margin = best.sim - simW;
    if (margin < delta) continue; // Regel D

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

    const atSeconds = frames.length > 0 ? (frames[Math.min(best.startIdx, frames.length - 1)] ?? 0) : 0;

    operations.push({
      originalText: word,
      suggestedText: best.term,
      action,
      similarityWritten: round2(simW),
      similarityCandidate: round2(best.sim),
      margin: round2(margin),
      atSeconds: round2(atSeconds),
    });
    handled.add(normW);
  }

  return operations;
}

async function safeG2P(
  g2p: (word: string) => Promise<string[] | null>,
  word: string,
): Promise<string[] | null> {
  try {
    return await g2p(word);
  } catch {
    return null;
  }
}

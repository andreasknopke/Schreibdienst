/**
 * Text-Operationen aus dem Phone-Kanal (akustische Evidenz).
 *
 * Nachfolger des früheren „Arbiters": Die eigentliche Erkennung läuft jetzt in
 * `lib/phonemeCologne.ts` – dort wird die IPA-Phonem-Kette durch die KÖLNER
 * PHONETIK geschickt und im vorhandenen Wörterbuch-Index nachgeschlagen (genau
 * wie für Voxtrals Wörter). Dieses Modul enthält nur noch
 *   - die gemeinsamen, reinen Hilfsfunktionen (Normalisierung, Wortlisten), und
 *   - das Anwenden der fertigen Hinweise auf den Text.
 */

export type AudioPhoneticAction = 'replace' | 'suggest' | 'mark';

export interface AudioPhoneticOperation {
  /** Das von Voxtral geschriebene Wort (Original). */
  originalText: string;
  /** Der Wörterbuch-Fachbegriff, den die Akustik stützt. */
  suggestedText: string;
  /** 'replace' nur für Regel A im Modus 'full'; sonst 'suggest'/'mark'. */
  action: AudioPhoneticAction;
  /** Akustische Ähnlichkeit des geschriebenen Wortes (0, wenn nicht verwendet). */
  similarityWritten: number;
  /** Akustische Ähnlichkeit des Kandidaten (0, wenn nicht verwendet). */
  similarityCandidate: number;
  /** similarityCandidate − similarityWritten. */
  margin: number;
  /** Fundstelle im Chunk (Sekunden). */
  atSeconds: number;
}

// ── Häufige deutsche Wörter ───────────────────────────────────────────────
// Diese Wörter sind legitimer Alltagstext und dürfen NIE still ersetzt werden
// (Regel B → nur Option). Deckt die im Konzept gemessenen Risikofälle ab.
export const COMMON_WORDS = new Set<string>([
  'haushalt', 'haushalte', 'haushalts', 'forschung', 'vorstellung', 'vorstellungen',
  'behandlung', 'untersuchung', 'untersuchungen', 'befund', 'befunde', 'therapie',
  'patient', 'patientin', 'patienten', 'klinik', 'kliniken', 'arzt', 'ärztin', 'ärzte',
  'medizin', 'diagnose', 'prognose', 'operation', 'funktion', 'funktionen',
  'kontrolle', 'krankheit', 'schmerzen', 'bewegung', 'bewegungen', 'stellung',
]);

const MEDICAL_SUFFIX = /(algie|itis|ose|pathie|ämie|amie|urie|logie|skopie|plastik|ektomie|tomie|stomie|zyste|gie|throse|arthrose)$/;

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
 * - `replace` (nur Modus `full`, Regel A): Wort wird direkt ersetzt, aber als
 *   Marker `⟦orig→new⟧` eingefügt, damit das UI die phonetische Korrektur
 *   sichtbar machen kann (kursiv/rot + Hover mit Original und Wörterbuch-Variante).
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
      ? formatPhonemeMark(op.originalText, op.suggestedText)
      : `[${op.originalText}/${op.suggestedText}]`;
    out = replaceWholeWord(out, op.originalText, replacement);
  }
  return out;
}

// ── Phonem-Korrektur-Marker ──────────────────────────────────────────────
// `⟦original→ersetzung⟧` kennzeichnet ein still ersetztes Wort. Statische
// Renderer zeigen nur die Ersetzung (kursiv/rot) mit Hover-Titel; der Editor
// faltet den Marker zu einem kursiven Wort zusammen, damit der gespeicherte
// Text sauber bleibt.

export const PHONEME_MARK_OPEN = '⟦';
export const PHONEME_MARK_CLOSE = '⟧';
export const PHONEME_MARK_SEP = '→';

const PHONEME_MARK_RE = /⟦([^⟦⟧→]*)→([^⟦⟧→]*)⟧/g;

export interface PhonemeMark {
  /** Das von Voxtral geschriebene Wort (Original). */
  original: string;
  /** Der phonetisch gefundene Wörterbuch-Term. */
  replacement: string;
  /** Start-Offset im Text (inkl. Marker). */
  start: number;
  /** End-Offset im Text (exklusiv). */
  end: number;
}

/** Baut den Marker für eine phonetische Ersetzung. */
export function formatPhonemeMark(original: string, replacement: string): string {
  return `${PHONEME_MARK_OPEN}${original}${PHONEME_MARK_SEP}${replacement}${PHONEME_MARK_CLOSE}`;
}

/** Findet alle Phonem-Korrektur-Marker im Text. */
export function parsePhonemeMarks(text: string): PhonemeMark[] {
  const out: PhonemeMark[] = [];
  if (!text) return out;
  PHONEME_MARK_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PHONEME_MARK_RE.exec(text)) !== null) {
    out.push({ original: m[1], replacement: m[2], start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/** Ersetzt jeden Marker durch die reine Ersetzung (für Export/LLM-Text). */
export function stripPhonemeMarks(text: string): string {
  if (!text) return text;
  return text.replace(PHONEME_MARK_RE, (_full, _orig, replacement: string) => replacement);
}

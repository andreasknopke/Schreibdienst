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

import { buildKpTermIndex, scanPhonemesForTerms } from './phonemeCologne';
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
 * Korrigiert akustisch belegte Verwechslungen.
 *
 * Es werden ausschließlich Einträge betrachtet, deren `word` im Text vorkommt.
 * Kommt kein Schlüsselwort vor, passiert nichts (und der Aufrufer ruft den
 * Sidecar gar nicht erst ab).
 */
export function correctConfusableWords(
  text: string,
  phones: string[],
  entries: ConfusableEntry[],
): ConfusableCorrectionResult {
  if (!text || !phones || phones.length === 0 || !entries || entries.length === 0) {
    return { text, corrections: [] };
  }

  const tokenNorms = new Set(tokenizeWords(text).map(normalizeWord));
  const active = entries.filter((e) => e.word && tokenNorms.has(normalizeWord(e.word)));
  if (active.length === 0) return { text, corrections: [] };

  // Kandidaten = Schlüsselwörter + Alternativen der aktiven Einträge.
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const e of active) {
    for (const term of [e.word, ...e.alternatives]) {
      const norm = normalizeWord(term);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      candidates.push(term);
    }
  }

  const matches = scanPhonemesForTerms(phones, buildKpTermIndex(candidates));

  // Gefundene Terme (normalisiert) → Länge des besten Phonem-Fensters.
  const found = new Map<string, number>();
  for (const m of matches) {
    const key = normalizeWord(m.term);
    const prev = found.get(key) ?? -1;
    if (m.phoneCount > prev) found.set(key, m.phoneCount);
  }

  let out = text;
  const corrections: ConfusableCorrection[] = [];
  const handled = new Set<string>();

  for (const e of active) {
    const keyNorm = normalizeWord(e.word);
    if (handled.has(keyNorm)) continue;
    // Geschriebenes Wort akustisch bestätigt → nichts ersetzen.
    if (found.has(keyNorm)) continue;

    // Akustisch belegte Alternative mit dem längsten Fenster gewinnt.
    let best: { term: string; phoneCount: number } | null = null;
    for (const alt of e.alternatives) {
      const altNorm = normalizeWord(alt);
      if (!altNorm || altNorm === keyNorm) continue;
      const count = found.get(altNorm);
      if (count === undefined) continue;
      if (!best || count > best.phoneCount) best = { term: alt, phoneCount: count };
    }
    if (!best) continue;

    out = replaceWholeWord(out, e.word, best.term);
    corrections.push({ from: e.word, to: best.term });
    handled.add(keyNorm);
  }

  return { text: out, corrections };
}

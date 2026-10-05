/**
 * Wortweise Ausrichtung des geschriebenen Textes auf die akustische Phone-Kette.
 *
 * Ersetzt das frühere blinde gleitende Fenster-Scannen (`scanPhonemesForTerms`):
 * Der Text wird links nach rechts Wort für Wort „verzehrt". Pro Wort wird der
 * Phone-Ausschnitt isoliert, der zu ihm gehört, und dann der Kölner-Code des
 * Ausschnitts mit dem des geschriebenen Wortes verglichen.
 *
 * Kernidee: Voxtral & Co. „interpretieren" seltene Fachwörter um (gesprochen
 * „Gonalgie" → geschrieben „Gonarthrose", gesprochen „insuffizient" → geschrieben
 * „ungenügend"). Das geschriebene Wort passt dann phonetisch NICHT zu den
 * tatsächlichen Phones. Genau diese Stellen („Problemkinder") werden gesucht und
 * im Wörterbuch nachgeschlagen: passt der AUSSCHNITT zu einem Wörterbuchterm,
 * gewinnt die Akustik.
 *
 * Wichtig: Verglichen wird Voxtrals Wort gegen den AKUSTIK-Ausschnitt, nicht
 * Wort gegen Wort. Deshalb funktioniert es auch bei semantischen Ersetzungen
 * ohne Lautähnlichkeit („insuffizient"/„ungenügend") – der Ausschnitt enthält
 * nämlich das tatsächlich gesprochene „insuffizient". Eine Ähnlichkeitsprüfung
 * der beiden geschriebenen Wörter wäre hier falsch.
 *
 * Die Wortgrenzen kommen aus den `frames` (Onset-Zeiten je Phone): eine größere
 * Lücke zwischen zwei Phones (Silence) ist eine verlässliche Wortgrenze.
 * Zusätzlich begrenzen ein Code-Abgleich (Selbsttreffer/Wörterbuchtreffer) und
 * eine längenabhängige Obergrenze das Fenster, damit auch flüssige Passagen
 * ohne Pause funktionieren.
 */

import { colognePhonetic, levenshtein } from './phoneticMatch';
import { cologneFromPhonemes, phoneToKpDigits, type KpTerm } from './phonemeCologne';
import { normalizeWord, type AudioPhoneticOperation } from './audioPhoneticMatch';

export interface AlignTextToPhonesOptions {
  mode?: 'detect' | 'full';
  /** Kölner-Index der Wörterbuchterme (Akustik-Code → Term). */
  kpIndex: Map<string, KpTerm[]>;
  /**
   * Pausen-Schwelle in ms: ein größerer Zeitabstand zwischen zwei Phone-Onsets
   * gilt als Wortgrenze. Default 200.
   */
  pauseMs?: number;
  /** Max. Phone je Wort, über die nach Selbst-/Wörterbuchtreffern gesucht wird (× Buchstaben). Default 2. */
  maxPhoneFactor?: number;
  /** Phone je Buchstabe, wenn weder Treffer noch Pause greift. Default 0.9. */
  fallbackPhoneRatio?: number;
  /**
   * Mindestlänge des Kölner-Codes eines Terms, der eine Ersetzung auslösen darf.
   * Kurze Codes (2–3 Ziffern) kollidieren zu leicht. Default 4.
   */
  minCodeLength?: number;
  /**
   * Ab welcher Code-Unähnlichkeit geschriebenes Wort und Akustik-Ausschnitt als
   * „Problemkind" gelten. `similarity < divergenceThreshold` → untersuchen.
   * Default 0.6 (toleriert Orthographie-Rauschen wie „Patient" → ts, fängt aber
   * „Gonarthrose" → 4654). 1 = immer untersuchen, 0 = nie.
   */
  divergenceThreshold?: number;
}

/** Zerlegt den Text in Wörter (Reihenfolge erhalten), inkl. Bindestrich-Wörtern. */
export function tokenizeWords(text: string): string[] {
  return (text || '').match(/[A-Za-zÄÖÜäöüß]+(?:-[A-Za-zÄÖÜäöüß]+)*/g) || [];
}

/** 1 − Levenshtein/maxLen: 1 = identisch, 0 = völlig verschieden. */
function codeSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  return 1 - levenshtein(a, b) / Math.max(a.length, b.length);
}

/** true, wenn der Phone als reiner Vokal (nur Nullen) kodiert wird. */
function isVowelPhone(phone: string | undefined): boolean {
  if (!phone) return false;
  const digits = phoneToKpDigits(phone);
  return digits.length > 0 && digits.every((d) => d === 0);
}

/**
 * Indizes `i`, NACH denen eine Pause liegt (Zeitabstand zwischen Phone `i` und
 * `i+1` > Schwelle). Leere Menge, wenn keine `frames` vorliegen.
 */
export function pauseAfterSet(phones: string[], frames: number[], pauseMs: number): Set<number> {
  const out = new Set<number>();
  if (!frames || frames.length !== phones.length) return out;
  const threshold = pauseMs / 1000;
  for (let i = 0; i < phones.length - 1; i++) {
    if (frames[i + 1] - frames[i] > threshold) out.add(i);
  }
  return out;
}

export interface SegmentResolution {
  /** Endindex (exklusiv) des Phone-Ausschnitts für das Wort. */
  end: number;
  /** Kölner-Code des Ausschnitts. */
  code: string;
}

/**
 * Bestimmt das Phone-Fenster `[p, end)` für ein geschriebenes Wort.
 *
 * Anker, nach denen das Fenster enden kann (Priorität):
 *  1. **Selbsttreffer** (`selfEnd`): kürzestes Fenster, dessen Code exakt dem
 *     Wortcode entspricht – die Akustik bestätigt das Wort.
 *  2. **Wörterbuchtreffer** (`dictEnd`): kürzestes Fenster, dessen Code einen
 *     Wörterbuchterm trifft – die Akustik spricht möglicherweise ein anderes,
 *     bekanntes Wort (Gonalgie).
 *  3. **Pause** (`pauseEnd`): eine Onset-Lücke beendet das Wort (Cap).
 *  4. **Fallback**: proportional zur Buchstabenzahl, falls kein Anker greift.
 *
 * Danach werden nachlaufende Vokale (kodieren nur 0) mitgenommen, damit das
 * nächste Wort an einem Konsonanten beginnt.
 */
export function resolveWordSegment(
  word: string,
  phones: string[],
  p: number,
  kpIndex: Map<string, KpTerm[]>,
  minCodeLength: number,
  pauses: Set<number>,
  maxPhoneFactor: number,
  fallbackPhoneRatio: number,
): SegmentResolution {
  const cw = colognePhonetic(word);
  const letters = normalizeWord(word).length;
  const searchCap = Math.min(phones.length, p + Math.max(3, Math.ceil(letters * maxPhoneFactor)));
  const fallbackEnd = Math.min(phones.length, p + Math.max(1, Math.round(letters * fallbackPhoneRatio)));

  let selfEnd = Number.POSITIVE_INFINITY;
  let dictEnd = Number.POSITIVE_INFINITY;
  let pauseEnd = Number.POSITIVE_INFINITY;

  for (let q = p + 1; q <= searchCap; q++) {
    // Pause zwischen Phone q-1 und q → Fenster endet hier, nicht darüber hinaus.
    if (pauses.has(q - 1)) {
      pauseEnd = q;
      break;
    }

    const code = cologneFromPhonemes(phones.slice(p, q));
    if (!code) continue;

    if (selfEnd === Number.POSITIVE_INFINITY && code === cw) selfEnd = q;

    if (dictEnd === Number.POSITIVE_INFINITY && code.length >= minCodeLength) {
      const terms = kpIndex.get(code);
      if (terms && terms.length > 0) dictEnd = q;
    }
  }

  // Anker mit Priorität; Pause ist zusätzlich immer ein Cap.
  let end: number;
  if (Number.isFinite(selfEnd)) end = selfEnd;
  else if (Number.isFinite(dictEnd)) end = dictEnd;
  else if (Number.isFinite(pauseEnd)) end = pauseEnd;
  else end = fallbackEnd;
  if (Number.isFinite(pauseEnd)) end = Math.min(end, pauseEnd);
  end = Math.min(end, searchCap);
  if (end <= p) end = p + 1;

  // Nachlaufende Vokale (nur Nullen) mitnehmen.
  while (end < searchCap && end !== pauseEnd && isVowelPhone(phones[end])) {
    end++;
  }

  const code = cologneFromPhonemes(phones.slice(p, end));
  return { end, code };
}

/**
 * Richtet den Text Wort für Wort auf die Phone-Kette aus und liefert die
 * Phonem-Korrekturen („Problemkinder").
 *
 * Pro Wort-Slot:
 *  1. Ausschnitt isolieren (siehe `resolveWordSegment`).
 *  2. `cW` (geschrieben) vs. `cS` (Akustik) vergleichen.
 *  3. Nur wenn sie stark divergieren (`similarity < divergenceThreshold`):
 *     `cS` im Wörterbuch nachschlagen. Passt ein Term `T` → `W` durch `T`
 *     ersetzen (`full`) bzw. markieren (`detect`).
 *
 * Reine Funktion – kein I/O.
 */
export function alignTextToPhones(
  text: string,
  phones: string[],
  frames: number[],
  opts: AlignTextToPhonesOptions,
): AudioPhoneticOperation[] {
  if (!phones || phones.length === 0) return [];
  const words = tokenizeWords(text);
  if (words.length === 0) return [];

  const mode = opts.mode === 'detect' ? 'detect' : 'full';
  const pauseMs = opts.pauseMs ?? 200;
  const maxPhoneFactor = opts.maxPhoneFactor ?? 2;
  const fallbackPhoneRatio = opts.fallbackPhoneRatio ?? 0.9;
  const minCodeLength = opts.minCodeLength ?? 4;
  const divergenceThreshold = opts.divergenceThreshold ?? 0.6;

  const pauses = pauseAfterSet(phones, frames || [], pauseMs);
  const out: AudioPhoneticOperation[] = [];
  const emitted = new Set<string>();

  let p = 0;
  for (const word of words) {
    if (p >= phones.length) break;
    const normW = normalizeWord(word);
    if (!normW) continue;

    const seg = resolveWordSegment(
      word,
      phones,
      p,
      opts.kpIndex,
      minCodeLength,
      pauses,
      maxPhoneFactor,
      fallbackPhoneRatio,
    );
    p = seg.end;

    if (!seg.code) continue;

    const cw = colognePhonetic(word);
    const similarity = codeSimilarity(cw, seg.code);

    // Nur „Problemkinder": das geschriebene Wort erklärt die Akustik nicht.
    if (similarity >= divergenceThreshold) continue;

    // Akustik-Code im Wörterbuch nachschlagen.
    const candidates = opts.kpIndex.get(seg.code) || [];
    let best: KpTerm | null = null;
    for (const cand of candidates) {
      if (cand.code.length < minCodeLength) continue;
      if (normalizeWord(cand.term) === normW) continue; // identisch → nichts
      if (!best || cand.term.length > best.term.length) best = cand;
    }
    if (!best) continue;

    const key = `${normW}\u0000${normalizeWord(best.term)}`;
    if (emitted.has(key)) continue;
    emitted.add(key);

    out.push({
      originalText: word,
      suggestedText: best.term,
      action: mode === 'detect' ? 'mark' : 'replace',
      similarityWritten: similarity,
      similarityCandidate: 1,
      margin: 1 - similarity,
      atSeconds: frames && Number.isFinite(frames[seg.end - 1]) ? frames[seg.end - 1] : 0,
    });
  }

  return out;
}

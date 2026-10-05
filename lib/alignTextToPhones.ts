/**
 * Wortweise Ausrichtung des geschriebenen Textes auf die akustische Phone-Kette.
 *
 * Ersetzt das frühere gleitende Fenster-Scannen (`scanPhonemesForTerms`): statt
 * beliebige Phone-Fenster blind gegen das Wörterbuch zu prüfen, wird der Text
 * links nach rechts Wort für Wort „verzehrt". Pro Wort wird das kürzeste Phone-
 * Fenster bestimmt, dessen Kölner-Code zum geschriebenen Wort passt.
 *
 * GRUNDREGEL: Ein Eingriff ist NUR erlaubt, wenn die Akustik an der Wortposition
 * einen ANDEREN, verwechselbaren Wörterbuch-Begriff ergibt (z. B. gesprochen
 * „Gonalgie", geschrieben „Gonarthrose"). Nie wird ein Wörterbuch-Wort allein
 * über den Text mit einem anderen gematcht – dafür ist ausschließlich das
 * korrespondierende Phonem zuständig. Orthographie-Rauschen (z. B. „Patient" →
 * ts) erzeugt keinen Eingriff, weil es keinen verwechselbaren Wörterbuch-Term
 * trifft.
 */

import { colognePhonetic, findPhoneticMatch, type PhoneticDictEntry } from './phoneticMatch';
import { cologneFromPhonemes, isConfusable, type KpTerm } from './phonemeCologne';
import { normalizeWord, type AudioPhoneticOperation } from './audioPhoneticMatch';

export interface AlignTextToPhonesOptions {
  /** 'detect' markiert nur, 'full' ersetzt still. Default 'full'. */
  mode?: 'detect' | 'full';
  /** Text-basierter Wörterbuch-Index (Gate: welche Wörter sind Wörterbuch-Terme). */
  textIndex?: { byPhoneticCode: Map<string, PhoneticDictEntry[]>; allEntries: PhoneticDictEntry[] };
  /** Kölner-Term-Index (Akustik-Code → Wörterbuch-Terme). */
  kpIndex: Map<string, KpTerm[]>;
  /** Mindest-Konfidenz des Gate-Treffers. Default 0.75. */
  gateConfidence?: number;
  /** Pausen-Schwelle in ms für einen Wortgrenzen-Hinweis aus frames. Default 200. */
  pauseMs?: number;
  /** Max. Phone je Wort, um die nach Selbst-/Wörterbuch-Treffern gesucht wird (× Buchstaben). Default 2. */
  maxPhoneFactor?: number;
  /** Phone je Buchstabe für den Fall, dass weder Selbst- noch Wörterbuch-Treffer noch Pause greift. Default 0.9. */
  fallbackPhoneRatio?: number;
  /** Mindestlänge des Kölner-Codes, der einen Eingriff auslösen darf. Default 4. */
  minCodeLength?: number;
}

/** Zerlegt den Text in Wörter (Reihenfolge erhalten), inkl. Bindestrich-Wörtern. */
function tokenizeWords(text: string): string[] {
  return (text || '').match(/[A-Za-zÄÖÜäöüß]+(?:-[A-Za-zÄÖÜäöüß]+)*/g) || [];
}

/**
 * Indizes `i`, nach denen eine Pause liegt (Zeitabstand zwischen Phone `i` und
 * `i+1` größer als die Schwelle). Leer, wenn frames fehlen oder keine Pausen.
 */
function pauseAfterSet(phones: string[], frames: number[], pauseMs: number): Set<number> {
  const out = new Set<number>();
  if (!frames || frames.length !== phones.length) return out;
  const threshold = pauseMs / 1000;
  for (let i = 0; i < phones.length - 1; i++) {
    if (frames[i + 1] - frames[i] > threshold) out.add(i);
  }
  return out;
}

interface Segment {
  /** Ende des Fensters (exklusiv). */
  end: number;
  /** Kölner-Code des Fensters. */
  code: string;
  /** true, wenn ein Wörterbuch-Code vor dem Selbsttreffer des Wortes traf. */
  decidedByDict: boolean;
}

/**
 * Bestimmt das Phone-Fenster `[p, end)` für ein geschriebenes Wort.
 *
 * - `selfEnd`: kürzestes Fenster, dessen Code exakt zum Wort passt (Akustik
 *   bestätigt das Wort).
 * - `dictEnd`: kürzestes Fenster, dessen Code einen Wörterbuch-Term trifft
 *   (Akustik spricht möglicherweise einen anderen, bekannten Begriff).
 * - `pauseEnd`: nächste Pause (frames) begrenzt das Fenster.
 *
 * Verbraucht wird das früheste dieser Enden; greift keines, wird proportional
 * zur Buchstabenzahl verbraucht (Fallback). Vokale am Wortende (die den Code
 * nicht verändern) werden vom nächsten Wort schadlos übernommen.
 */
function resolveSegment(
  word: string,
  phones: string[],
  p: number,
  kpIndex: Map<string, KpTerm[]>,
  minCodeLength: number,
  pauses: Set<number>,
  maxPhoneFactor: number,
  fallbackPhoneRatio: number,
): Segment {
  const cw = colognePhonetic(word);
  const letters = normalizeWord(word).length;
  const searchCap = Math.min(phones.length, p + Math.max(3, Math.ceil(letters * maxPhoneFactor)));
  const fallbackEnd = Math.min(phones.length, p + Math.max(1, Math.round(letters * fallbackPhoneRatio)));

  let selfEnd = Number.POSITIVE_INFINITY;
  let dictEnd = Number.POSITIVE_INFINITY;
  let pauseEnd = Number.POSITIVE_INFINITY;

  for (let q = p + 1; q <= searchCap; q++) {
    const code = cologneFromPhonemes(phones.slice(p, q));
    if (code) {
      if (selfEnd === Number.POSITIVE_INFINITY && code === cw) selfEnd = q;
      if (dictEnd === Number.POSITIVE_INFINITY && code.length >= minCodeLength && kpIndex.has(code)) {
        dictEnd = q;
      }
    }
    // Pause zwischen Phone q-1 und q: Fenster endet hier, nicht darüber hinaus.
    if (pauses.has(q - 1)) {
      pauseEnd = q;
      break;
    }
  }

  let end = Math.min(selfEnd, dictEnd, pauseEnd, fallbackEnd);
  if (!Number.isFinite(end)) end = p + 1; // Re-Sync: ein Phone weiterschieben

  const decidedByDict = dictEnd < selfEnd;
  const code = cologneFromPhonemes(phones.slice(p, end));
  return { end, code, decidedByDict };
}

/**
 * Richtet den Text Wort für Wort auf die Phone-Kette aus und liefert Eingriffe
 * für die Stellen, an denen die Akustik einen ANDEREN, verwechselbaren
 * Wörterbuch-Begriff ergibt als das geschriebene Wort.
 *
 * Reine Funktion – kein I/O. `mode === 'full'` ersetzt still, `detect` markiert.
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
  const gateConfidence = opts.gateConfidence ?? 0.75;
  const pauseMs = opts.pauseMs ?? 200;
  const maxPhoneFactor = opts.maxPhoneFactor ?? 2;
  const fallbackPhoneRatio = opts.fallbackPhoneRatio ?? 0.9;
  const minCodeLength = opts.minCodeLength ?? 4;

  const pauses = pauseAfterSet(phones, frames || [], pauseMs);
  const out: AudioPhoneticOperation[] = [];

  let p = 0;
  for (const word of words) {
    const normW = normalizeWord(word);
    if (!normW) continue;
    if (p >= phones.length) break;

    // Gate: nur Wörterbuch-Terme werden überhaupt inspiziert.
    const gate = opts.textIndex ? findPhoneticMatch(word, opts.textIndex) : null;
    const isDictWord = !!gate && gate.confidence >= gateConfidence;

    const segStart = p;
    const seg = resolveSegment(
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

    if (!isDictWord || !seg.decidedByDict) continue;

    // Welcher (andere) verwechselbare Wörterbuch-Term steckt in der Akustik?
    const candidates = seg.code ? (opts.kpIndex.get(seg.code) || []) : [];
    let best: KpTerm | null = null;
    for (const cand of candidates) {
      if (cand.code.length < minCodeLength) continue;
      const candNorm = normalizeWord(cand.term);
      if (candNorm === normW) continue; // Akustik bestätigt das Wort → alles gut
      if (!isConfusable(cand.term, word)) continue; // kein verwechselbarer Begriff
      if (!best || cand.term.length > best.term.length) best = cand;
    }
    if (!best) continue;

    out.push({
      originalText: word,
      suggestedText: best.term,
      action: mode === 'detect' ? 'mark' : 'replace',
      similarityWritten: 0,
      similarityCandidate: 0,
      margin: 0,
      atSeconds: frames && frames[segStart] !== undefined ? frames[segStart] : 0,
    });
  }

  return out;
}

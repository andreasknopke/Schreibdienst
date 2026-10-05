/**
 * Wortweise Prüfung des geschriebenen Textes gegen die akustische Phone-Kette.
 *
 * Zweistufig:
 *  1. GROBPRÜFUNG je Wort in einem Fenster um den aktuellen CURSOR: gibt es dort
 *     ein phonetisch ähnliches Fenster (Kölner-Code + Levenshtein)? Wenn ja → ok.
 *  2. Nur bei MISMATCH: im selben Cursor-Bereich einen Wörterbuch-Term suchen
 *     (NUR exakter Code-Treffer). Passt ein Term → ersetzen.
 *
 * Der Cursor wird NACH JEDEM Wort auf das Ende des gefundenen Fensters gesetzt.
 * Dadurch verankert jedes Wort das nächste und die Suche driftet nicht (die
 * frühere proportionale Region lief bei langen Sätzen weg).
 *
 * Das geschriebene Wort und der Wörterbuch-Term müssen sich NICHT ähneln – das
 * Sprachmodell kann ein ganz anderes Wort schreiben.
 */

import { colognePhonetic, levenshtein } from './phoneticMatch';
import { cologneFromPhonemes, type KpTerm } from './phonemeCologne';
import { normalizeWord, type AudioPhoneticOperation } from './audioPhoneticMatch';

export interface AlignTextToPhonesOptions {
  mode?: 'detect' | 'full';
  /** Kölner-Index der Wörterbuchterme (Akustik-Code → Term). */
  kpIndex: Map<string, KpTerm[]>;
  /** Pausen-Schwelle in ms (nur Diagnose). Default 200. */
  pauseMs?: number;
  /** Erwartete Phone je Buchstabe. Default 0.9. */
  fallbackPhoneRatio?: number;
  /** Max. Phone je Wort bei der Fenstersuche (× erwartete Phone). Default 1.8. */
  maxPhoneFactor?: number;
  /** Mindestlänge des Kölner-Codes eines Terms (Stufe 2). Default 4. */
  minCodeLength?: number;
  /** Ähnlichkeit, ab der ein Fenster das Wort bestätigt (Stufe 1). Default 0.6. */
  confirmThreshold?: number;
  /** Nur Wörter ab dieser Buchstabenlänge werden ersetzt. Default 5. */
  minLetters?: number;
  /** Optionaler Sammel-Array für Diagnosezeilen. */
  trace?: string[];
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

/** Indizes `i`, NACH denen eine Pause liegt (Diagnose). */
export function pauseAfterSet(phones: string[], frames: number[], pauseMs: number): Set<number> {
  const out = new Set<number>();
  if (!frames || frames.length !== phones.length) return out;
  const threshold = pauseMs / 1000;
  for (let i = 0; i < phones.length - 1; i++) {
    if (frames[i + 1] - frames[i] > threshold) out.add(i);
  }
  return out;
}

interface WindowMatch {
  at: number;
  end: number;
  code: string;
  sim: number;
}

interface WindowSet {
  /** bestes Fenster mit GLEICH LANGEM Code wie das Wort (für Bestätigung) */
  eq: WindowMatch | null;
  /** bestes Fenster beliebiger Länge (Fallback) */
  any: WindowMatch | null;
}

/**
 * Sucht das beste Phone-Fenster in `[rs, re)`. Getrennt nach gleicher
 * Code-Länge (`eq`) und beliebig (`any`) – nur `eq` darf bestätigen, sonst
 * „überkonsumiert" ein Wort (längeres Fenster hat zufällig höhere Ähnlichkeit).
 */
function bestWindow(cw: string, phones: string[], rs: number, re: number, minLen: number, maxLen: number): WindowSet {
  let eq: WindowMatch | null = null;
  let any: WindowMatch | null = null;
  for (let i = rs; i < re; i++) {
    const jMax = Math.min(re, i + maxLen);
    for (let j = i + minLen; j <= jMax; j++) {
      const code = cologneFromPhonemes(phones.slice(i, j));
      if (!code) continue;
      const sim = codeSimilarity(cw, code);
      if (!any || sim > any.sim) any = { at: i, end: j, code, sim };
      // Bestätigungs-Fenster: Code darf KÜRZER sein als das Wort (das Modell
      // verschluckt Phone), aber nicht länger (sonst überkonsumiert das Wort).
      if (code.length <= cw.length && code.length >= cw.length - 2 && (!eq || sim > eq.sim)) {
        eq = { at: i, end: j, code, sim };
      }
    }
  }
  return { eq, any };
}

/**
 * Stufe 2: exakter Wörterbuch-Code-Treffer im Cursor-Bereich, dessen Fenster der
 * erwarteten Wortmitte am nächsten liegt.
 */
function dictTermExact(
  normW: string,
  cw: string,
  phones: string[],
  rs: number,
  re: number,
  minLen: number,
  maxLen: number,
  expectedCenter: number,
  kpIndex: Map<string, KpTerm[]>,
  minCodeLength: number,
): KpTerm | null {
  const vowelStart = cw.startsWith('0');
  let best: KpTerm | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = rs; i < re; i++) {
    const jMax = Math.min(re, i + maxLen);
    for (let j = i + minLen; j <= jMax; j++) {
      const code = cologneFromPhonemes(phones.slice(i, j));
      if (code.length < minCodeLength) continue;
      if (code.startsWith('0') !== vowelStart) continue;
      const dist = Math.abs((i + j) / 2 - expectedCenter);
      if (dist >= bestDist) continue;
      const terms = kpIndex.get(code);
      if (!terms) continue;
      for (const t of terms) {
        if (normalizeWord(t.term) === normW) continue;
        const lenOk = Math.abs(t.letters - (j - i)) <= Math.max(4, t.letters * 0.8);
        if (!lenOk) continue;
        best = t;
        bestDist = dist;
        break;
      }
    }
  }
  return best;
}

/**
 * Wortweise Prüfung mit sequenziellem Cursor. Reine Funktion – kein I/O.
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
  const phoneRatio = opts.fallbackPhoneRatio ?? 0.9;
  const maxPhoneFactor = opts.maxPhoneFactor ?? 1.8;
  const minCodeLength = opts.minCodeLength ?? 4;
  const confirmThreshold = opts.confirmThreshold ?? 0.6;
  const minLetters = opts.minLetters ?? 5;

  const N = phones.length;
  const pauses = pauseAfterSet(phones, frames || [], pauseMs);
  console.log(
    `[Phone-Arbiter] Align: words=${words.length}, phones=${N}, frames=${frames ? frames.length : 0}, pausen=${pauses.size}`,
  );

  const out: AudioPhoneticOperation[] = [];
  const emitted = new Set<string>();
  let cursor = 0;

  for (let m = 0; m < words.length; m++) {
    const word = words[m];
    const normW = normalizeWord(word);
    const letters = normW.length || 1;
    const expPhones = Math.max(2, Math.round(letters * phoneRatio));
    const minLen = Math.max(2, Math.round(expPhones * 0.5));
    const maxLen = Math.max(3, Math.round(expPhones * maxPhoneFactor));
    const rs = Math.min(cursor, N - 1);
    const re = Math.min(N, cursor + Math.ceil(expPhones * 2) + 3);
    const center = (cursor + re) / 2;

    if (letters < minLetters) {
      // Kurzes Wort: nicht ersetzen, aber den Cursor fortschreiben.
      const { eq, any } = bestWindow(colognePhonetic(word), phones, rs, re, minLen, maxLen);
      const w = eq || any;
      cursor = w && w.sim >= 0.6 ? Math.max(cursor + 1, w.end) : Math.min(re, cursor + expPhones);
      continue;
    }

    const cW = colognePhonetic(word);
    const { eq, any } = bestWindow(cW, phones, rs, re, minLen, maxLen);
    // Bestätigung NUR mit GLEICH LANGEM Code (sonst überkonsumiert das Wort und
    // der Cursor driftet).
    const confirmed = !!eq && eq.sim >= confirmThreshold;
    const shown = eq || any;
    const sim = shown ? shown.sim : -1;
    const base = `${word}[${cursor}+${rs}:${re}] cw=${cW} best=${shown?.code ?? '-'}@${shown?.at ?? -1} sim=${sim.toFixed(2)}`;

    if (confirmed) {
      opts.trace?.push(`${base} OK`);
      cursor = Math.max(cursor + 1, eq!.end);
      continue;
    }

    // Mismatch → exakter Wörterbuch-Treffer im Cursor-Bereich.
    const best = dictTermExact(normW, cW, phones, rs, re, minLen, maxLen, center, opts.kpIndex, minCodeLength);
    if (best) {
      const key = `${normW}\u0000${normalizeWord(best.term)}`;
      if (!emitted.has(key)) {
        emitted.add(key);
        console.log(`[Phone-Arbiter]   → Korrektur "${word}" → "${best.term}"`);
        out.push({
          originalText: word,
          suggestedText: best.term,
          action: mode === 'detect' ? 'mark' : 'replace',
          similarityWritten: Math.max(0, sim),
          similarityCandidate: 1,
          margin: 1 - Math.max(0, sim),
          atSeconds: 0,
        });
      }
      opts.trace?.push(`${base} → ${best.term}`);
    } else {
      opts.trace?.push(`${base} mismatch`);
    }

    // Cursor fortschreiben (auch bei Mismatch, damit nichts driftet).
    cursor = Math.max(cursor + 1, Math.min(re, cursor + expPhones));
  }

  return out;
}

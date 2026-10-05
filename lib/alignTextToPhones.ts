/**
 * Zweistufige Prüfung des geschriebenen Textes gegen die akustische Phone-Kette.
 *
 *  1. GROBPRÜFUNG pro Wort (ab 5 Buchstaben): In der ungefähren Region des
 *     Phone-Strings (proportional zur Wortposition, mit Rand) wird gesucht, ob
 *     dort ein phonetisch ähnlicher Substring existiert (Kölner-Code +
 *     Levenshtein, gleich langer Code). Wenn ja → alles gut.
 *  2. Nur bei MISMATCH: in derselben Region nahe der erwarteten Wortposition
 *     einen Wörterbuch-Term suchen (Akustik-Code exakt oder 1-Edit). Passt ein
 *     Term, gewinnt die Akustik.
 *
 * Das geschriebene Wort und der Wörterbuch-Term müssen sich NICHT ähneln – das
 * Sprachmodell kann ein ganz anderes Wort schreiben („Gonalgie" → „Gonarthrose",
 * „insuffizient" → „ungenügend"). Verglichen wird stets das geschriebene Wort
 * gegen die AKUSTIK; nur der Akustik-Code wird im Wörterbuch gesucht.
 */

import { colognePhonetic, levenshtein } from './phoneticMatch';
import { cologneFromPhonemes, type KpTerm } from './phonemeCologne';
import { normalizeWord, type AudioPhoneticOperation } from './audioPhoneticMatch';

export interface AlignTextToPhonesOptions {
  mode?: 'detect' | 'full';
  /** Kölner-Index der Wörterbuchterme (Akustik-Code → Term). */
  kpIndex: Map<string, KpTerm[]>;
  /** Pausen-Schwelle in ms (nur noch für Diagnose). Default 200. */
  pauseMs?: number;
  /** Erwartete Phone je Buchstabe. Default 0.9. */
  fallbackPhoneRatio?: number;
  /** Max. Phone je Wort bei der Fenstersuche (× erwartete Phone). Default 2. */
  maxPhoneFactor?: number;
  /** Mindestlänge des Kölner-Codes eines Terms (Stufe 2). Default 4. */
  minCodeLength?: number;
  /** Ähnlichkeit, ab der ein Fenster in der Region das Wort bestätigt (Stufe 1). Default 0.6. */
  confirmThreshold?: number;
  /** Mindest-Ähnlichkeit Akustik-Code ↔ Wörterbuch-Code (Stufe 2). Default 0.75. */
  dictMatchThreshold?: number;
  /** Nur Wörter ab dieser Buchstabenlänge werden geprüft. Default 5. */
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

interface WordRegion {
  /** erwarteter Phone-Start (ohne Rand) */
  start: number;
  /** erwartetes Phone-Ende (ohne Rand) */
  end: number;
  /** erwartete Wortmitte (Phone-Index) */
  center: number;
  /** erwartete Phone-Anzahl */
  expPhones: number;
}

/**
 * Erwartete Phone-Region je Wort – proportional zur (kumulativen)
 * Buchstabenzahl auf die tatsächliche Phone-Anzahl skaliert.
 */
function computeRegions(words: string[], N: number): WordRegion[] {
  const exp = words.map((w) => Math.max(1, Math.round((normalizeWord(w).length || 1) * 0.9)));
  const total = exp.reduce((a, b) => a + b, 0) || 1;
  const out: WordRegion[] = [];
  let cum = 0;
  for (let i = 0; i < words.length; i++) {
    const startC = (cum / total) * N;
    cum += exp[i];
    const endC = (cum / total) * N;
    out.push({
      start: Math.max(0, Math.floor(startC)),
      end: Math.min(N, Math.ceil(endC)),
      center: (startC + endC) / 2,
      expPhones: exp[i],
    });
  }
  return out;
}

/** Rand, um den die Region beim Suchen erweitert wird. */
function regionExpand(region: WordRegion): number {
  return Math.max(3, Math.round(region.expPhones * 0.7));
}

/**
 * Stufe 1: Gibt es in der Region ein Fenster mit GLEICH LANGEM Code, das dem
 * Wort-Code ähnlich genug ist? Liefert die beste gefundene Ähnlichkeit.
 */
function regionConfirm(
  cw: string,
  phones: string[],
  region: WordRegion,
  maxPhoneFactor: number,
  threshold: number,
): { confirmed: boolean; bestSim: number; bestCode: string; bestAt: number } {
  if (!cw) return { confirmed: true, bestSim: 1, bestCode: '', bestAt: -1 };
  const expand = regionExpand(region);
  const rs = Math.max(0, region.start - expand);
  const re = Math.min(phones.length, region.end + expand);
  const maxLen = Math.max(3, Math.ceil(region.expPhones * maxPhoneFactor));

  let bestSim = -1;
  let bestCode = '';
  let bestAt = -1;
  for (let i = rs; i < re; i++) {
    const jMax = Math.min(re, i + maxLen);
    for (let j = i + 1; j <= jMax; j++) {
      const code = cologneFromPhonemes(phones.slice(i, j));
      if (!code) continue;
      const sim = codeSimilarity(cw, code);
      if (sim > bestSim) {
        bestSim = sim;
        bestCode = code;
        bestAt = i;
      }
    }
  }
  return { confirmed: bestSim >= threshold, bestSim, bestCode, bestAt };
}

/** Alle Kölner-Codes mit Levenshtein-Distanz 1. */
function codeVariations1Edit(code: string): string[] {
  if (code.length < 3) return [];
  const digits = '012345678';
  const set = new Set<string>();
  for (let i = 0; i < code.length; i++) {
    for (const d of digits) if (d !== code[i]) set.add(code.slice(0, i) + d + code.slice(i + 1));
  }
  for (let i = 0; i < code.length; i++) {
    const v = code.slice(0, i) + code.slice(i + 1);
    if (v.length >= 3) set.add(v);
  }
  for (let i = 0; i <= code.length; i++) {
    for (const d of digits) set.add(code.slice(0, i) + d + code.slice(i));
  }
  return [...set];
}

/** Bester Wörterbuch-Term zu einem Akustik-Code (exakt oder 1-Edit). */
function dictTermForCode(
  code: string,
  segLen: number,
  kpIndex: Map<string, KpTerm[]>,
  minCodeLength: number,
  normW: string,
  matchThreshold: number,
): KpTerm | null {
  if (!code) return null;
  let best: KpTerm | null = null;
  let bestScore = -1;

  const consider = (c: string) => {
    if (c.length < minCodeLength) return;
    const terms = kpIndex.get(c);
    if (!terms) return;
    const sim = codeSimilarity(code, c);
    if (sim < matchThreshold) return;
    for (const t of terms) {
      if (normalizeWord(t.term) === normW) continue; // identisch → nichts
      const lenOk = Math.abs(t.letters - segLen) <= Math.max(4, t.letters * 0.8);
      if (!lenOk) continue;
      if (sim > bestScore || (sim === bestScore && best && t.term.length > best.term.length)) {
        bestScore = sim;
        best = t;
      }
    }
  };

  consider(code);
  for (const v of codeVariations1Edit(code)) consider(v);
  return best;
}

/**
 * Stufe 2: In der Region einen Wörterbuch-Term suchen, dessen Phone-Fenster der
 * erwarteten Wortmitte am nächsten liegt (Fensterlänge plausibel zur Wortlänge).
 */
function dictTermInRegion(
  word: string,
  cw: string,
  region: WordRegion,
  phones: string[],
  kpIndex: Map<string, KpTerm[]>,
  minCodeLength: number,
  matchThreshold: number,
): KpTerm | null {
  const normW = normalizeWord(word);
  const expand = regionExpand(region);
  const rs = Math.max(0, region.start - expand);
  const re = Math.min(phones.length, region.end + expand);
  const lo = Math.max(2, Math.floor(region.expPhones * 0.6));
  const hi = Math.max(lo + 1, Math.ceil(region.expPhones * 1.4));
  const vowelStart = cw.startsWith('0');

  let best: KpTerm | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = rs; i < re; i++) {
    const jMax = Math.min(re, i + hi);
    for (let j = i + lo; j <= jMax; j++) {
      const code = cologneFromPhonemes(phones.slice(i, j));
      if (code.length < minCodeLength) continue;
      // Starttyp muss passen (kein führendes Fremd-ə vom Vorgängerwort).
      if (code.startsWith('0') !== vowelStart) continue;
      const dist = Math.abs((i + j) / 2 - region.center);
      if (dist >= bestDist) continue;
      const t = dictTermForCode(code, j - i, kpIndex, minCodeLength, normW, matchThreshold);
      if (t) {
        best = t;
        bestDist = dist;
      }
    }
  }
  return best;
}

/**
 * Zweistufige Prüfung. Reine Funktion – kein I/O.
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
  const minCodeLength = opts.minCodeLength ?? 4;
  const confirmThreshold = opts.confirmThreshold ?? 0.6;
  const dictMatchThreshold = opts.dictMatchThreshold ?? 0.75;
  const minLetters = opts.minLetters ?? 5;

  const N = phones.length;
  const pauses = pauseAfterSet(phones, frames || [], pauseMs);
  const regions = computeRegions(words, N);

  console.log(
    `[Phone-Arbiter] Align: words=${words.length}, phones=${N}, ` +
    `frames=${frames ? frames.length : 0}, pausen=${pauses.size}${pauses.size ? ` [${[...pauses].join(',')}]` : ''}`,
  );

  const out: AudioPhoneticOperation[] = [];
  const emitted = new Set<string>();

  for (let m = 0; m < words.length; m++) {
    const word = words[m];
    const normW = normalizeWord(word);
    const letters = normW.length;
    if (letters < minLetters) continue;

    const cW = colognePhonetic(word);
    const region = regions[m];
    const reg = `${region.start}-${region.end}(~${region.expPhones})`;

    // Stufe 1: grob bestätigen.
    const confirm = regionConfirm(cW, phones, region, maxPhoneFactor, confirmThreshold);
    const base = `${word}[${reg}] cw=${cW} best=${confirm.bestCode}@${confirm.bestAt} sim=${confirm.bestSim.toFixed(2)}`;
    if (confirm.confirmed) {
      opts.trace?.push(`${base} OK`);
      continue;
    }

    // Stufe 2: Mismatch → in der Region nach Wörterbuch-Term suchen.
    const best = dictTermInRegion(word, cW, region, phones, opts.kpIndex, minCodeLength, dictMatchThreshold);
    if (!best) {
      opts.trace?.push(`${base} mismatch`);
      continue;
    }

    const key = `${normW}\u0000${normalizeWord(best.term)}`;
    if (emitted.has(key)) continue;
    emitted.add(key);

    console.log(`[Phone-Arbiter]   → Korrektur "${word}" → "${best.term}"`);
    opts.trace?.push(`${base} → ${best.term}`);

    out.push({
      originalText: word,
      suggestedText: best.term,
      action: mode === 'detect' ? 'mark' : 'replace',
      similarityWritten: confirm.bestSim,
      similarityCandidate: 1,
      margin: 1 - confirm.bestSim,
      atSeconds: 0,
    });
  }

  return out;
}

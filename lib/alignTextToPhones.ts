/**
 * Wortweise Prüfung des geschriebenen Textes gegen die akustische Phone-Kette.
 *
 * Zweistufig (nach Nutzer-Vorgabe):
 *
 *  1. GROBPRÜFUNG pro Wort: In der UNGEFÄHREN Region des Phone-Strings
 *     (proportional zur Wortposition) wird gesucht, ob dort ein phonetisch
 *     ähnlicher Substring existiert (Kölner-Code + Levenshtein). Wenn ja, ist
 *     alles gut – egal ob die Wortgrenzen exakt stimmen.
 *  2. Nur bei MISSING (kein ähnlicher Substring in der Region) wird genau
 *     isoliert und der Akustik-Code im Wörterbuch nachgeschlagen. Passt ein
 *     Term, gewinnt die Akustik.
 *
 * Wichtig: Das geschriebene Wort und der Wörterbuch-Term müssen sich NICHT
 * ähneln – das Sprachmodell kann ein ganz anderes Wort schreiben („Gonalgie"
 * → „Gonarthrose", „insuffizient" → „ungenügend"). Verglichen wird das
 * geschriebene Wort gegen die AKUSTIK, und nur der AKUSTIK-Code wird im
 * Wörterbuch gesucht.
 *
 * Die genaue Isolation (Stufe 2) nutzt eine globale DP-Ausrichtung
 * (Kosten = Code-Ähnlichkeit gedeckelt + Längen-Plausibilität + Startvokal-Typ +
 * Pausen-Bonus/-Sprache aus `frames`).
 */

import { colognePhonetic, levenshtein } from './phoneticMatch';
import { cologneFromPhonemes, type KpTerm } from './phonemeCologne';
import { normalizeWord, type AudioPhoneticOperation } from './audioPhoneticMatch';

export interface AlignTextToPhonesOptions {
  mode?: 'detect' | 'full';
  /** Kölner-Index der Wörterbuchterme (Akustik-Code → Term). */
  kpIndex: Map<string, KpTerm[]>;
  /** Pausen-Schwelle in ms (Onset-Lücke = Wortgrenze). Default 200. */
  pauseMs?: number;
  /** Max. Phone je Wort bei der Ausrichtung (× Buchstaben). Default 2. */
  maxPhoneFactor?: number;
  /** Erwartete Phone je Buchstabe (Längen-Plausibilisierung). Default 0.9. */
  fallbackPhoneRatio?: number;
  /** Mindestlänge des Kölner-Codes eines Terms, der eine Ersetzung auslösen darf. Default 4. */
  minCodeLength?: number;
  /**
   * Ähnlichkeit, ab der ein Phone-Fenster in der Wort-Region als „Bestätigung"
   * des geschriebenen Wortes gilt (Stufe 1). Default 0.6.
   */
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

/**
 * Indizes `i`, NACH denen eine Pause liegt (Zeitabstand zwischen Phone `i` und
 * `i+1` > Schwelle).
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

// ── Stufe 2: genaue Isolation per DP ─────────────────────────────────────

/** Kosten dafür, dem Wort `cw` die Phone `[i, j)` zuzuweisen. */
function segmentCost(
  cw: string,
  letters: number,
  phones: string[],
  i: number,
  j: number,
  pauses: Set<number>,
  fallbackPhoneRatio: number,
): number {
  // Harte Pausengrenze: ein Segment darf keine Onset-Lücke überschreiten.
  for (let k = i; k < j - 1; k++) {
    if (pauses.has(k)) return 5;
  }

  const code = cologneFromPhonemes(phones.slice(i, j));
  const match = codeSimilarity(cw, code);
  // Deckel: ein schlecht passendes Wort wird durch Verlängern nicht belohnt.
  const mismatch = Math.min(1 - match, 0.45);

  const len = j - i;
  const expected = Math.max(1, letters * fallbackPhoneRatio);
  const lenPenalty = len > expected ? Math.min(0.6, (len - expected) / expected) * 0.5 : 0;

  const startPenalty = cw.startsWith('0') !== code.startsWith('0') ? 0.3 : 0;
  const boundaryBonus = (pauses.has(j - 1) ? -0.1 : 0) + (i > 0 && pauses.has(i - 1) ? -0.1 : 0);

  return mismatch + lenPenalty + startPenalty + boundaryBonus;
}

/** Globale DP-Ausrichtung Wort↔Phone; liefert `M+1` Grenzen. */
function alignWordsToPhones(
  words: string[],
  phones: string[],
  pauses: Set<number>,
  maxPhoneFactor: number,
  fallbackPhoneRatio: number,
): number[] {
  const M = words.length;
  const N = phones.length;
  if (M === 0) return [0];
  if (N < M) {
    const cuts: number[] = [0];
    for (let m = 1; m < M; m++) cuts.push(Math.round((m * N) / M));
    cuts.push(N);
    return cuts;
  }

  const cws = words.map((w) => colognePhonetic(w));
  const letters = words.map((w) => normalizeWord(w).length || 1);
  const INF = Number.POSITIVE_INFINITY;

  const dp: number[][] = Array.from({ length: M + 1 }, () => new Array<number>(N + 1).fill(INF));
  const back: number[][] = Array.from({ length: M + 1 }, () => new Array<number>(N + 1).fill(-1));
  dp[0][0] = 0;

  for (let m = 1; m <= M; m++) {
    const cw = cws[m - 1];
    const maxLen = Math.max(3, Math.ceil(letters[m - 1] * maxPhoneFactor));
    for (let j = m; j <= N; j++) {
      const iMin = Math.max(m - 1, j - maxLen);
      const iMax = j - 1;
      let best = INF;
      let bi = -1;
      for (let i = iMin; i <= iMax; i++) {
        const base = dp[m - 1][i];
        if (base === INF) continue;
        const total = base + segmentCost(cw, letters[m - 1], phones, i, j, pauses, fallbackPhoneRatio);
        if (total < best) {
          best = total;
          bi = i;
        }
      }
      dp[m][j] = best;
      back[m][j] = bi;
    }
  }

  const bounds = new Array<number>(M + 1).fill(0);
  bounds[M] = N;
  let j = N;
  for (let m = M; m >= 1; m--) {
    let i = back[m][j];
    if (i < 0) i = Math.max(0, j - 1);
    bounds[m - 1] = i;
    j = i;
  }
  bounds[0] = 0;
  return bounds;
}

// ── Stufe 1: Grobprüfung in der ungefähren Region ────────────────────────

/** Erwartete Phone-Spanne je Wort (proportional zur Buchstabenzahl). */
function computeRegions(words: string[], N: number, marginRatio = 0.7): Array<[number, number]> {
  const exp = words.map((w) => Math.max(1, Math.round((normalizeWord(w).length || 1) * 0.9)));
  const total = exp.reduce((a, b) => a + b, 0) || 1;
  const regions: Array<[number, number]> = [];
  let cum = 0;
  for (let i = 0; i < words.length; i++) {
    const start = Math.round((cum / total) * N);
    cum += exp[i];
    const end = Math.round((cum / total) * N);
    const margin = Math.max(3, Math.round(exp[i] * marginRatio));
    regions.push([Math.max(0, start - margin), Math.min(N, end + margin)]);
  }
  return regions;
}

/**
 * Gibt es in `[rs, re)` ein Phone-Fenster, dessen Kölner-Code dem Wort-Code
 * ähnlich genug ist? Es zählen nur Fenster mit GLEICH LANGEM Code – sonst
 * erzeugt ein zu kurzes Fenster („p a ts j a n") einen kürzeren Code, der
 * zufällig ähnlich wirkt.
 */
function regionConfirms(
  cw: string,
  phones: string[],
  rs: number,
  re: number,
  letters: number,
  maxPhoneFactor: number,
  threshold: number,
): boolean {
  if (!cw) return true; // kein Code → nichts zu prüfen
  const maxLen = Math.max(3, Math.ceil(letters * maxPhoneFactor));
  for (let i = rs; i < re; i++) {
    const jMax = Math.min(re, i + maxLen);
    for (let j = i + 1; j <= jMax; j++) {
      const code = cologneFromPhonemes(phones.slice(i, j));
      if (code.length === cw.length && codeSimilarity(cw, code) >= threshold) return true;
    }
  }
  return false;
}

// ── Stufe 2: Wörterbuch-Lookup (auch mit 1-Edit-Abweichung) ──────────────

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

/**
 * Sucht den besten Wörterbuch-Term zum Akustik-Code – exakt ODER 1-Edit
 * (fängt weggefallene Phone: „Gonalgie" `4654` vs. akustisch `464`).
 * KEINE Wort-Ähnlichkeit nötig (der LLM darf ein ganz anderes Wort schreiben).
 */
function bestDictTerm(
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

// ── Hauptfunktion ────────────────────────────────────────────────────────

/**
 * Zweistufige Prüfung: Grob-Region (bestätigt oder nicht) → nur bei Mismatch
 * genaue Isolation + Wörterbuch-Lookup. Reine Funktion – kein I/O.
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
  const confirmThreshold = opts.confirmThreshold ?? 0.6;
  const dictMatchThreshold = opts.dictMatchThreshold ?? 0.75;
  const minLetters = opts.minLetters ?? 5;

  const pauses = pauseAfterSet(phones, frames || [], pauseMs);
  const N = phones.length;
  const bounds = alignWordsToPhones(words, phones, pauses, maxPhoneFactor, fallbackPhoneRatio);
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
    const [rs, re] = regions[m];

    // Stufe 1: grob prüfen, ob die Akustik in der Region zum Wort passt.
    if (regionConfirms(cW, phones, rs, re, letters, maxPhoneFactor, confirmThreshold)) {
      opts.trace?.push(`${word}=ok`);
      continue;
    }

    // Stufe 2: Mismatch → genau isolieren und im Wörterbuch nachschlagen.
    const start = bounds[m];
    const end = bounds[m + 1];
    if (end <= start) {
      opts.trace?.push(`${word}=?`);
      continue;
    }

    const cS = cologneFromPhonemes(phones.slice(start, end));
    const similarity = codeSimilarity(cW, cS);
    const best = bestDictTerm(cS, end - start, opts.kpIndex, minCodeLength, normW, dictMatchThreshold);

    if (!best) {
      opts.trace?.push(`${word}[${start},${end})=${cS} mismatch`);
      continue;
    }

    const key = `${normW}\u0000${normalizeWord(best.term)}`;
    if (emitted.has(key)) continue;
    emitted.add(key);

    console.log(`[Phone-Arbiter]   → Korrektur "${word}" → "${best.term}" (cS=${cS})`);
    opts.trace?.push(`${word}[${start},${end})=${cS} → ${best.term}`);

    out.push({
      originalText: word,
      suggestedText: best.term,
      action: mode === 'detect' ? 'mark' : 'replace',
      similarityWritten: similarity,
      similarityCandidate: 1,
      margin: 1 - similarity,
      atSeconds: frames && Number.isFinite(frames[end - 1]) ? frames[end - 1] : 0,
    });
  }

  return out;
}

/**
 * Wortweise Ausrichtung des geschriebenen Textes auf die akustische Phone-Kette.
 *
 * Ersetzt das frühere blinde gleitende Fenster-Scannen (`scanPhonemesForTerms`):
 * der Text wird global auf die Phone-Kette ausgerichtet (dynamische
 * Programmierung), danach wird pro Wort der Akustik-Code mit dem geschriebenen
 * Code verglichen.
 *
 * Kernidee: Voxtral & Co. „interpretieren" seltene Fachwörter um (gesprochen
 * „Gonalgie" → geschrieben „Gonarthrose", gesprochen „insuffizient" → geschrieben
 * „ungenügend"). Das geschriebene Wort passt dann phonetisch NICHT zu den
 * tatsächlichen Phones. Genau diese Stellen („Problemkinder") werden gesucht und
 * im Wörterbuch nachgeschlagen: passt der AUSSCHNITT zu einem Wörterbuchterm
 * (auch mit kleiner Code-Abweichung, z. B. weggefallenes „l"), gewinnt die Akustik.
 *
 * Wichtig: Verglichen wird Voxtrals Wort gegen den AKUSTIK-Ausschnitt, nicht
 * Wort gegen Wort. Deshalb funktioniert es auch bei semantischen Ersetzungen
 * ohne Lautähnlichkeit („insuffizient"/„ungenügend").
 *
 * Die Wortgrenzen kommen aus der globalen DP-Ausrichtung (Kosten = Code-
 * Ähnlichkeit + Längen-Plausibilität + Startvokal-Typ + Pausen-Bonus aus
 * `frames`). Das ist robuster als gieriges Verzehren, weil es das gesamte
 * Äußerungs-Alignment gleichzeitig optimiert.
 */

import { colognePhonetic, levenshtein } from './phoneticMatch';
import { cologneFromPhonemes, isConfusable, type KpTerm } from './phonemeCologne';
import { normalizeWord, type AudioPhoneticOperation } from './audioPhoneticMatch';

export interface AlignTextToPhonesOptions {
  mode?: 'detect' | 'full';
  /** Kölner-Index der Wörterbuchterme (Akustik-Code → Term). */
  kpIndex: Map<string, KpTerm[]>;
  /**
   * Pausen-Schwelle in ms: ein größerer Zeitabstand zwischen zwei Phone-Onsets
   * gilt als Wortgrenze (Bonus bei der Ausrichtung). Default 200.
   */
  pauseMs?: number;
  /** Max. Phone je Wort bei der Ausrichtung (× Buchstaben). Default 2. */
  maxPhoneFactor?: number;
  /** Erwartete Phone je Buchstabe (Längen-Plausibilisierung). Default 0.9. */
  fallbackPhoneRatio?: number;
  /** Mindestlänge des Kölner-Codes eines Terms, der eine Ersetzung auslösen darf. Default 4. */
  minCodeLength?: number;
  /**
   * Ab welcher Code-Unähnlichkeit geschriebenes Wort und Akustik-Ausschnitt als
   * „Problemkind" gelten. `similarity < divergenceThreshold` → untersuchen.
   * Default 0.6.
   */
  divergenceThreshold?: number;
  /**
   * Mindest-Ähnlichkeit zwischen Akustik-Code und Wörterbuch-Code, damit ein
   * Term als Treffer zählt (erlaubt kleinere Aussprache-/Erkennungsfehler).
   * Default 0.75.
   */
  dictMatchThreshold?: number;
  /** Optionaler Sammel-Array für Diagnosezeilen (Wortgrenzen/Codes). */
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
  // Harte Wortgrenze: ein Segment darf keine Pause (frames-Onset-Lücke) im
  // Inneren überschreiten. Stark bestraft statt verboten, damit die DP auch bei
  // abweichender Pausen-/Wortanzahl noch lösbar bleibt.
  for (let k = i; k < j - 1; k++) {
    if (pauses.has(k)) return 5;
  }

  const code = cologneFromPhonemes(phones.slice(i, j));
  const match = codeSimilarity(cw, code);
  // Deckel: ein schlecht passendes Wort wird durch bloßes Verlängern nicht
  // belohnt (sonst frisst ein divergentes Wort das Nachbarwort, weil dessen
  // Phones den Code zufällig näher an den geschriebenen Code bringen).
  const mismatch = Math.min(1 - match, 0.45);

  const len = j - i;
  const expected = Math.max(1, letters * fallbackPhoneRatio);
  const lenPenalty = len > expected ? Math.min(0.6, (len - expected) / expected) * 0.5 : 0;

  // Startvokal-Typ muss passen (verhindert, dass ein übrig gebliebener Vokal des
  // Vorgängerworts als Wortanfang zählt – und umgekehrt).
  const startPenalty = cw.startsWith('0') !== code.startsWith('0') ? 0.3 : 0;

  // Wortgrenzen sollen auf Pausen liegen.
  const boundaryBonus =
    (pauses.has(j - 1) ? -0.1 : 0) + (i > 0 && pauses.has(i - 1) ? -0.1 : 0);

  return mismatch + lenPenalty + startPenalty + boundaryBonus;
}

/**
 * Globale Ausrichtung Wort↔Phone per DP. Liefert `M+1` Grenzen; Wort `m` hat die
 * Phone `[bounds[m], bounds[m+1])`.
 */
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

  // Notfall: weniger Phones als Wörter → proportional aufteilen.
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

/** Alle Kölner-Codes mit Levenshtein-Distanz 1 (Ersetzen/Löschen/Einfügen). */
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
 * Sucht den besten Wörterbuch-Term zum Akustik-Code – exakt ODER mit einer
 * 1-Edit-Abweichung (fängt z. B. weggefallene Phone: „Gonalgie" `4654` vs.
 * akustisch `464`). Berücksichtigt auch die Längen-Plausibilität des Terms.
 */
function bestDictTerm(
  code: string,
  segLen: number,
  kpIndex: Map<string, KpTerm[]>,
  minCodeLength: number,
  writtenWord: string,
  matchThreshold: number,
): KpTerm | null {
  if (!code) return null;
  const normW = normalizeWord(writtenWord);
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
      // Schutz gegen Kollisionen („Patient" → „Besonde"): nur Wörter derselben
      // Wortfamilie (gemeinsamer Wortanfang) dürfen ersetzen.
      if (!isConfusable(t.term, writtenWord)) continue;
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
 * Richtet den Text global auf die Phone-Kette aus und liefert die Phonem-
 * Korrekturen („Problemkinder").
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
  const dictMatchThreshold = opts.dictMatchThreshold ?? 0.75;

  const pauses = pauseAfterSet(phones, frames || [], pauseMs);
  console.log(
    `[Phone-Arbiter] Align: words=${words.length}, phones=${phones.length}, ` +
    `frames=${frames ? frames.length : 0}, pausen=${pauses.size}${pauses.size ? ` [${[...pauses].join(',')}]` : ''}`,
  );
  const bounds = alignWordsToPhones(words, phones, pauses, maxPhoneFactor, fallbackPhoneRatio);

  const out: AudioPhoneticOperation[] = [];
  const emitted = new Set<string>();

  for (let m = 0; m < words.length; m++) {
    const word = words[m];
    const normW = normalizeWord(word);
    if (!normW) continue;

    const start = bounds[m];
    const end = bounds[m + 1];
    if (end <= start) continue;

    const cS = cologneFromPhonemes(phones.slice(start, end));
    const cW = colognePhonetic(word);
    const similarity = codeSimilarity(cW, cS);

    console.log(
      `[Phone-Arbiter] Wort "${word}" [${start},${end}) cW=${cW} cS=${cS} sim=${similarity.toFixed(2)}`,
    );

    // Nur „Problemkinder": das geschriebene Wort erklärt die Akustik nicht.
    if (similarity >= divergenceThreshold) {
      opts.trace?.push(`${word}[${start},${end})=${cS}~${similarity.toFixed(2)} ok`);
      continue;
    }

    const best = bestDictTerm(cS, end - start, opts.kpIndex, minCodeLength, word, dictMatchThreshold);
    if (!best) {
      opts.trace?.push(`${word}[${start},${end})=${cS}~${similarity.toFixed(2)} nichts`);
      continue;
    }

    const key = `${normW}\u0000${normalizeWord(best.term)}`;
    if (emitted.has(key)) continue;
    emitted.add(key);

    console.log(`[Phone-Arbiter]   → Korrektur "${word}" → "${best.term}" (cS=${cS})`);
    opts.trace?.push(`${word}[${start},${end})=${cS}~${similarity.toFixed(2)} → ${best.term}`);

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

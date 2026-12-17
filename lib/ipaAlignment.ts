/**
 * Artikulatorische IPA-Distanz und Alignment.
 *
 * Warum nicht Kölner Phonetik?
 * Die Projektion IPA → Kölner Ziffern ist verlustreich: vokalisiertes /r/
 * ([ɐ]) wird als Vokal (0) gemappt, und alle nicht-initialen Vokale werden
 * gestrichen. Dadurch kollabieren minimal verschiedene Wörter auf denselben Code
 * (Realfall: „Arteria" [a ɐ t eː ʁ i a] und „Atria" [a t ʁ i a] → beide „027").
 *
 * Dieses Modul arbeitet stattdessen direkt auf den Phone:
 *
 *  1. Jedes Phone wird auf artikulatorische Merkmale abgebildet (Vokalhöhe,
 *     Artikulationsort, Artikulationsart, Stimmhaftigkeit, Länge, r-Färbung).
 *  2. Substitutions-/Indel-Kosten sind fein abgestuft, damit typische
 *     Aussprache- und CTC-Artefakte billig bleiben, echte Wortunterschiede
 *     (fehlender Vokal, fehlendes /r/, anderer Konsonant) aber teuer.
 *  3. `alignTranscriptToPhones()` richtet den GANZEN Satz gegen die Phone-Kette
 *     des Sidecars aus. Die korrekten Nachbarwörter wirken als Anker und
 *     liefern für jedes Wort ein präzises lokales Phone-Fenster – auch dann,
 *     wenn das Zielwort selbst falsch transkribiert wurde.
 *  4. `scoreCandidatesInRegion()` bewertet Kandidaten (geschriebenes Wort und
 *     Alternativen) auf demselben Fenster. Der Kostenunterschied ist der
 *     Margin, auf dem die Entscheidung beruht.
 */

import type { TranscriptWordToken } from './germanG2p';

// ── Merkmale ─────────────────────────────────────────────────────────────

export type PhoneCategory =
  | 'vowel'
  | 'plosive'
  | 'fricative'
  | 'nasal'
  | 'lateral'
  | 'rhotic'
  | 'glide'
  | 'other';

const PLACE_INDEX: Record<string, number> = {
  bilabial: 0,
  labiodental: 1,
  dental: 2,
  alveolar: 3,
  postalveolar: 4,
  palatal: 5,
  velar: 6,
  uvular: 7,
  glottal: 8,
};

const MANNER_INDEX: Record<string, number> = {
  plosive: 0,
  fricative: 1,
  nasal: 2,
  lateral: 3,
  rhotic: 4,
  glide: 5,
};

export interface PhoneFeatures {
  symbol: string;
  category: PhoneCategory;
  /** Nur Konsonanten. */
  place?: keyof typeof PLACE_INDEX;
  voiced?: boolean;
  /** Nur Vokale: 0 = offen/tief … 3 = geschlossen/hoch. */
  height?: number;
  /** Nur Vokale: 0 = vorn, 1 = zentral, 2 = hinten. */
  backness?: number;
  rounded?: boolean;
  long?: boolean;
  /** r-gefärbte Vokale (ɐ, ɜ, aːɐ). */
  rColored?: boolean;
  diphthong?: boolean;
}

interface ConsonantDef {
  category: Exclude<PhoneCategory, 'vowel'>;
  place?: keyof typeof PLACE_INDEX;
  voiced: boolean;
}

const CONSONANTS: Record<string, ConsonantDef> = {
  p: { category: 'plosive', place: 'bilabial', voiced: false },
  b: { category: 'plosive', place: 'bilabial', voiced: true },
  ɓ: { category: 'plosive', place: 'bilabial', voiced: true },
  t: { category: 'plosive', place: 'alveolar', voiced: false },
  d: { category: 'plosive', place: 'alveolar', voiced: true },
  ɗ: { category: 'plosive', place: 'alveolar', voiced: true },
  ʈ: { category: 'plosive', place: 'postalveolar', voiced: false },
  ɖ: { category: 'plosive', place: 'postalveolar', voiced: true },
  c: { category: 'plosive', place: 'palatal', voiced: false },
  ɟ: { category: 'plosive', place: 'palatal', voiced: true },
  k: { category: 'plosive', place: 'velar', voiced: false },
  ɡ: { category: 'plosive', place: 'velar', voiced: true },
  g: { category: 'plosive', place: 'velar', voiced: true },
  q: { category: 'plosive', place: 'uvular', voiced: false },
  ʔ: { category: 'plosive', place: 'glottal', voiced: false },

  f: { category: 'fricative', place: 'labiodental', voiced: false },
  v: { category: 'fricative', place: 'labiodental', voiced: true },
  ʋ: { category: 'fricative', place: 'labiodental', voiced: true },
  ɸ: { category: 'fricative', place: 'bilabial', voiced: false },
  β: { category: 'fricative', place: 'bilabial', voiced: true },
  θ: { category: 'fricative', place: 'dental', voiced: false },
  ð: { category: 'fricative', place: 'dental', voiced: true },
  s: { category: 'fricative', place: 'alveolar', voiced: false },
  z: { category: 'fricative', place: 'alveolar', voiced: true },
  ʃ: { category: 'fricative', place: 'postalveolar', voiced: false },
  ʒ: { category: 'fricative', place: 'postalveolar', voiced: true },
  ç: { category: 'fricative', place: 'palatal', voiced: false },
  ʝ: { category: 'fricative', place: 'palatal', voiced: true },
  x: { category: 'fricative', place: 'velar', voiced: false },
  ɣ: { category: 'fricative', place: 'velar', voiced: true },
  χ: { category: 'fricative', place: 'uvular', voiced: false },
  ʁ: { category: 'fricative', place: 'uvular', voiced: true },
  h: { category: 'fricative', place: 'glottal', voiced: false },
  ɦ: { category: 'fricative', place: 'glottal', voiced: true },

  m: { category: 'nasal', place: 'bilabial', voiced: true },
  ɱ: { category: 'nasal', place: 'labiodental', voiced: true },
  n: { category: 'nasal', place: 'alveolar', voiced: true },
  ɲ: { category: 'nasal', place: 'palatal', voiced: true },
  ŋ: { category: 'nasal', place: 'velar', voiced: true },

  l: { category: 'lateral', place: 'alveolar', voiced: true },
  ɫ: { category: 'lateral', place: 'alveolar', voiced: true },
  ʎ: { category: 'lateral', place: 'palatal', voiced: true },

  r: { category: 'rhotic', place: 'alveolar', voiced: true },
  ɾ: { category: 'rhotic', place: 'alveolar', voiced: true },
  ʀ: { category: 'rhotic', place: 'uvular', voiced: true },
  ɹ: { category: 'rhotic', place: 'alveolar', voiced: true },

  j: { category: 'glide', place: 'palatal', voiced: true },
  w: { category: 'glide', place: 'bilabial', voiced: true },
};

/** Vokal-Merkmale: [height, backness, rounded, long, rColored?] */
const VOWELS: Record<string, Omit<PhoneFeatures, 'symbol' | 'category'>> = {
  a: { height: 0, backness: 1, rounded: false },
  'aː': { height: 0, backness: 1, rounded: false, long: true },
  ɐ: { height: 1, backness: 1, rounded: false, rColored: true },
  ɑ: { height: 0, backness: 2, rounded: false },
  'ɑː': { height: 0, backness: 2, rounded: false, long: true },
  ɜ: { height: 1, backness: 1, rounded: false, rColored: true },
  ə: { height: 1, backness: 1, rounded: false },
  ɛ: { height: 1, backness: 0, rounded: false },
  'ɛː': { height: 1, backness: 0, rounded: false, long: true },
  e: { height: 2, backness: 0, rounded: false },
  'eː': { height: 2, backness: 0, rounded: false, long: true },
  ɪ: { height: 2, backness: 0, rounded: false },
  i: { height: 3, backness: 0, rounded: false },
  'iː': { height: 3, backness: 0, rounded: false, long: true },
  ɔ: { height: 1, backness: 2, rounded: true },
  o: { height: 1, backness: 2, rounded: true },
  'oː': { height: 1, backness: 2, rounded: true, long: true },
  ʊ: { height: 2, backness: 2, rounded: true },
  u: { height: 3, backness: 2, rounded: true },
  'uː': { height: 3, backness: 2, rounded: true, long: true },
  œ: { height: 1, backness: 0, rounded: true },
  ø: { height: 1, backness: 0, rounded: true },
  'øː': { height: 1, backness: 0, rounded: true, long: true },
  ʏ: { height: 2, backness: 0, rounded: true },
  y: { height: 3, backness: 0, rounded: true },
  'yː': { height: 3, backness: 0, rounded: true, long: true },
  aɪ: { height: 0, backness: 1, rounded: false, diphthong: true },
  aʊ: { height: 0, backness: 2, rounded: true, diphthong: true },
  ɔʏ: { height: 1, backness: 2, rounded: true, diphthong: true },
  ai: { height: 0, backness: 1, rounded: false, diphthong: true },
  au: { height: 0, backness: 2, rounded: true, diphthong: true },
  ei: { height: 0, backness: 1, rounded: false, diphthong: true },
  eu: { height: 1, backness: 2, rounded: true, diphthong: true },
};

const STRIP_MARKS = /[͜͡​‌‍̯̥̪̺̻ʰʲˠˤˀᵻ̩̃̈̄́̀]/g;

/** Normalisiert ein Phone-Token (Tie-Bars, Diakritika, ASCII-Varianten). */
export function normalizeIpaPhone(phone: string): string {
  let p = (phone || '').trim();
  if (!p) return '';
  // Doppelpunkt als Längenzeichen vereinheitlichen (bleibt erhalten).
  p = p.replace(/:/g, 'ː');
  // Übrige Diakritika entfernen, Längenzeichen (ː) behalten.
  p = p.replace(STRIP_MARKS, '');
  p = p.replace(/g/g, 'ɡ');
  return p;
}

const AFFRICATES: Record<string, string[]> = {
  ts: ['t', 's'],
  t͡s: ['t', 's'],
  dz: ['d', 'z'],
  pf: ['p', 'f'],
  tʃ: ['t', 'ʃ'],
  dʒ: ['d', 'ʒ'],
  ks: ['k', 's'],
  kv: ['k', 'v'],
};

/**
 * Bereitet eine Phone-Kette für das Alignment vor: normalisieren, Affrikaten
 * in Einzellaute auflösen (damit CTC-Splits symmetrisch sind).
 * Idempotent – bereits aufbereitete Ketten dürfen erneut übergeben werden.
 */
export function preparePhones(phones: string[]): string[] {
  const out: string[] = [];
  for (const raw of phones) {
    const p = normalizeIpaPhone(raw);
    if (!p) continue;
    if (p === 'aːɐ') {
      out.push('aː', 'ɐ');
      continue;
    }
    const split = AFFRICATES[p];
    if (split) {
      out.push(...split);
    } else {
      out.push(p);
    }
  }
  return out;
}

/** Artikulatorische Merkmale eines Phones. */
export function getPhoneFeatures(rawPhone: string): PhoneFeatures {
  const symbol = normalizeIpaPhone(rawPhone);
  if (!symbol) return { symbol: '', category: 'other' };
  const vowel = VOWELS[symbol];
  if (vowel) return { symbol, category: 'vowel', ...vowel };
  const cons = CONSONANTS[symbol];
  if (cons) {
    return {
      symbol,
      category: cons.category,
      place: cons.place,
      voiced: cons.voiced,
    };
  }
  return { symbol, category: 'other' };
}

function isRhoticSymbol(s: string): boolean {
  return s === 'r' || s === 'ɾ' || s === 'ʁ' || s === 'ʀ' || s === 'ɹ';
}

function vowelDistance(a: PhoneFeatures, b: PhoneFeatures): number {
  const heightDiff = Math.abs((a.height ?? 1) - (b.height ?? 1)) / 3;
  const backDiff = Math.abs((a.backness ?? 1) - (b.backness ?? 1)) / 2;
  const roundedDiff = (a.rounded ?? false) === (b.rounded ?? false) ? 0 : 1;
  const longDiff = (a.long ?? false) === (b.long ?? false) ? 0 : 1;
  const diphDiff = (a.diphthong ?? false) === (b.diphthong ?? false) ? 0 : 1;
  const rDiff = (a.rColored ?? false) === (b.rColored ?? false) ? 0 : 1;
  return (
    0.45 * heightDiff +
    0.3 * backDiff +
    0.15 * roundedDiff +
    0.08 * longDiff +
    0.25 * diphDiff +
    0.12 * rDiff
  );
}

function consonantDistance(a: PhoneFeatures, b: PhoneFeatures): number {
  const placeA = a.place ? PLACE_INDEX[a.place] : 3;
  const placeB = b.place ? PLACE_INDEX[b.place] : 3;
  const placeDiff = Math.abs(placeA - placeB);
  const mannerA = MANNER_INDEX[a.category] ?? 2;
  const mannerB = MANNER_INDEX[b.category] ?? 2;
  const mannerDiff = Math.abs(mannerA - mannerB);
  const voiceDiff = (a.voiced ?? true) === (b.voiced ?? true) ? 0 : 1;

  if (placeDiff === 0 && mannerDiff === 0) return 0.25 * voiceDiff;

  let cost = 0.32 * Math.min(mannerDiff, 2) + 0.14 * Math.min(placeDiff, 3) + 0.12 * voiceDiff;
  // Nasale sind untereinander sehr ähnlich (m/n/ŋ), Laterale/Alveolare ebenso.
  if (a.category === 'nasal' && b.category === 'nasal') cost = Math.min(cost, 0.22 + 0.1 * Math.min(placeDiff, 3));
  return Math.min(1, cost + 0.2);
}

/**
 * Substitutionskosten zweier Phone (0 = identisch, 1 = völlig verschieden).
 */
export function phoneSubstitutionCost(rawA: string, rawB: string): number {
  const a = getPhoneFeatures(rawA);
  const b = getPhoneFeatures(rawB);
  if (!a.symbol || !b.symbol) return 0.6;
  if (a.symbol === b.symbol) return 0;

  // /r/-Familie: r, ɾ, ʁ, ʀ sind Allophone.
  if (isRhoticSymbol(a.symbol) && isRhoticSymbol(b.symbol)) return 0.06;

  // Vokalisiertes /r/ (ɐ) gegen konsonantisches r.
  if (a.symbol === 'ɐ' && isRhoticSymbol(b.symbol)) return 0.2;
  if (b.symbol === 'ɐ' && isRhoticSymbol(a.symbol)) return 0.2;

  if (a.category === 'vowel' && b.category === 'vowel') {
    return Math.min(1, vowelDistance(a, b));
  }

  // Gleitlaute nahe an ihren Vokalen (j↔i, w↔u).
  if (a.category === 'glide' && b.category === 'vowel') {
    if (a.symbol === 'j' && b.symbol.startsWith('i')) return 0.25;
    if (a.symbol === 'w' && b.symbol.startsWith('u')) return 0.25;
    return 0.7;
  }
  if (b.category === 'glide' && a.category === 'vowel') {
    if (b.symbol === 'j' && a.symbol.startsWith('i')) return 0.25;
    if (b.symbol === 'w' && a.symbol.startsWith('u')) return 0.25;
    return 0.7;
  }

  const aCons = a.category !== 'vowel';
  const bCons = b.category !== 'vowel';
  if (aCons && bCons) return consonantDistance(a, b);

  // Konsonant gegen Vokal: nur über ɐ/j/w sinnvoll, sonst praktisch nie.
  return 1;
}

/**
 * Kosten für ein nicht zugeordnetes Phone.
 *
 * Wichtig für „Arteria" vs. „Atria": ein fehlender Vokal (eː) und ein fehlendes
 * vokalisiertes /r/ (ɐ) müssen deutlich teurer sein als ein Längen- oder
 * Allophon-Unterschied – sonst wäre „Atria" akustisch gleichwertig.
 */
export function phoneIndelCost(rawPhone: string): number {
  const f = getPhoneFeatures(rawPhone);
  if (!f.symbol) return 0.6;
  if (f.symbol === 'ə') return 0.4;
  if (f.symbol === 'h' || f.symbol === 'ʔ') return 0.3;
  if (f.symbol === 'ɐ') return 0.55;
  if (f.category === 'vowel') return f.diphthong ? 0.7 : 0.65;
  if (f.category === 'glide') return 0.4;
  return 0.8;
}

// ── Satz-Alignment ───────────────────────────────────────────────────────

export interface AlignedWord {
  token: TranscriptWordToken;
  /** Startindex in der aufbereiteten Phone-Kette (null = nicht verankert). */
  phoneStart: number | null;
  /** Exklusiver Endindex in der aufbereiteten Phone-Kette. */
  phoneEnd: number | null;
  /** Normalisierte Kosten des geschriebenen Wortes. */
  cost: number;
  /** Anteil zugeordneter Referenz-Phone (0..1). */
  coverage: number;
}

export interface TranscriptAlignment {
  words: AlignedWord[];
  audioLength: number;
  /** Anteil der Referenz-Phone mit sehr niedrigen Kosten (0..1). */
  quality: number;
}

/**
 * Ab dieser Zellenanzahl (n * m) wechselt das globale Alignment in den
 * gebandeten Modus. Bis 500 000 Zellen (typische Online-Chunks bis ~45 s)
 * bleibt das volle Needleman-Wunsch-DP exakt unverändert; bei längeren
 * Offline-Diktaten (2–15 min, 2 000–15 000 Phone) hält das Band Speicher
 * und Rechenzeit linear in der Diktatlänge.
 */
const FULL_DP_MAX_CELLS = 500_000;
/** Maximale Zellenzahl auch im gebandeten Modus (~30 MB Backpointer-Puffer). */
const BANDED_MAX_CELLS = 30_000_000;

/** Ab dieser Substitutionskosten gilt ein Phone-Paar als „sauber verankert". */
export const ANCHOR_GOOD_COST = 0.3;

function emptyAlignment(tokens: TranscriptWordToken[], audioLength: number): TranscriptAlignment {
  return {
    words: tokens.map((token) => ({
      token,
      phoneStart: null,
      phoneEnd: null,
      cost: 1,
      coverage: 0,
    })),
    audioLength,
    quality: 0,
  };
}

/**
 * Berechnet eine vorberechnete Indel-/Substitutions-Tabelle für alle im
 * aktuellen Lauf vorkommenden Phone-Symbole. Das beschleunigt lange
 * Offline-Alignments (2–15 min) um Größenordnungen, ohne das Ergebnis
 * gegenüber `phoneSubstitutionCost`/`phoneIndelCost` zu verändern.
 */
function buildPhoneLookup(ref: string[], audio: string[]): {
  refIds: Int32Array;
  audioIds: Int32Array;
  indel: Float64Array;
  sub: Float64Array;
  vocabSize: number;
} {
  const symToId = new Map<string, number>();
  const symbols: string[] = [];
  const intern = (s: string): number => {
    const existing = symToId.get(s);
    if (existing !== undefined) return existing;
    const id = symbols.length;
    symToId.set(s, id);
    symbols.push(s);
    return id;
  };

  const refIds = new Int32Array(ref.length);
  for (let i = 0; i < ref.length; i++) refIds[i] = intern(ref[i]);
  const audioIds = new Int32Array(audio.length);
  for (let j = 0; j < audio.length; j++) audioIds[j] = intern(audio[j]);

  const V = symbols.length;
  const indel = new Float64Array(V);
  const sub = new Float64Array(V * V);
  for (let a = 0; a < V; a++) {
    indel[a] = phoneIndelCost(symbols[a]);
    for (let b = 0; b < V; b++) {
      sub[a * V + b] = phoneSubstitutionCost(symbols[a], symbols[b]);
    }
  }
  return { refIds, audioIds, indel, sub, vocabSize: V };
}

/**
 * Gebandetes Needleman-Wunsch-Alignment für lange Offline-Diktate (2–15 min).
 *
 * Um die skalierten Diagonale `center(i) = round(i * m / n)` wird ein Band
 * der halben Breite `halfBand` geführt. Das fängt sowohl systematische
 * Längenunterschiede (z. B. LLM-Überschriften oder eingefügte Abkürzungen) als
 * auch lokale Sprechtempo-Schwankungen ab und benötigt dabei nur
 * `O(n * 2 * halfBand)` Zeit und Speicher statt `O(n * m)`.
 */
function alignBanded(
  ref: string[],
  audio: string[],
): { matchedAudioForRef: Int32Array; refMoveCost: Float64Array; goodRef: number } | null {
  const n = ref.length;
  const m = audio.length;
  // Halbe Bandbreite: mindestens 300 Phone (~20 s), bei langen Diktaten ~12 %
  // der Audiolänge (max. 1200 Phone ≈ ±80 s Drift), zusätzlich Längen-Delta.
  const lenDelta = Math.abs(m - n);
  const halfBand = Math.min(m, Math.max(300, Math.min(1200, Math.ceil(Math.max(n, m) * 0.12)) + lenDelta));
  const bandWidth = 2 * halfBand + 1;
  if ((n + 1) * bandWidth > BANDED_MAX_CELLS) return null;

  const { refIds, audioIds, indel, sub, vocabSize: V } = buildPhoneLookup(ref, audio);
  const INF = 1e15;

  const back = new Uint8Array((n + 1) * bandWidth);
  const rowStarts = new Int32Array(n + 1);
  const rowEnds = new Int32Array(n + 1);

  let prev = new Float64Array(bandWidth);
  let cur = new Float64Array(bandWidth);
  prev.fill(INF);

  // Zeile 0: j = 0 .. min(m, halfBand)
  rowStarts[0] = 0;
  rowEnds[0] = Math.min(m, halfBand);
  prev[0] = 0;
  for (let j = 1; j <= rowEnds[0]; j++) {
    prev[j] = prev[j - 1] + indel[audioIds[j - 1]];
    back[j] = 2;
  }

  const ratio = m / n;
  for (let i = 1; i <= n; i++) {
    const center = Math.round(i * ratio);
    const jMin = Math.max(0, center - halfBand);
    const jMax = Math.min(m, center + halfBand);
    rowStarts[i] = jMin;
    rowEnds[i] = jMax;

    const prevMin = rowStarts[i - 1];
    const prevMax = rowEnds[i - 1];
    const rId = refIds[i - 1];
    const rIndel = indel[rId];
    const rSubBase = rId * V;
    const backRow = i * bandWidth;

    cur.fill(INF);

    for (let j = jMin; j <= jMax; j++) {
      const idx = j - jMin;
      let best = INF;
      let move = 1;

      if (j === 0) {
        if (0 >= prevMin && 0 <= prevMax) {
          best = prev[0 - prevMin] + rIndel;
          move = 1;
        }
      } else {
        // Match / Substitution aus (i-1, j-1)
        if (j - 1 >= prevMin && j - 1 <= prevMax) {
          const cand = prev[j - 1 - prevMin] + sub[rSubBase + audioIds[j - 1]];
          if (cand < best) {
            best = cand;
            move = 0;
          }
        }
        // Deletion ref aus (i-1, j)
        if (j >= prevMin && j <= prevMax) {
          const cand = prev[j - prevMin] + rIndel;
          if (cand < best) {
            best = cand;
            move = 1;
          }
        }
        // Insertion audio aus (i, j-1)
        if (j - 1 >= jMin) {
          const cand = cur[idx - 1] + indel[audioIds[j - 1]];
          if (cand < best) {
            best = cand;
            move = 2;
          }
        }
      }

      cur[idx] = best;
      back[backRow + idx] = move;
    }

    const tmp = prev;
    prev = cur;
    cur = tmp;
  }

  // Zielzelle (n, m) muss im Band der letzten Zeile liegen (garantiert, da center(n) = m).
  if (m < rowStarts[n] || m > rowEnds[n] || prev[m - rowStarts[n]] >= INF / 2) {
    return null;
  }

  const matchedAudioForRef = new Int32Array(n).fill(-1);
  const refMoveCost = new Float64Array(n);
  let goodRef = 0;
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i === 0) {
      j -= 1;
      continue;
    }
    if (j === 0) {
      refMoveCost[i - 1] += indel[refIds[i - 1]];
      i -= 1;
      continue;
    }
    const jMin = rowStarts[i];
    const move = back[i * bandWidth + (j - jMin)];
    if (move === 0) {
      const cost = sub[refIds[i - 1] * V + audioIds[j - 1]];
      refMoveCost[i - 1] += cost;
      matchedAudioForRef[i - 1] = j - 1;
      if (cost <= ANCHOR_GOOD_COST) goodRef += 1;
      i -= 1;
      j -= 1;
    } else if (move === 1) {
      refMoveCost[i - 1] += indel[refIds[i - 1]];
      i -= 1;
    } else {
      j -= 1;
    }
  }

  return { matchedAudioForRef, refMoveCost, goodRef };
}

/**
 * Richtet das gesamte Transkript (über die primären G2P-Varianten) gegen die
 * beobachtete Phone-Kette aus und liefert je Wort ein lokales Phone-Fenster.
 *
 * Ist die Ausrichtung nicht plausibel (z. B. weil nur das Wort, nicht der Satz,
 * als Phone-Kette vorliegt), wird `quality = 0` geliefert und alle Wörter
 * bleiben unverankert. Der Aufrufer entscheidet dann über einen Fallback.
 */
export function alignTranscriptToPhones(
  tokens: TranscriptWordToken[],
  preparedPhones: string[],
): TranscriptAlignment {
  const audio = preparedPhones;
  if (tokens.length === 0 || audio.length === 0) return emptyAlignment(tokens, audio.length);

  // Referenzkette inkl. Wortgrenzen.
  const ref: string[] = [];
  const wordStarts: number[] = [];
  const wordEnds: number[] = [];
  for (const token of tokens) {
    const phones = token.primary.length > 0 ? token.primary : [];
    if (phones.length === 0) {
      wordStarts.push(ref.length);
      wordEnds.push(ref.length);
      continue;
    }
    wordStarts.push(ref.length);
    for (const p of phones) ref.push(p);
    wordEnds.push(ref.length);
  }

  const n = ref.length;
  const m = audio.length;
  if (n === 0) return emptyAlignment(tokens, audio.length);

  let matchedAudioForRef: Int32Array;
  let refMoveCost: Float64Array;
  let goodRef: number;

  if (n * m > FULL_DP_MAX_CELLS) {
    const banded = alignBanded(ref, audio);
    if (!banded) return emptyAlignment(tokens, audio.length);
    matchedAudioForRef = banded.matchedAudioForRef;
    refMoveCost = banded.refMoveCost;
    goodRef = banded.goodRef;
  } else {
    const width = m + 1;
    const back = new Uint8Array((n + 1) * width);
    let prev = new Float64Array(width);
    let cur = new Float64Array(width);

    for (let j = 1; j <= m; j++) {
      prev[j] = prev[j - 1] + phoneIndelCost(audio[j - 1]);
      back[j] = 2; // Audio-Phone eingefügt
    }

    for (let i = 1; i <= n; i++) {
      cur[0] = prev[0] + phoneIndelCost(ref[i - 1]);
      back[i * width] = 1; // Referenz-Phone fehlt
      const refPhone = ref[i - 1];
      for (let j = 1; j <= m; j++) {
        const sub = prev[j - 1] + phoneSubstitutionCost(refPhone, audio[j - 1]);
        const del = prev[j] + phoneIndelCost(refPhone);
        const ins = cur[j - 1] + phoneIndelCost(audio[j - 1]);
        let best = sub;
        let move = 0; // 0 = match/sub, 1 = del ref, 2 = ins audio
        if (del < best) {
          best = del;
          move = 1;
        }
        if (ins < best) {
          best = ins;
          move = 2;
        }
        cur[j] = best;
        back[i * width + j] = move;
      }
      const tmp = prev;
      prev = cur;
      cur = tmp;
    }

    // Traceback.
    matchedAudioForRef = new Int32Array(n).fill(-1);
    refMoveCost = new Float64Array(n);
    goodRef = 0;
    let i = n;
    let j = m;
    while (i > 0 || j > 0) {
      if (i === 0) {
        j -= 1;
        continue;
      }
      if (j === 0) {
        refMoveCost[i - 1] += phoneIndelCost(ref[i - 1]);
        back[i * width] = 1;
        i -= 1;
        continue;
      }
      const move = back[i * width + j];
      if (move === 0) {
        const cost = phoneSubstitutionCost(ref[i - 1], audio[j - 1]);
        refMoveCost[i - 1] += cost;
        matchedAudioForRef[i - 1] = j - 1;
        if (cost <= ANCHOR_GOOD_COST) goodRef += 1;
        i -= 1;
        j -= 1;
      } else if (move === 1) {
        refMoveCost[i - 1] += phoneIndelCost(ref[i - 1]);
        i -= 1;
      } else {
        j -= 1;
      }
    }
  }

  const words: AlignedWord[] = tokens.map((token, idx) => {
    const ws = wordStarts[idx];
    const we = wordEnds[idx];
    if (we <= ws) return { token, phoneStart: null, phoneEnd: null, cost: 1, coverage: 0 };
    let minA = Number.POSITIVE_INFINITY;
    let maxA = -1;
    let matched = 0;
    let costSum = 0;
    for (let r = ws; r < we; r++) {
      costSum += refMoveCost[r];
      const a = matchedAudioForRef[r];
      if (a >= 0) {
        matched += 1;
        if (a < minA) minA = a;
        if (a > maxA) maxA = a;
      }
    }
    const refLen = we - ws;
    const spanLen = maxA >= 0 ? maxA - minA + 1 : 0;
    return {
      token,
      phoneStart: maxA >= 0 ? minA : null,
      phoneEnd: maxA >= 0 ? maxA + 1 : null,
      cost: costSum / Math.max(refLen, spanLen, 1),
      coverage: matched / refLen,
    };
  });

  return {
    words,
    audioLength: audio.length,
    quality: n > 0 ? goodRef / n : 0,
  };
}

// ── Lokales Kandidaten-Scoring ───────────────────────────────────────────

export interface SliceScore {
  /** Summierte Edit-Kosten. */
  rawCost: number;
  /** Auf die längere Sequenz normierte Kosten (0..~1). */
  normalizedCost: number;
  candidateLength: number;
  windowLength: number;
  /** Beste Variante des Kandidaten. */
  variant: string[];
}

export interface RegionScore {
  windowStart: number;
  windowEnd: number;
  /** Scores je Kandidat (gleiche Reihenfolge wie die Eingabe). */
  scores: SliceScore[];
}

/** Volles (globales) Alignment einer Kandidatenvariante gegen ein Phone-Fenster. */
function scoreVariantInWindow(variant: string[], window: string[]): SliceScore {
  const n = variant.length;
  const m = window.length;
  if (n === 0) {
    return { rawCost: 10, normalizedCost: 1, candidateLength: 0, windowLength: m, variant };
  }
  let prev = new Float64Array(m + 1);
  let cur = new Float64Array(m + 1);
  for (let j = 1; j <= m; j++) prev[j] = prev[j - 1] + phoneIndelCost(window[j - 1]);
  for (let i = 1; i <= n; i++) {
    cur[0] = prev[0] + phoneIndelCost(variant[i - 1]);
    const cp = variant[i - 1];
    for (let j = 1; j <= m; j++) {
      const sub = prev[j - 1] + phoneSubstitutionCost(cp, window[j - 1]);
      const del = prev[j] + phoneIndelCost(cp);
      const ins = cur[j - 1] + phoneIndelCost(window[j - 1]);
      let best = sub;
      if (del < best) best = del;
      if (ins < best) best = ins;
      cur[j] = best;
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  const rawCost = prev[m];
  const denom = Math.max(n, m, 1);
  return {
    rawCost,
    normalizedCost: rawCost / denom,
    candidateLength: n,
    windowLength: m,
    variant,
  };
}

function scoreBestVariant(variants: string[][], window: string[]): SliceScore {
  let best: SliceScore | null = null;
  for (const variant of variants) {
    // Kandidaten-Phone symmetrisch zur Audiokette aufbereiten (Affrikaten).
    const prepared = preparePhones(variant);
    if (prepared.length === 0) continue;
    const s = scoreVariantInWindow(prepared, window);
    s.variant = prepared;
    if (!best || s.normalizedCost < best.normalizedCost) best = s;
  }
  return best ?? { rawCost: 10, normalizedCost: 1, candidateLength: 0, windowLength: window.length, variant: [] };
}

export interface RegionSearchOptions {
  /** Suchradius (Phone) links/rechts um das erwartete Fenster. Default 3. */
  searchPad?: number;
  /** Zusätzliche Fensterlängen unter/über den Kandidatenlängen. Default 2/3. */
  minExtra?: number;
  maxExtra?: number;
  /**
   * Nur genau das Fenster `[start, end)` bewerten (keine Suche). Wird genutzt,
   * wenn das Fenster bereits bekannt ist (z. B. nach der Anomalieprüfung in
   * Stufe B) – spart Rechenzeit bei vielen Kandidaten.
   */
  fixedWindow?: boolean;
}

/**
 * Starke „Near-Präfix"-Beziehung zwischen zwei Phone-Ketten: Die kürzere ist
 * überwiegend Präfix der längeren (z. B. „Thrombozyten" zu
 * „Thrombozytopenie" — erste 10 von 12 Phonemn identisch).
 *
 * Bei solchen Wortpaaren darf das Suchfenster nicht unter die Länge des
 * längeren Wortes fallen: Ein kurz geschnittenes Fenster würde sonst
 * zugunsten des kurzen Präfix-Wortes entscheiden, obwohl die Akustik das
 * lange Wort enthält (Realfall: „Thrombozytopenie" wird als
 * „Thrombozyten" vorgeschlagen).
 */
function hasNearPrefixRelation(a: string[], b: string[], minRatio = 0.6): boolean {
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  if (shorter.length === 0) return false;
  let common = 0;
  while (common < shorter.length && common < longer.length && shorter[common] === longer[common]) {
    common++;
  }
  return common / shorter.length >= minRatio;
}

/**
 * Bewertet mehrere Kandidaten (je Kandidat eine Menge Aussprachevarianten) auf
 * demselben lokalen Phone-Fenster.
 *
 * Das Fenster wird innerhalb von ±`searchPad` um `[start, end)` gesucht und so
 * gewählt, dass der beste Kandidat minimal Kosten hat. Dadurch werden
 * Ungenauigkeiten des Satz-Alignments ausgeglichen, ohne dass die Fensterposition
 * beliebig weit wegdriften kann.
 */
export function scoreCandidatesInRegion(
  candidateVariants: string[][][],
  preparedPhones: string[],
  start: number,
  end: number,
  opts: RegionSearchOptions = {},
): RegionScore {
  const audio = preparedPhones;
  const total = audio.length;
  if (total === 0 || candidateVariants.length === 0) {
    return {
      windowStart: start,
      windowEnd: end,
      scores: candidateVariants.map(() => ({
        rawCost: 10,
        normalizedCost: 1,
        candidateLength: 0,
        windowLength: 0,
        variant: [],
      })),
    };
  }

  const pad = opts.searchPad ?? 3;
  const minExtra = opts.minExtra ?? 2;
  const maxExtra = opts.maxExtra ?? 3;

  // Laengen auf den AUFBEREITETEN Phone-Ketten messen (Affrikaten wie „ts"
  // werden dabei in zwei Phone zerlegt) – sonst wird das Fenster um die
  // Laenge der Affrikate zu kurz gewaehlt.
  const preparedCandidates = candidateVariants.map((vs) =>
    vs.map((v) => preparePhones(v)).filter((v) => v.length > 0),
  );
  const shortestVariantLens = preparedCandidates
    .map((vs) => Math.min(...vs.map((v) => v.length)))
    .filter((l) => l > 0);
  const longestVariantLens = preparedCandidates
    .map((vs) => Math.max(...vs.map((v) => v.length)))
    .filter((l) => l > 0);
  const longestCandidateLen = Math.max(...longestVariantLens);

  // Near-Praefix-Wortpaare (z. B. „Thrombozytopenie"/„Thrombozyten") duerfen
  // kein zu kurzes Fenster bekommen: Sonstuestuerzt die Fenstersuche zugunsten
  // des kurzen Praefix-Wortes ab, obwohl die Akustik das lange Wort enthaelt.
  // Bei „normalen" Paaren (z. B. „Atria"/„Arteria", gemeinsame Praefixe = 1)
  // bleibt das kuerzere Fenster noetig, damit die kurze Alternative ueber-
  //haupt matchen kann — dort gilt die alte Grenze weiter.
  const candidateReps = preparedCandidates.map((vs) =>
    vs.reduce((x, y) => (x.length >= y.length ? x : y)),
  );
  let hasPrefixPair = false;
  for (let i = 0; i < candidateReps.length && !hasPrefixPair; i++) {
    for (let j = i + 1; j < candidateReps.length; j++) {
      if (hasNearPrefixRelation(candidateReps[i], candidateReps[j])) {
        hasPrefixPair = true;
        break;
      }
    }
  }

  // Bei Near-Praefix-Paaren muss das Fenster die LAENGSTE Aussprachevariante
  // des laengsten Wortes abdecken (nicht nur die kuerzeste Variante): Wird
  // z. B. bei „Thrombozytopenie" (Varianten 15 und 16 Phone) ein 15-Phone-
  // Fenster gewaehlt, faellt das letzte /iː/ weg und das kurze Praefix-Wort
  // gewinnt knapp (Realfall: Klammer-Vorschlag „[Thrombozytopenie/Thrombozyten]").
  const minLen = hasPrefixPair
    ? Math.max(3, longestCandidateLen)
    : Math.max(3, Math.min(...shortestVariantLens) - minExtra);
  const maxLen = Math.max(minLen, longestCandidateLen + maxExtra);

  const coreStart = Math.min(Math.max(0, start), total - 1);
  const coreEnd = Math.min(Math.max(coreStart + 1, end), total);
  // Wichtig: Das Fenster darf nur um ±pad um den ERWARTETEN WORTANFANG
  // wandern. Ein größerer Radius (bis coreEnd + pad) ließe das Fenster in ein
  // benachbartes, akustisch ähnliches Wort driften (Realfall: „Gonarthrose …
  // Gonarthrose" mit einmal „Gonalgie" gesprochen).
  const startFrom = Math.max(0, coreStart - pad);
  const startTo = Math.min(total - 1, coreStart + pad);

  if (opts.fixedWindow) {
    const window = audio.slice(coreStart, coreEnd);
    return {
      windowStart: coreStart,
      windowEnd: coreEnd,
      scores: candidateVariants.map((vars) => scoreBestVariant(vars, window)),
    };
  }

  let bestStart = coreStart;
  let bestEnd = coreEnd;
  let bestMinCost = Number.POSITIVE_INFINITY;
  let bestScores: SliceScore[] | null = null;

  for (let s = startFrom; s <= Math.max(startFrom, startTo); s++) {
    for (let len = minLen; len <= maxLen; len++) {
      const e = Math.min(total, s + len);
      if (e - s < 2) continue;
      const window = audio.slice(s, e);
      const scores = candidateVariants.map((vars) => scoreBestVariant(vars, window));
      const minCost = Math.min(...scores.map((x) => x.normalizedCost));
      // Bevorzuge (1) niedrigere Kosten, (2) Fenster nahe am erwarteten Bereich.
      const dist = Math.abs(s - coreStart) + Math.abs(e - coreEnd);
      const bestDist = Math.abs(bestStart - coreStart) + Math.abs(bestEnd - coreEnd);
      const better =
        minCost < bestMinCost - 1e-9 ||
        (Math.abs(minCost - bestMinCost) <= 1e-9 && dist < bestDist);
      if (better) {
        bestMinCost = minCost;
        bestStart = s;
        bestEnd = e;
        bestScores = scores;
      }
    }
  }

  const window = audio.slice(bestStart, bestEnd);
  return {
    windowStart: bestStart,
    windowEnd: bestEnd,
    scores: bestScores ?? candidateVariants.map((vars) => scoreBestVariant(vars, window)),
  };
}

/**
 * Deutsches/medizinisches Regel-Graphem-zu-Phonem (G2P).
 *
 * Zweck: Aus einem geschriebenen Wort (Voxtral-Transkript oder Wörterbuchterm)
 * eine oder mehrere IPA-Aussprachevarianten erzeugen, die mit der Phone-Kette
 * des Phonem-Sidecars verglichen werden können.
 *
 * Bewusste Eigenschaften:
 *
 *  - **Regelbasiert und deterministisch** – keine externen Dienste, keine
 *    nativen Bibliotheken (eSpeak/libpcaudio ist im Container nicht verfügbar).
 *  - **Varianten statt einer „richtigen" Aussprache**: Gerade bei medizinischen
 *    Fremdwörtern ist die Aussprache unsicher. Wichtige Ambiguitäten werden als
 *    Varianten ausgegeben, u. a.
 *      · postvokalisches /r/ → `ʁ` **und** `ɐ` (vokalisiertes r: „Arteria")
 *      · Diphthonge `aɪ`/`aʊ`/`ɔʏ` auch in Einzellauten (CTC-Splits)
 *      · Affrikaten `ts`/`pf`/`tʃ` auch gesplittet
 *      · `v` → `f`/`v`, `c` vor e/i → `ts`/`k`, `ch` → `x`/`ç`/`k`
 *  - **Varianten-Deckel** (`MAX_VARIANTS`), damit das Alignment bezahlbar bleibt.
 *
 * Die IPA-Schreibweise orientiert sich am Sidecar-Vokabular (Basis-Symbole,
 * Längenzeichen `ː`, Nasalierung `̃`).
 *
 * Wichtig: Das G2P ist bewusst NICHT exakt linguistisch. Die artikulatorische
 * Distanz in `lib/ipaAlignment.ts` bestraft kleine Abweichungen (Länge,
 * Allophone) nur schwach, sodass plausibel bleibende Varianten genügen.
 */

import { normalizeWord } from './audioPhoneticMatch';

/** Obergrenze der Aussprachevarianten je Wort. */
export const MAX_VARIANTS = 6;

export interface TranscriptWordToken {
  /** Originalschreibweise inkl. Groß-/Kleinschreibung. */
  word: string;
  /** Exklusiver Start-Offset im Ausgangstext. */
  start: number;
  /** Exklusiver End-Offset im Ausgangstext. */
  end: number;
  /** Normalisiert (klein, nur Buchstaben) – wie `normalizeWord()`. */
  normalized: string;
  /** Aussprachevarianten, Index 0 ist die primäre Variante. */
  variants: string[][];
  /** Kurzschreibweise für `variants[0]`. */
  primary: string[];
}

interface RuleOption {
  phones: string[];
  consumed: number;
}

const VOWEL_LETTERS = new Set(['a', 'e', 'i', 'o', 'u', 'ä', 'ö', 'ü', 'y']);

const SHORT_VOWEL: Record<string, string> = {
  a: 'a',
  e: 'ɛ',
  i: 'ɪ',
  o: 'ɔ',
  u: 'ʊ',
  ä: 'ɛ',
  ö: 'œ',
  ü: 'ʏ',
  y: 'ʏ',
};

const LONG_VOWEL: Record<string, string> = {
  a: 'aː',
  e: 'eː',
  i: 'iː',
  o: 'oː',
  u: 'uː',
  ä: 'ɛː',
  ö: 'øː',
  ü: 'yː',
  y: 'yː',
};

const SIMPLE_CONSONANT: Record<string, string> = {
  b: 'b',
  d: 'd',
  f: 'f',
  g: 'ɡ',
  h: 'h',
  j: 'j',
  k: 'k',
  l: 'l',
  m: 'm',
  n: 'n',
  p: 'p',
  q: 'k',
  r: 'ʁ',
  t: 't',
  w: 'v',
  x: 'ks',
  z: 'ts',
  ß: 's',
};

const FINAL_DEVOICE: Record<string, string> = { b: 'p', d: 't', g: 'k', v: 'f', w: 'f' };

function isVowelLetter(ch: string): boolean {
  return VOWEL_LETTERS.has(ch);
}

function isConsonantLetter(ch: string): boolean {
  return !!ch && !VOWEL_LETTERS.has(ch);
}

/** Klein schreiben, ohne die Zeichenanzahl zu verändern (Offsets bleiben gültig). */
function lowerPreservingLength(word: string): string {
  let out = '';
  for (const ch of word) {
    const lower = ch.toLowerCase();
    out += lower.length === 1 ? lower : ch;
  }
  return out;
}

function pushVariants(variants: string[][], variantsSoFar: string[][]): string[][] {
  const seen = new Set<string>();
  const out: string[][] = [];
  for (const base of variantsSoFar) {
    for (const option of variants) {
      const combined = base.concat(option);
      const key = combined.join(' ');
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(combined);
      if (out.length >= MAX_VARIANTS) return out;
    }
  }
  return out;
}

/**
 * Vokalregel: liefert Optionen für den Vokal an Position `i`.
 * Berücksichtigt Digraphen/Diphthonge, Dehnungs-h und offene Silben.
 */
function vowelOptions(w: string, i: number): RuleOption[] {
  const c = w[i];
  const next = w[i + 1] ?? '';
  const next2 = w[i + 2] ?? '';
  const pair = c + next;

  const digraphPhones: Record<string, string[][]> = {
    ei: [['aɪ'], ['a', 'ɪ']],
    ai: [['aɪ'], ['a', 'ɪ']],
    ey: [['aɪ'], ['a', 'ɪ']],
    ay: [['aɪ'], ['a', 'ɪ']],
    au: [['aʊ'], ['a', 'ʊ']],
    eu: [['ɔʏ'], ['ɔ', 'ʏ']],
    äu: [['ɔʏ'], ['ɔ', 'ʏ']],
    ie: [['iː'], ['i', 'ə']],
    aa: [['aː']],
    ee: [['eː']],
    oo: [['oː']],
  };

  const digraph = digraphPhones[pair];
  if (digraph && !(pair === 'ie' && next2 === 'r' && (w[i + 3] ?? '') === '')) {
    return digraph.map((phones) => ({ phones, consumed: 2 }));
  }

  // Dehnungs-h konsumieren und Vokal lang sprechen.
  const hasLengtheningH = next === 'h' && (isConsonantLetter(next2) || next2 === '');

  // Finales -e ist im Deutschen meist Schwa.
  if (c === 'e' && next === '') {
    return [
      { phones: ['ə'], consumed: 1 },
      { phones: ['e'], consumed: 1 },
    ];
  }

  const openSyllable = isConsonantLetter(next) && isVowelLetter(next2);
  const long = hasLengtheningH || openSyllable;
  const phone = long ? LONG_VOWEL[c] : SHORT_VOWEL[c];

  return [{ phones: [phone], consumed: hasLengtheningH ? 2 : 1 }];
}

/** Konsonantenregel für Position `i`. */
function consonantOptions(w: string, i: number, prevConsonantVowel: boolean): RuleOption[] {
  const c = w[i];
  const rest = w.slice(i);
  const next = w[i + 1] ?? '';
  const atStart = i === 0;
  const atEnd = i === w.length - 1;

  // 4- und 3-stellige Cluster zuerst.
  if (rest.startsWith('tsch')) return [{ phones: ['tʃ'], consumed: 4 }, { phones: ['t', 'ʃ'], consumed: 4 }];
  if (rest.startsWith('dsch')) return [{ phones: ['dʒ'], consumed: 4 }, { phones: ['d', 'ʒ'], consumed: 4 }];
  if (rest.startsWith('tion')) {
    return [
      { phones: ['ts', 'i', 'oː', 'n'], consumed: 4 },
      { phones: ['t', 's', 'i', 'oː', 'n'], consumed: 4 },
    ];
  }
  if (rest.startsWith('sch')) return [{ phones: ['ʃ'], consumed: 3 }];
  if (rest.startsWith('tch')) return [{ phones: ['tʃ'], consumed: 3 }];

  // /s/ am Wort-/Morphemanfang vor p/t wird im Deutschen oft [ʃ].
  if (atStart && rest.startsWith('sp')) {
    return [
      { phones: ['ʃ', 'p'], consumed: 2 },
      { phones: ['s', 'p'], consumed: 2 },
    ];
  }
  if (atStart && rest.startsWith('st')) {
    return [
      { phones: ['ʃ', 't'], consumed: 2 },
      { phones: ['s', 't'], consumed: 2 },
    ];
  }

  if (rest.startsWith('ch')) {
    const prev = i > 0 ? w[i - 1] : '';
    const backVowel = prev === 'a' || prev === 'o' || prev === 'u' || prev === 'ä' || prev === 'ö' || prev === 'ü';
    if (atStart) {
      // Medizinische Gräzismen: Chole-, Chron-, Chondr- → [k].
      const medicalK = /^(chr|chl|cho|ch[aeiou])/.test(rest);
      if (medicalK) return [{ phones: ['k'], consumed: 2 }, { phones: ['ç'], consumed: 2 }];
      return [{ phones: ['ç'], consumed: 2 }, { phones: ['k'], consumed: 2 }];
    }
    return backVowel
      ? [{ phones: ['x'], consumed: 2 }, { phones: ['k'], consumed: 2 }]
      : [{ phones: ['ç'], consumed: 2 }, { phones: ['k'], consumed: 2 }];
  }

  if (rest.startsWith('ck')) return [{ phones: ['k'], consumed: 2 }];
  if (rest.startsWith('tz')) return [{ phones: ['ts'], consumed: 2 }, { phones: ['t', 's'], consumed: 2 }];
  if (rest.startsWith('pf')) return [{ phones: ['pf'], consumed: 2 }, { phones: ['p', 'f'], consumed: 2 }];
  if (rest.startsWith('qu')) return [{ phones: ['k', 'v'], consumed: 2 }];
  if (rest.startsWith('ph')) return [{ phones: ['f'], consumed: 2 }];
  if (rest.startsWith('th')) return [{ phones: ['t'], consumed: 2 }];
  if (rest.startsWith('rh')) return [{ phones: ['ʁ'], consumed: 2 }];
  if (rest.startsWith('gh')) return [{ phones: ['ɡ'], consumed: 2 }];
  if (rest.startsWith('dh')) return [{ phones: ['d'], consumed: 2 }];
  if (rest.startsWith('bh')) return [{ phones: ['b'], consumed: 2 }];
  if (rest.startsWith('kh')) return [{ phones: ['k'], consumed: 2 }];
  if (rest.startsWith('ng')) return [{ phones: ['ŋ'], consumed: 2 }];
  if (rest.startsWith('nk')) return [{ phones: ['ŋ', 'k'], consumed: 2 }];

  // /r/ nach Vokal: vokalisiert ([ɐ]) oder konsonantisch ([ʁ]).
  if (c === 'r' && prevConsonantVowel) {
    const vocalized = !isVowelLetter(next) || next === '';
    if (vocalized) {
      return [
        { phones: ['ʁ'], consumed: 1 },
        { phones: ['ɐ'], consumed: 1 },
      ];
    }
    return [{ phones: ['ʁ'], consumed: 1 }];
  }

  if (c === 'c') {
    if ('eiyäö'.includes(next)) {
      return [
        { phones: ['ts'], consumed: 1 },
        { phones: ['k'], consumed: 1 },
      ];
    }
    return [
      { phones: ['k'], consumed: 1 },
      { phones: ['ts'], consumed: 1 },
    ];
  }

  if (c === 's' && atStart && isVowelLetter(next)) {
    return [
      { phones: ['z'], consumed: 1 },
      { phones: ['s'], consumed: 1 },
    ];
  }

  if (c === 'v') {
    return [
      { phones: ['f'], consumed: 1 },
      { phones: ['v'], consumed: 1 },
    ];
  }

  if (c === 'h') {
    // h nach Vokal wurde bereits als Dehnungs-h konsumiert; hier bleibt [h].
    return [{ phones: ['h'], consumed: 1 }];
  }

  if (c === 'y') {
    return [
      { phones: ['y'], consumed: 1 },
      { phones: ['i'], consumed: 1 },
    ];
  }

  if (c === 'ä') return [{ phones: ['ɛ'], consumed: 1 }, { phones: ['eː'], consumed: 1 }];
  if (c === 'ö') return [{ phones: ['ø'], consumed: 1 }, { phones: ['œ'], consumed: 1 }];
  if (c === 'ü') return [{ phones: ['y'], consumed: 1 }, { phones: ['ʏ'], consumed: 1 }];

  // Doppelkonsonanten: nur einmal sprechen.
  if (c === next) return [{ phones: [SIMPLE_CONSONANT[c] ?? c], consumed: 2 }];

  const base = SIMPLE_CONSONANT[c] ?? c;
  if (atEnd && FINAL_DEVOICE[c]) {
    return [{ phones: [FINAL_DEVOICE[c]], consumed: 1 }, { phones: [base], consumed: 1 }];
  }
  return [{ phones: [base], consumed: 1 }];
}

function tokenizeWord(word: string): string[][] {
  const w = lowerPreservingLength(word);
  let variants: string[][] = [[]];
  let i = 0;
  while (i < w.length) {
    const ch = w[i];
    if (!/[a-zäöüß]/.test(ch)) {
      i += 1;
      continue;
    }
    let options: RuleOption[];
    if (isVowelLetter(ch)) {
      options = vowelOptions(w, i);
    } else {
      const prevLetter = i > 0 ? w[i - 1] : '';
      const prevIsVowel = isVowelLetter(prevLetter) || prevLetter === 'h';
      options = consonantOptions(w, i, prevIsVowel);
    }
    if (options.length === 0) {
      i += 1;
      continue;
    }
    const options_ = options.map((o) => ({ phones: o.phones, consumed: Math.max(1, o.consumed) }));
    variants = pushVariants(
      options_.map((o) => o.phones),
      variants,
    );
    i += options_[0].consumed;
  }
  return variants.filter((v) => v.length > 0);
}

const cache = new Map<string, string[][]>();

/**
 * Alle Aussprachevarianten eines Wortes (IPA, ohne Wortgrenzen).
 * Index 0 ist die primäre Variante. Ergebnis ist gecacht.
 */
export function wordToIpaVariants(word: string): string[][] {
  const key = normalizeWord(word);
  if (!key) return [];
  const cached = cache.get(key);
  if (cached) return cached;
  const variants = tokenizeWord(key).slice(0, MAX_VARIANTS);
  cache.set(key, variants);
  return variants;
}

/** Primäre Aussprache (erste Variante) eines Wortes. */
export function wordToPrimaryIpa(word: string): string[] {
  const variants = wordToIpaVariants(word);
  return variants[0] ?? [];
}

const TOKEN_RE = /[A-Za-zÄÖÜäöüß]+/g;

/**
 * Zerlegt einen Text in Wörter mit Aussprachevarianten und Zeichen-Offsets.
 * Nur Buchstabenfolgen (inkl. Umlaute) werden geliefert; Bindestriche trennen
 * Wörter, damit z. B. „Influenza-Infektion“ als zwei Tokens erkannt wird.
 */
export function tokenizeTranscriptWithG2p(text: string): TranscriptWordToken[] {
  if (!text) return [];
  const out: TranscriptWordToken[] = [];
  TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    const word = m[0];
    const variants = wordToIpaVariants(word);
    if (variants.length === 0) continue;
    out.push({
      word,
      start: m.index,
      end: m.index + word.length,
      normalized: normalizeWord(word),
      variants,
      primary: variants[0],
    });
  }
  return out;
}

/** Nur für Tests: Cache leeren. */
export function __clearG2pCache(): void {
  cache.clear();
}

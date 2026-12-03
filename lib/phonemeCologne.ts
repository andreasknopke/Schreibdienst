/**
 * Kölner Phonetik für IPA-Phone.
 *
 * @deprecated Der Verwechslungs-Pfad nutzt seit dem IPA-Alignment
 * (`lib/germanG2p.ts` + `lib/ipaAlignment.ts` + `lib/phonemeMatcher.ts`) keine
 * Kölner Codes mehr: die Projektion auf Ziffernklassen ist verlustreich und
 * bringt genau die Unterscheidungsmerkmale zum Verschwinden, die subtile
 * Verwechslungen trennen (siehe `docs/PHONEM_SIDECAR.md`). Diese Datei bleibt
 * nur für die bestehenden Tests/Referenzen erhalten und wird vom
 * Live-Pfad (`/api/transcribe`) nicht mehr aufgerufen.
 *
 * Die bestehende Pipeline wandelt jedes Wort über `colognePhonetic()` in einen
 * Zifferncode um und schlägt im Wörterbuch-Index (`byPhoneticCode`) nach.
 *
 * Diese Datei macht dasselbe für eine IPA-Phonem-Kette: sie mappt die Phone auf
 * die GLEICHEN Ziffernklassen wie die Kölner Phonetik und wendet exakt dieselbe
 * Nachbearbeitung an (aufeinanderfolgende Duplikate entfernen, dann Nullen außer
 * der ersten streichen). Das Ergebnis ist direkt mit den Codes des bestehenden
 * Wörterbuch-Index vergleichbar.
 *
 * Beispiel:
 *   Phone   ɡ ɔ n a ɪ l ɡ iː  → 4 0 6 0 5 4 0 → "4654"
 *   "Gonalgie" (Text)          colognePhonetic → "4654"   ✔ gleicher Code
 *   "Gonarthrose" (Text)       colognePhonetic → "467278" ✘ anderer Code
 */

import { colognePhonetic, levenshtein } from './phoneticMatch';
import { normalizeWord, type AudioPhoneticOperation } from './audioPhoneticMatch';

// ── IPA → Kölner-Ziffernklasse ───────────────────────────────────────────
// Die Zuordnung folgt den KP-Ziffern der deutschen Orthographie, damit Phonem-
// Codes und Wörterbuch-Codes vergleichbar sind:
//   0 Vokale · 1 p/b · 2 t/d · 3 f/v/w · 4 k/g · 5 l · 6 m/n · 7 r · 8 s/z

/** Vokale und Diphthonge (→ 0, inkl. Längen- und Reduktionszeichen). */
const VOWEL_RE = /^(a|aː|ɐ|ɑ|ɑː|e|eː|ɛ|ɛː|ə|ɜ|ɘ|i|iː|ɪ|o|oː|ɔ|u|uː|ʊ|y|yː|ʏ|ø|øː|œ|œː|aɪ|aʊ|ɔʏ|ai|au|ei|eu|aːɐ)$/;

/**
 * Liefert die Kölner-Ziffern für einen einzelnen IPA-Phone.
 * Mehrere Ziffern sind möglich (z. B. "ks" → 4,8). Leere Liste = ignorieren
 * (wie stummes h in der Kölner Phonetik).
 */
export function phoneToKpDigits(phone: string): number[] {
  const p = (phone || '').trim().toLowerCase()
    // Diakritika/Verbindungszeichen entfernen, aber Länge (ː) und Nasal (̃) behalten
    .replace(/[͡​]/g, '');
  if (!p) return [];
  if (VOWEL_RE.test(p)) return [0];

  switch (p) {
    // Fremdwörter/Komposita: Affrikaten und Cluster
    case 'ts': case 'dz': case 't͡s': return [8];           // z → 8
    case 'tʃ': case 'dʒ': return [8];                        // tsch/dsch → 8
    case 'pf': return [1];                                   // pf → 1 (wie p)
    case 'ks': return [4, 8];                                // x → 48
    case 'kv': return [4, 3];

    // Plosive/Reibelaute nach KP-Klasse
    case 'p': case 'b': case 'ɓ': return [1];
    case 't': case 'd': case 'ɗ': return [2];
    case 'f': case 'v': case 'ʋ': case 'ɸ': case 'β': return [3];
    case 'k': case 'ɡ': case 'g': case 'q': case 'c': case 'ʔ': return [4];
    case 'l': case 'ʎ': case 'ɫ': return [5];
    case 'm': case 'ɱ': return [6];
    case 'n': case 'ŋ': case 'ɲ': return [6];
    case 'r': case 'ɾ': case 'ʁ': case 'ʀ': return [7];
    case 's': case 'z': case 'ʃ': case 'ʒ': return [8];
    case 'ç': case 'x': case 'χ': return [4];                // ich-/ach-Laut → 4 (wie "ch")
    case 'h': case 'j': case 'ʝ': return [];                 // stumm (wie h/j in KP)
    default: return [];
  }
}

/**
 * Kölner-Phonetik-Code einer IPA-Phonem-Kette – mit EXAKT derselben
 * Nachbearbeitung wie `colognePhonetic()`:
 *   1. Ziffern bilden
 *   2. aufeinanderfolgende Duplikate entfernen
 *   3. Nullen entfernen (außer der ersten)
 */
export function cologneFromPhonemes(phones: string[]): string {
  if (!phones || phones.length === 0) return '';
  const codes: number[] = [];
  for (const ph of phones) codes.push(...phoneToKpDigits(ph));
  if (codes.length === 0) return '';

  const deduped: number[] = [codes[0]];
  for (let i = 1; i < codes.length; i++) {
    if (codes[i] !== codes[i - 1]) deduped.push(codes[i]);
  }

  const result: number[] = [deduped[0]];
  for (let i = 1; i < deduped.length; i++) {
    if (deduped[i] !== 0) result.push(deduped[i]);
  }
  return result.join('');
}

// ── Wörterbuch-Index (KV-Code → Terme) ───────────────────────────────────

export interface KpTerm {
  term: string;
  code: string;
  /** Normalisierte Buchstabenlänge (für die Fensterlängen-Plausibilisierung). */
  letters: number;
}

/** Baut einen Kölner-Index über Wörterbuchtermen, ohne Phone zu benötigen. */
export function buildKpTermIndex(terms: string[]): Map<string, KpTerm[]> {
  const map = new Map<string, KpTerm[]>();
  const seen = new Set<string>();
  for (const term of terms) {
    const norm = normalizeWord(term);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    const code = colognePhonetic(term);
    if (!code) continue;
    const entry: KpTerm = { term, code, letters: norm.length };
    const arr = map.get(code);
    if (arr) arr.push(entry);
    else map.set(code, [entry]);
  }
  return map;
}

// ── Scan der Phonem-Kette gegen den Wörterbuch-Index ─────────────────────

export interface PhonemeDictMatch {
  term: string;
  /** Kölner-Code des gefundenen Phonem-Fensters. */
  code: string;
  /** Startindex des Fensters in der Phone-Kette. */
  startPhoneIdx: number;
  /** Endindex (exklusiv). */
  endPhoneIdx: number;
  /** Startzeit in Sekunden (aus frames), sonst 0. */
  atSeconds: number;
  /** Länge des Fensters in Phone. */
  phoneCount: number;
}

export interface ScanOptions {
  /** Frame-Zeiten (Sekunden, absolut) je Phone. */
  frames?: number[];
  /** Minimale/maximale Fensterlänge in Phone. Default 4 / 18. */
  minWindow?: number;
  maxWindow?: number;
  /** Toleranz der Fensterlänge gegenüber der Wortlänge (±). Default 4. */
  lengthTolerance?: number;
  /**
   * Mindest-Buchstabenlänge eines Wörterbuchterms. Kürzere Terme (Akronyme wie
   * „MR", „mg", „RR") kollidieren massenhaft über den Kölner-Code und erzeugen
   * Rauschen. Default 5.
   */
  minLetters?: number;
}

/**
 * Sammelt ALLE Fenster-Treffer (ungeclustert). Interne Grundlage für
 * `scanPhonemesForTerms` (bester Fund je Term) und `findTermMatches`
 * (positionsgenaue, nicht-überlappende Funde für die Wort-Zuordnung).
 */
function collectTermMatches(
  phones: string[],
  index: Map<string, KpTerm[]>,
  opts: ScanOptions = {},
): PhonemeDictMatch[] {
  if (!phones || phones.length === 0 || index.size === 0) return [];
  const frames = opts.frames || [];
  const minWindow = Math.max(3, opts.minWindow ?? 4);
  const maxWindow = Math.min(phones.length, opts.maxWindow ?? 18);
  const tol = opts.lengthTolerance ?? 4;
  const minLetters = opts.minLetters ?? 5;

  const all: PhonemeDictMatch[] = [];
  for (let len = minWindow; len <= maxWindow; len++) {
    for (let start = 0; start + len <= phones.length; start++) {
      const window = phones.slice(start, start + len);
      const code = cologneFromPhonemes(window);
      if (!code) continue;
      const entries = index.get(code);
      if (!entries) continue;
      for (const entry of entries) {
        // Kurze/Akronym-Terne überspringen (massenhafte Code-Kollisionen).
        if (entry.letters < minLetters) continue;
        // Fensterlänge muss zur Wortlänge passen (Phone ≈ Buchstaben).
        if (len < entry.letters - tol || len > entry.letters + tol) continue;
        all.push({
          term: entry.term,
          code,
          startPhoneIdx: start,
          endPhoneIdx: start + len,
          atSeconds: frames[start] ?? 0,
          phoneCount: len,
        });
      }
    }
  }
  return all;
}

/**
 * Sucht im Phonem-Verlauf nach Wörterbuchtermen, indem jedes Fenster über die
 * Kölner Phonetik in einen Code umgerechnet und im Index nachgeschlagen wird.
 * Genau die bestehende Matching-Idee – nur auf die Akustik angewandt.
 *
 * Pro Term wird der beste (längste) Fund behalten; überlappende Wiederholungen
 * desselben Terms werden verworfen.
 */
export function scanPhonemesForTerms(
  phones: string[],
  index: Map<string, KpTerm[]>,
  opts: ScanOptions = {},
): PhonemeDictMatch[] {
  const all = collectTermMatches(phones, index, opts);

  // Pro Term den längsten Fund behalten (zuverlässigster Code-Treffer).
  const bestByTerm = new Map<string, PhonemeDictMatch>();
  for (const m of all) {
    const key = normalizeWord(m.term);
    const prev = bestByTerm.get(key);
    if (!prev || m.phoneCount > prev.phoneCount) bestByTerm.set(key, m);
  }
  return Array.from(bestByTerm.values());
}

/**
 * Wie `scanPhonemesForTerms`, behält aber **mehrere** nicht-überlappende Funde
 * je Term (an unterschiedlichen Positionen). Nötig, um ein mehrfach
 * vorkommendes Wort positionsgenau seiner Phone-Region zuzuordnen.
 */
export function findTermMatches(
  phones: string[],
  index: Map<string, KpTerm[]>,
  opts: ScanOptions = {},
): PhonemeDictMatch[] {
  const all = collectTermMatches(phones, index, opts);

  // Je Term überlappende Fenster zu einem Fund zusammenfassen (längstes gewinnt).
  const byTerm = new Map<string, PhonemeDictMatch[]>();
  for (const m of all) {
    const key = normalizeWord(m.term);
    const arr = byTerm.get(key);
    if (arr) arr.push(m);
    else byTerm.set(key, [m]);
  }

  const clustered: PhonemeDictMatch[] = [];
  for (const arr of byTerm.values()) {
    arr.sort((a, b) => a.startPhoneIdx - b.startPhoneIdx || b.phoneCount - a.phoneCount);
    let current: PhonemeDictMatch | null = null;
    for (const m of arr) {
      if (!current) { current = m; continue; }
      if (m.startPhoneIdx < current.endPhoneIdx) {
        // Überlappung: den längeren Fund behalten.
        if (m.phoneCount > current.phoneCount) current = m;
      } else {
        clustered.push(current);
        current = m;
      }
    }
    if (current) clustered.push(current);
  }

  return clustered.sort((a, b) => a.startPhoneIdx - b.startPhoneIdx);
}

// ── Entscheidung (Regeln A–D, wie im Arbiter) ────────────────────────────

export interface PhonemeDecisionOptions {
  mode?: 'detect' | 'full';
  /** Alle attestierten Wörterbuchterme (für Regel B/C). */
  terms: string[];
}

function charSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  return Math.max(0, 1 - levenshtein(a, b) / Math.max(a.length, b.length));
}

/** Findet im Text das Wort, das am ehesten zum Term gehört (längster gemeinsamer Anfang). */
export function findCorrespondingWord(text: string, term: string, minPrefix = 3): string | null {
  const normT = normalizeWord(term);
  if (!normT) return null;
  const words = text.match(/[A-ZÄÖÜ][a-zäöüß-]{2,}/g) || [];
  let best: { word: string; score: number } | null = null;
  for (const w of words) {
    const normW = normalizeWord(w);
    if (!normW || normW === normT) continue;
    let prefix = 0;
    while (prefix < normW.length && prefix < normT.length && normW[prefix] === normT[prefix]) prefix++;
    const score = prefix >= minPrefix ? prefix : charSimilarity(normW, normT);
    if (!best || score > best.score) best = { word: w, score };
  }
  if (!best) return null;
  // Nur plausible Zuordnungen
  const normBest = normalizeWord(best.word);
  let prefix = 0;
  while (prefix < normBest.length && prefix < normT.length && normBest[prefix] === normT[prefix]) prefix++;
  if (prefix < minPrefix && charSimilarity(normBest, normT) < 0.5) return null;
  return best.word;
}

/** Länge des gemeinsamen Wortanfangs (normalisiert). */
function commonPrefixLen(a: string, b: string): number {
  const na = normalizeWord(a);
  const nb = normalizeWord(b);
  let i = 0;
  while (i < na.length && i < nb.length && na[i] === nb[i]) i++;
  return i;
}

/**
 * Sind geschriebenes Wort und Wörterbuchterm plausibel dieselbe „verwechselte"
 * Wortfamilie? Nur dann darf der akustische Treffer das geschriebene Wort
 * ersetzen. Ohne diese Prüfung paart der Scan beliebige Textwörter mit
 * zufälligen Codes (z. B. „Normal" ↔ „nodal").
 *
 * Kriterium: gemeinsamer Wortanfang ≥ 3 Zeichen (deckt Gonalgie/Gonarthrose ab)
 * UND Zeichen-Ähnlichkeit ≥ 0.4 (filtert Fälle wie „Mittellinienverlagerung" ↔
 * „Mitose", die zwar „mit" teilen, sonst aber nichts).
 */
export function isConfusable(candidateTerm: string, writtenWord: string): boolean {
  const t = normalizeWord(candidateTerm);
  const w = normalizeWord(writtenWord);
  if (!t || !w) return false;
  if (commonPrefixLen(t, w) < 3) return false;
  return charSimilarity(t, w) >= 0.4;
}

/**
 * Wandelt Phonem-Treffer in Text-Operationen um.
 *
 * GRUNDREGEL (Nutzerentscheidung): Das Phonem gewinnt. Findet der akustische
 * Kanal (Phonem → Kölner-Code → Wörterbuch) für ein geschriebenes Wort einen
 * **verwechselbaren** Term (siehe `isConfusable`), wird dieser Term **vor**
 * Voxtrals Wort gezogen – ohne Nutzerauswahl.
 *
 * Beispiel: Wörterbuch enthält Gonalgie UND Gonarthrose. Voxtral schreibt
 * „Gonarthrose"; die Akustik-Codes ergeben „Gonalgie" → Ergebnis: „Gonalgie".
 *
 * Mehrere verwechselbare Terme für dasselbe geschriebene Wort: es gewinnt der
 * Term mit dem längsten gemeinsamen Wortanfang (dann längstes Phonem-Fenster).
 *
 * `mode === 'detect'` ist der Trockenlauf: gleiche Erkennung, aber nur
 * markieren (`mark`) statt ersetzen. Default ist `full` (Phonem gewinnt).
 */
export function decisionsFromPhonemeMatches(
  text: string,
  matches: PhonemeDictMatch[],
  opts: PhonemeDecisionOptions,
): AudioPhoneticOperation[] {
  const mode = opts.mode === 'detect' ? 'detect' : 'full';

  // Besten (längsten) akustischen Treffer je Term behalten.
  const bestByTerm = new Map<string, PhonemeDictMatch>();
  for (const m of matches) {
    const key = normalizeWord(m.term);
    const prev = bestByTerm.get(key);
    if (!prev || m.phoneCount > prev.phoneCount) bestByTerm.set(key, m);
  }

  const out: AudioPhoneticOperation[] = [];
  const words = (text.match(/[A-ZÄÖÜ][a-zäöüß-]{2,}/g) || []);
  const handled = new Set<string>();

  for (const word of words) {
    const normW = normalizeWord(word);
    if (!normW || handled.has(normW)) continue;

    // WICHTIG: Bestätigt das Phonem das GESCHRIEBENE Wort selbst (identischer
    // Term wurde akustisch gefunden), dann ist alles korrekt – nichts ersetzen.
    // Ohne diese Prüfung würde als Nächstes ein nur "ähnlicher" Term gewinnen
    // (Realfall: "Infiltrate" wurde akustisch bestätigt, aber mit "infaust"
    // ersetzt, weil der identische Term vorher übersprungen wurde).
    if (bestByTerm.has(normW)) continue;

    // Nur TERME, die mit dem geschriebenen Wort verwechselbar sind.
    let best: { term: string; prefix: number; phoneCount: number; at: number } | null = null;
    for (const [termKey, m] of bestByTerm) {
      if (termKey === normW) continue; // identisch → nichts
      if (!isConfusable(m.term, word)) continue;
      const prefix = commonPrefixLen(m.term, word);
      if (!best || prefix > best.prefix || (prefix === best.prefix && m.phoneCount > best.phoneCount)) {
        best = { term: m.term, prefix, phoneCount: m.phoneCount, at: m.atSeconds };
      }
    }
    if (!best) continue;

    out.push({
      originalText: word,
      suggestedText: best.term,
      action: mode === 'detect' ? 'mark' : 'replace',
      similarityWritten: 0,
      similarityCandidate: 0,
      margin: 0,
      atSeconds: best.at,
    });
    handled.add(normW);
  }
  return out;
}

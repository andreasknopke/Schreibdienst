/**
 * Kölner Phonetik für IPA-Phone.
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
import { normalizeWord } from './audioPhoneticMatch';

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

// ── Verwechslungs-Prüfung ────────────────────────────────────────────────

function charSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  return Math.max(0, 1 - levenshtein(a, b) / Math.max(a.length, b.length));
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
 * ersetzen. Ohne diese Prüfung paart der Abgleich beliebige Textwörter mit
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

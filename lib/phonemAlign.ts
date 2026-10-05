/**
 * Verteilt eine IPA-Phonem-Kette (Sidecar) robust auf die Wörter des
 * Referenztextes (Voxtral-Chunk).
 *
 * Problem: Der Sidecar liefert eine zeitlich geordnete Phone-Kette OHNE
 * Wortgrenzen. Die alte Matching-Pipeline hat über Kölner-Codes versucht,
 * Terme in Fenstern zu finden – das war nicht robust (zu grobe Klassen,
 * Fenster-Scan driftet).
 *
 * Neuer Ansatz: monotone DP-Ausrichtung in einem gemeinsamen Lautklassen-Raum.
 *   1. Jedes Referenzwort wird per deutschem G2P in erwartete Klassen-Tokens
 *      umgewandelt; jede beobachtete IPA-Phone in denselben Raum gemappt.
 *      (Klassen statt exakter Phone: a/ɐ → A, b/p → P etc.; Diphthonge werden
 *      aufgespalten, damit Wortlänge und Phonezahl grob korrelieren.)
 *   2. DP ordnet die Wörter IN REIHENFOLGE den Phones zu; jedes Wort bekommt
 *      ein zusammenhängendes Fenster. Die Ähnlichkeit wird über einen
 *      positionweisen Kostenpfad gemessen (Match +2, ausgelassenes erwartetes
 *      Token −1, überschüssiges beobachtetes Token −0.5) – global normalisiert
 *      würde sonst "viel Phone" für kurze Wörter gewinnen.
 *   3. Rückgabe je Wort: der wahrscheinlichste Phonem-Abschnitt + Konfidenz.
 *
 * Erst wenn diese Zerlegung zuverlässig ist, kann darauf Matching aufbauen.
 */

/** Ein Referenzwort mit seinem zugeordneten Phone-Abschnitt. */
export interface PhonemSegment {
  /** Das Wort aus dem Referenztext (Originalschreibweise). */
  word: string;
  /** Zeichenoffset des Wortes im Referenztext (für Hover/UI-Zuordnung). */
  wordStart?: number;
  /** Die zugeordneten IPA-Phones (in Zeitordnung). */
  phones: string[];
  /** Startindex in der Phone-Kette (inklusiv). */
  startPhoneIdx: number;
  /** Endindex in der Phone-Kette (exklusiv). */
  endPhoneIdx: number;
  /** Ähnlichkeit Wort-G2P ↔ Phone-Fenster (0..1). */
  confidence: number;
}

export interface PhonemAlignOptions {
  /** Max. Fenstergröße über der erwarteten Token-Länge eines Wortes. Default +6. */
  maxExtraTokens?: number;
  /** Wie viele erwartete Tokens fehlen dürfen (verschluckte Laute). Default 2. */
  minMissingTokens?: number;
}

// ── Gemeinsamer Lautklassen-Raum ────────────────────────────────────────────

/** Normalisiert einen Einzeltoken (IPA-Phone ODER G2P-Klassenname) auf die Klasse. */
function classToken(t: string): string | null {
  const x = t.trim().toLowerCase().replace(/[͡​]/g, '');
  if (!x) return null;
  switch (x) {
    // Vokale/Diphthonge
    case 'a': case 'aː': case 'ɑ': case 'ɑː': case 'A': return 'A';
    case 'e': case 'eː': case 'ɛ': case 'ɛː': case 'ə': case 'ɜ': case 'ɐ': case 'ᵊ': case 'E': return 'E';
    case 'æ': case 'ae': case 'AE': return 'AE';         // ä-lang im Sidecar; G2P nutzt E → ähnlich
    case 'i': case 'iː': case 'ɪ': case 'I': return 'I';
    case 'o': case 'oː': case 'ɔ': case 'O': return 'O';
    case 'u': case 'uː': case 'ʊ': case 'U': return 'U';
    case 'y': case 'yː': case 'ʏ': case 'Y': return 'Y';
    case 'ø': case 'øː': case 'œ': case 'OE': return 'OE';
    // Diphthonge: EIN Token (der Sidecar schreibt sie als ein Phone)
    case 'aɪ': case 'ay': case 'ei': case 'ai': return 'DIP';
    case 'aʊ': case 'au': return 'DIPA';
    case 'ɔʏ': case 'eu': case 'äu': return 'DIPO';
    // Plosive/Affrikaten
    case 'p': case 'b': case 'P': return 'P';
    case 't': case 'd': case 'T': return 'T';
    case 'k': case 'ɡ': case 'g': case 'q': case 'K': return 'K';
    // Frikative
    case 'f': case 'v': case 'ʋ': case 'ɸ': case 'β': case 'F': case 'V': return 'F';
    case 's': case 'z': case 'ʃ': case 'ʒ': case 'S': return 'S';
    case 'ts': case 'dz': case 't͡s': case 'TS': return 'TS';
    case 'tʃ': case 'dʒ': case 'TSH': return 'TS';
    case 'ç': case 'x': case 'χ': case 'CH': return 'K';  // ich-/ach-Laut → K-Klasse
    case 'h': case 'H': return null;                       // stumm (wie in KP)
    case 'j': case 'J': return 'I';                        // palataler Gleitlaut → I-Klasse
    // Nasale/Laterale/Vibranten
    case 'l': case 'ʎ': case 'ɫ': case 'L': return 'L';
    case 'm': case 'ɱ': case 'n': case 'ŋ': case 'ɲ': case 'n̩': case 'm̩': case 'N': return 'N';
    case 'r': case 'ʁ': case 'ɾ': case 'ʀ': case 'R': return 'R';
    default: return null;
  }
}

/** Zerlegt eine Tokenfolge in Klassen-Tokens (Diphthonge aufgespalten). */
function toClassTokens(tokens: string[]): string[] {
  const out: string[] = [];
  for (const t of tokens) {
    const c = classToken(t);
    if (!c) continue;
    if (c.includes(' ')) out.push(...c.split(' '));
    else out.push(c);
  }
  return out;
}

// ── G2P: Referenzwort → erwartete Klassen-Tokens (Deutsch, grob) ─────────────

/** Deutsche Rechtschreibung → Folge von Klassen-Tokens. Bewusst grob, aber stabil. */
export function wordToSoundTokens(word: string): string[] {
  let s = (word || '').toLowerCase()
    .replace(/ph/g, 'PH')          // PH → F-Klasse
    .replace(/sch/g, 'SCH')        // SCH → S-Klasse
    .replace(/tsch/g, 'TSH');      // TSCH → TS-Klasse

  const out: string[] = [];
  let i = 0;
  while (i < s.length) {
    if (s.startsWith('PH', i)) { out.push('F'); i += 2; continue; }
    if (s.startsWith('SCH', i)) { out.push('S'); i += 3; continue; }
    if (s.startsWith('TSH', i)) { out.push('TS'); i += 3; continue; }

    const two = s.slice(i, i + 2);
    if (/^(ai|ei|ay)$/.test(two)) { out.push('DIP'); i += 2; continue; }   // → aɪ (1 Token)
    if (/^(au|äu)$/.test(two)) { out.push('DIPA'); i += 2; continue; }     // → aʊ (1 Token)
    if (two === 'eu') { out.push('DIPO'); i += 2; continue; }               // → ɔʏ (1 Token)
    if (two === 'ie') { out.push('I'); i += 2; continue; }                  // langem I, ein Token
    if (two === 'ch') { out.push('K'); i += 2; continue; }                   // ich-/ach-Laut → K-Klasse

    const g = s[i];
    switch (g) {
      case 'a': out.push('A'); break;
      case 'e': out.push('E'); break;
      case 'i': out.push('I'); break;
      case 'o': out.push('O'); break;
      case 'u': out.push('U'); break;
      case 'ä': out.push('E'); break;    // ä → eh
      case 'ö': out.push('Y'); break;    // ≈ Y-Klasse (ɔø-Nähe, konsistent mit classToken)
      case 'ü': out.push('Y'); break;    // ü → y
      case 'ß': out.push('S'); break;
      case 'h': break;                   // stumm / Dehnungs-h
      case 'j': out.push('I'); break;    // [j] → I-Klasse (Konsistenz mit classToken)
      case 'c': out.push(/^(k|q)/.test(s.slice(i + 1, i + 2)) ? 'K' : 'S'); break;
      case 'p': case 'b': out.push('P'); break;
      case 't': case 'd': out.push('T'); break;
      case 'k': if (two === 'ck') break; // ck = einfaches K
      case 'g': case 'q': out.push(out.length && s[i + 1] === 'e' ? 'S' : 'K'); break; // soft g vor e → ʃ/ç-Nähe, sonst K
      case 'f': case 'v': case 'w': out.push('F'); break; // w → v → F
      case 's': out.push('S'); break;
      case 'z': out.push('TS'); break;                     // deutsches z → [ts]
      case 'l': out.push('L'); break;
      case 'm': case 'n': out.push('N'); break;
      case 'r': out.push('R'); break;
      default: break;                    // Zahlen etc. ignorieren
    }
    i++;
  }

  // "z" nach/before t/d-Graphemen wurde oben zu S; das ist ok (KP macht daraus
  // ebenfalls eine Klasse). Kein Dedup – Reihenfolge und Länge bleiben erhalten,
  // damit Wortlänge und Phonezahl korrelieren.
  return out;
}

/** Zerlegt den Referenztext in Wörter (Reihenfolge erhalten), mit Offset. */
export function tokenizeWords(text: string): { word: string; start: number }[] {
  const out: { word: string; start: number }[] = [];
  if (!text) return out;
  const re = /[A-Za-zÄÖÜäöüß]+(?:-[A-Za-zÄÖÜäöüß]+)*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push({ word: m[0], start: m.index });
  }
  return out;
}

/** Klassen, die artikulatorisch nah beieinander liegen (Substitution billiger). */
function similarClasses(a: string, b: string): boolean {
  if (a === b) return true;
  // Articulatorische Nähe: Vokale derselben Region (stumm) + überregionale Paare.
  const front = new Set(['E', 'I', 'Y', 'OE']);
  const back = new Set(['A', 'O', 'U']);
  if ((front.has(a) && front.has(b)) || (back.has(a) && back.has(b))) return true;
  // Stimmlos/stimmhaft ist im Deutschen kontextabhängig (Auslautverhärtung) →
  // Plosiv-/Frikativpaare derselben Artikulationsstelle gelten als ähnlich.
  // Vocalisierte/-reduzierte Endungen (-er → ɐ) und Rundungs-/Unrundungspaare.
  const pairs: [string, string][] = [
    ['S', 'TS'], ['L', 'R'], ['R', 'E'], ['U', 'Y'], ['AE', 'E'], ['OE', 'E'],
  ];
  return pairs.some(([x, y]) => (a === x && b === y) || (a === y && b === x));
}

// ── Positionsweise Ähnlichkeit (Kostenpfad) ───────────────────────────────────

/**
 * Positionweise Ähnlichkeit zweier Tokenfolgen. Match +2, ausgelassenes
 * erwartetes Token −1, überschüssiges beobachtetes Token −0.5. Normalisiert
 * auf 2·|expected|. Führendes Rauschen im Beobachtungsfenster wird stärker
 * abgezinst (−1 pro Token), damit kurze Wörter nicht durch fremde Phones
 * "gefüttert" werden.
 */
export function positionalSimilarity(expected: string[], observed: string[]): number {
  if (!expected.length || !observed.length) return 0;

  const m = expected.length, n = observed.length;
  // Führende/trailing Überschuss-Laute gehören wahrscheinlich zum Nachbarn →
  // teurer als innere Überschuss (Reduktion im Wortinneren ist normal).
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 1; i <= m; i++) dp[i][0] = dp[i - 1][0] - 0.6; // alles verschluckt
  for (let j = 1; j <= n; j++) dp[0][j] = dp[0][j - 1] - 1;   // führender Überschuss
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      // Ersetzung (Substitution): gleiche Klasse +2, ähnliche Klassen −0.5,
      // sonst −1. Günstiger als Lücken-Paarung → robust gegen einzelne Abweichungen.
      const sub = expected[i - 1] === observed[j - 1] ? dp[i - 1][j - 1] + 2 : dp[i - 1][j - 1] - (similarClasses(expected[i - 1], observed[j - 1]) ? 0.5 : 1);
      const gapE = dp[i - 1][j] - 0.6; // erwartetes Token verschluckt (Reduktion ist normal)
      // trailing Überschuss (alle erwarteten Tokens schon verbraucht) teurer:
      const gapO = dp[i][j - 1] - (i === m ? 0.8 : 0.35);
      dp[i][j] = Math.max(sub, gapE, gapO);
    }
  }
  let score = dp[m][n];
  // Anker-Bonus: Fensteranfang/-ende sollte zu Wortanfang/-ende passen.
  // Verhindert Boundary-Drift-Kaskaden über kurze Funktionswörter.
  if (similarClasses(expected[0], observed[0])) score += 1;
  if (similarClasses(expected[m - 1], observed[n - 1])) score += 1;
  return Math.max(0, Math.min(1, score / (2 * m + 2)));
}

// ── DP-Ausrichtung Wort → Phone-Fenster ───────────────────────────────────────

/**
 * Verteilt die Phone-Kette auf die Wörter des Referenztextes.
 *
 * dp[w][p] = bester Score, die ersten w Wörter über die ersten p (klassifizierten)
 * Phones zu verteilen; Wort w bekommt ein zusammenhängendes Fenster [k,p).
 */
export function alignPhonemesToWords(
  text: string,
  phones: string[],
  opts: PhonemAlignOptions = {},
): PhonemSegment[] {
  const words = tokenizeWords(text);
  if (words.length === 0 || !phones || phones.length === 0) return [];

  // Klassifizierte Phones mit Rückabbildung auf Originalindizes.
  const obsTokens: string[] = [];
  const obsIdx: number[] = [];
  for (let i = 0; i < phones.length; i++) {
    const c = classToken(phones[i]);
    if (!c) continue;
    // Diphthong-Klassen ("A I") belegen in der Phone-Kette EINE Position →
    // Rückabbildung zeigt auf dieselbe Originalposition.
    for (const part of c.split(' ')) { obsTokens.push(part); obsIdx.push(i); }
  }
  if (obsTokens.length === 0) return [];

  const maxExtra = opts.maxExtraTokens ?? 6;
  const minMissing = opts.minMissingTokens ?? 2;

  // Wort-Tokens vorrechnen.
  const expTokens = words.map((w) => wordToSoundTokens(w.word));

  const W = words.length, N = obsTokens.length;
  const NEG = -1e9;
  const dp: number[][] = Array.from({ length: W + 1 }, () => new Array(N + 1).fill(NEG));
  const back: number[][] = Array.from({ length: W + 1 }, () => new Array(N + 1).fill(-1));
  dp[0][0] = 0;

  // Führendes Rauschen vor dem ersten Wort erlauben (kleiner Abzug pro Token).
  for (let p = 1; p <= N; p++) {
    if (dp[0][p - 1] > NEG / 2) dp[0][p] = dp[0][p - 1] - 0.5;
  }

  // back-Codes: >= 0 = Fensterstart k für Wort w; -2 = Phone-Skip (dp[w][p-1]);
  // -3 = Wort-Skip (dp[w-1][p], Voxtral-Halluzination/Insertion).
  const SKIP_PHONES = -0.4; // pro nicht zugeordnetem Token
  const SKIP_WORD = -1.5;   // pro Wort ohne Fenster

  for (let w = 1; w <= W; w++) {
    const expLen = expTokens[w - 1].length;
    for (let p = 0; p <= N; p++) {
      if (expLen === 0 && dp[w - 1][p] > NEG / 2) {
        // Wort ohne Lautmuster (Zahl etc.) → Fenster darf leer bleiben.
        dp[w][p] = dp[w - 1][p]; back[w][p] = -3;
      }
      if (expLen > 0 && p >= Math.max(1, expLen - minMissing)) {
        for (let k = Math.max(0, p - (expLen + maxExtra)); k <= p - Math.max(1, expLen - minMissing); k++) {
          if (dp[w - 1][k] <= NEG / 2) continue;
          const score = dp[w - 1][k] + positionalSimilarity(expTokens[w - 1], obsTokens.slice(k, p));
          if (score > dp[w][p]) { dp[w][p] = score; back[w][p] = k; }
        }
      }
      // Phone-Run ohne Wort (Versprecher/Artefakt) → kleiner Abzug pro Token.
      if (dp[w][p - 1] > NEG / 2 && dp[w][p - 1] + SKIP_PHONES > dp[w][p]) {
        dp[w][p] = dp[w][p - 1] + SKIP_PHONES; back[w][p] = -2;
      }
    }
  }

  // Bester Endpunkt des letzten Wortes.
  let bestEnd = -1;
  for (let p = N; p >= 0; p--) {
    if (dp[W][p] > NEG / 2) { bestEnd = p; break; }
  }
  if (bestEnd < 0) return [];

  // Rückverfolgung.
  const segs: PhonemSegment[] = [];
  let w = W, curP = bestEnd;
  while (w >= 1 && curP >= 0) {
    const k = back[w][curP];
    if (k === -2) { curP--; continue; }        // Phone-Skip: gleiches Wort, p-1
    if (k === -3) { w--; continue; }           // Wort ohne Fenster → dp[w-1][p]
    if (k < 0) break;
    segs.push(buildSegment(words[w - 1].word, words[w - 1].start, phones, expTokens[w - 1], obsIdx, k, curP));
    curP = k; w--;
  }

  return segs.sort((a, b) => a.startPhoneIdx - b.startPhoneIdx);
}

function buildSegment(
  word: string,
  wordStart: number,
  phones: string[],
  expTokens: string[],
  obsIdx: number[],
  kStart: number,
  kEnd: number,
): PhonemSegment {
  const startPhone = obsIdx[kStart];
  // Exklusivgrenze in Originalindizes: die nächste Position nach dem letzten
  // Token des Fensters.
  let endPhone = phones.length;
  for (let i = kEnd; i < obsIdx.length; i++) {
    if (obsIdx[i] > startPhone) { endPhone = obsIdx[i]; break; }
  }
  const windowPhones = phones.slice(startPhone, endPhone);
  return {
    word,
    wordStart,
    phones: windowPhones,
    startPhoneIdx: startPhone,
    endPhoneIdx: endPhone,
    confidence: positionalSimilarity(expTokens, obsTokensSlice(phones, startPhone, endPhone)),
  };
}

/** Klassen-Tokens eines Original-Phone-Fensters [start,end). */
function obsTokensSlice(phones: string[], start: number, end: number): string[] {
  const out: string[] = [];
  for (let i = start; i < end && i < phones.length; i++) {
    const c = classToken(phones[i]);
    if (!c) continue;
    if (c.includes(' ')) out.push(...c.split(' '));
    else out.push(c);
  }
  return out;
}

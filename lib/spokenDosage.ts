/**
 * Medikationsschema-Rettungsnetz über die Phone-Kette.
 *
 * Hintergrund: Ärzte diktieren Dosierschemata ziffernweise („eins null null",
 * „einhalb null null", „eins eins eins"). Das STT macht daraus je nach Modell
 * „1,00" oder „100", „,500" oder „1,500", „111". Aus dem Text allein ist das
 * nicht von echten Dezimalzahlen zu unterscheiden – akustisch schon: Es fehlt
 * das gesprochene „komma".
 *
 * Diese Prüfung sucht in der Phone-Kette nach drei aufeinanderfolgenden
 * Slot-Wörtern (0–9 bzw. halb/einhalb), formatiert sie als „x-y-z" und
 * überträgt sie – nur im Abschnitt „Medikation" – auf die Textliste.
 *
 * Wichtig: Kein globaler Abgleich. Außerhalb einer Medikationsliste wird
 * nichts verändert; dort könnte „100" eine echte Laborzahl sein.
 */

import { wordToIpaVariants } from './germanG2p';
import { phoneChain, sequenceCost } from './spokenPunctuation';
import { phoneSubstitutionCost, preparePhones } from './ipaAlignment';

/** Maximal erlaubte Alignment-Kosten pro Phone für ein einzelnes Slot-Wort. */
export const SPOKEN_DOSAGE_MAX_SLOT_COST = 0.3;
/** Maximal erlaubte durchschnittliche Kosten über alle drei Slots. */
export const SPOKEN_DOSAGE_MAX_COST = 0.1;

export type DosageSlot = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '1/2';

interface SlotPattern {
  slot: DosageSlot;
  variants: string[][];
}

const SLOT_WORDS: Array<{ slot: DosageSlot; words: string[] }> = [
  { slot: '0', words: ['null'] },
  { slot: '1', words: ['eins', 'ein'] },
  { slot: '2', words: ['zwei'] },
  { slot: '3', words: ['drei'] },
  { slot: '4', words: ['vier'] },
  { slot: '5', words: ['fünf'] },
  { slot: '6', words: ['sechs'] },
  { slot: '7', words: ['sieben'] },
  { slot: '8', words: ['acht'] },
  { slot: '9', words: ['neun'] },
  { slot: '1/2', words: ['einhalb', 'halb', 'halbe'] },
];

const SLOT_PATTERNS: SlotPattern[] = SLOT_WORDS.map(({ slot, words }) => ({
  slot,
  variants: words
    .flatMap((word) => wordToIpaVariants(word))
    .map((v) => preparePhones(v))
    .filter((v) => v.length > 0),
}));

export interface SpokenDosageOccurrence {
  /** Startindex in der gefilterten Phone-Kette. */
  start: number;
  /** Endindex (exklusiv) in der gefilterten Phone-Kette. */
  end: number;
  /** Die drei erkannten Slots. */
  slots: [DosageSlot, DosageSlot, DosageSlot];
  /** Formatierter Schemawert, z. B. „1-0-0". */
  formatted: string;
  cost: number;
}

interface SlotMatch {
  slot: DosageSlot;
  end: number;
  cost: number;
}

function matchSlotAt(chain: string[], index: number): SlotMatch[] {
  const matches: SlotMatch[] = [];
  for (const pattern of SLOT_PATTERNS) {
    let bestForSlot: SlotMatch | null = null;
    for (const variant of pattern.variants) {
      // Billiger Vorfilter: Passt das Start-Phone nicht einmal grob, kann das
      // Slot-Wort hier nicht beginnen. Hält lange Diktate schnell.
      if (phoneSubstitutionCost(variant[0], chain[index]) > 0.35) continue;
      // Das CTC-Modell verschluckt oder verschmilzt gelegentlich ein Phone
      // („eins“ → /aɪ n/). Deshalb dürfen Varianten +1 wie -1 Phone belegen;
      // die Gesamtkosten-Schwelle bleibt trotzdem eng.
      for (const delta of [-1, 0, 1]) {
        const length = variant.length + delta;
        if (length < 2 || index + length > chain.length) continue;
        const slice = chain.slice(index, index + length);
        const cost = sequenceCost(variant, slice) / Math.max(variant.length, length);
        if (cost > SPOKEN_DOSAGE_MAX_SLOT_COST) continue;
        if (
          !bestForSlot ||
          cost < bestForSlot.cost ||
          (cost === bestForSlot.cost && length > bestForSlot.end - index)
        ) {
          bestForSlot = { slot: pattern.slot, end: index + length, cost };
        }
      }
    }
    if (bestForSlot) matches.push(bestForSlot);
  }
  return matches;
}

interface SequenceMatch {
  end: number;
  slots: [DosageSlot, DosageSlot, DosageSlot];
  cost: number;
}

function formatSlots(slots: [DosageSlot, DosageSlot, DosageSlot]): string {
  return slots.join('-');
}

function matchDosageAt(
  chain: string[],
  start: number,
  slotCache: Map<number, SlotMatch[]>,
): SequenceMatch | null {
  let best: SequenceMatch | null = null;
  const slotsAt = (index: number): SlotMatch[] => {
    let cached = slotCache.get(index);
    if (!cached) {
      cached = matchSlotAt(chain, index);
      slotCache.set(index, cached);
    }
    return cached;
  };

  const search = (index: number, depth: number, slots: DosageSlot[], cost: number): void => {
    if (depth === 3) {
      // Auch die Gesamtkosten begrenzen – drei mittelmäßige Treffer sind kein
      // Dosierschema.
      if (cost / 3 > SPOKEN_DOSAGE_MAX_COST) return;
      // Bei gleichen Kosten gewinnt die weitere Auflösung: „einhalb null null"
      // ist EIN Slot (1/2), nicht die Folge 1 + 1/2.
      const candidate: SequenceMatch = {
        end: index,
        slots: slots as [DosageSlot, DosageSlot, DosageSlot],
        cost,
      };
      if (
        !best ||
        candidate.cost < best.cost ||
        (candidate.cost === best.cost && candidate.end > best.end)
      ) {
        best = candidate;
      }
      return;
    }

    for (const match of slotsAt(index)) {
      search(match.end, depth + 1, [...slots, match.slot], cost + match.cost);
    }
  };

  search(start, 0, [], 0);
  return best;
}

/** Sucht alle gesprochenen 3-Slot-Dosierschemata in der Phone-Kette. */
export function findSpokenDosageOccurrences(phones: string[]): SpokenDosageOccurrence[] {
  const chain = phoneChain(phones);
  if (chain.length < 6) return [];

  // Alle Startpositionen prüfen und die günstigsten, überlappungsfreien
  // Treffer behalten. Ein früher, leicht verschobener Treffer (z. B. ein
  // Phone aus dem Nachbarwort) darf den exakten Treffer nicht verdecken.
  const slotCache = new Map<number, SlotMatch[]>();
  const all: SpokenDosageOccurrence[] = [];
  for (let start = 0; start + 4 <= chain.length; start += 1) {
    const match = matchDosageAt(chain, start, slotCache);
    if (!match) continue;
    all.push({
      start,
      end: match.end,
      slots: match.slots,
      formatted: formatSlots(match.slots),
      cost: match.cost,
    });
  }

  all.sort((a, b) => a.cost - b.cost || a.start - b.start);

  const selected: SpokenDosageOccurrence[] = [];
  for (const candidate of all) {
    const overlaps = selected.some(
      (chosen) => candidate.start < chosen.end && chosen.start < candidate.end,
    );
    if (!overlaps) selected.push(candidate);
  }
  return selected.sort((a, b) => a.start - b.start);
}

// ────────────────────────────────────────────────────────────────────────────
// Textseite: nur im Abschnitt „Medikation"
// ────────────────────────────────────────────────────────────────────────────

interface SectionRange {
  start: number;
  end: number;
}

/** „Medikation …:" – auch mitten in einer Zeile (STT liefert oft Fließtext). */
const MEDICATION_HEADING = /\bMedikation\b[^:\n]{0,60}:\s*/gi;
/** Nächste zeilenbasierte Überschrift beendet den Abschnitt. */
const NEXT_LINE_HEADING = /\n\s*[\p{L}][\p{L}\p{N}\s()\/&.-]{1,60}:\s*(?:\n|$)/u;

/** Textbereiche nach einer „Medikation"-Überschrift bis zur nächsten Überschrift. */
function findMedicationSections(text: string): SectionRange[] {
  const sections: SectionRange[] = [];
  MEDICATION_HEADING.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = MEDICATION_HEADING.exec(text)) !== null) {
    const start = match.index + match[0].length;
    const rest = text.slice(start);
    const nextHeading = rest.match(NEXT_LINE_HEADING);
    const end = nextHeading && nextHeading.index !== undefined ? start + nextHeading.index : text.length;
    sections.push({ start, end });
  }
  return sections;
}

/** Bereits korrektes Schema, z. B. „1-0-0" oder „1/2-0-0". */
const SCHEME_TOKEN = /^\d{1,2}(?:\/\d{1,2})?-\d{1,2}-\d{1,2}$/;
/** Typische STT-Verfälschungen der ziffernweisen Nennung. */
const CORRUPT_TOKEN = /^(?:,\d{2,3}|\d{1,2}[.,]\d{2,3}|\d{3})$/;
/** Stärke-/Einheitentoken, nach dem das Schema steht (auch angehängt: „1000IE"). */
const DOSE_UNIT_END = /(?:mg|ml|µg|mcg|IE|I\.?E\.?|Tropfen|Tabletten?|Kapseln?|St(?:ück)?|Sprühstöße?|Hübe?)$/i;

interface SchemeCandidate {
  text: string;
  start: number;
  end: number;
  corrupt: boolean;
}

/**
 * Findet Schema-Kandidaten: im Medikationsabschnitt unabhängig vom Kontext,
 * außerhalb davon nur direkt nach einer Dosis-Einheit (mg, IE, Tropfen …).
 * Die Einheiten-Regel trägt den Online-Pfad, wo der Abschnittstitel often in
 * einem früheren Chunk steckt.
 */
function findSchemeCandidates(text: string): SchemeCandidate[] {
  const sections = findMedicationSections(text);
  const ranges: SectionRange[] = sections.length > 0 ? sections : [{ start: 0, end: text.length }];

  const candidates: SchemeCandidate[] = [];
  for (const section of ranges) {
    const inSection = sections.length > 0;
    const body = text.slice(section.start, section.end);
    const tokenRe = /[^\s;]+/g;
    let prevToken = '';
    let match: RegExpExecArray | null;
    while ((match = tokenRe.exec(body)) !== null) {
      const raw = match[0];
      const token = raw.replace(/[.,;:]+$/, '');
      if (!token) {
        prevToken = raw;
        continue;
      }

      const afterUnit = DOSE_UNIT_END.test(prevToken);
      const isScheme = SCHEME_TOKEN.test(token) && (inSection || afterUnit);
      // Verfälschte Zahlen nur direkt nach einer Einheit – sonst würde z. B.
      // „12.000 IE“ als Dosis-Kandidat zählen.
      const isCorrupt = !isScheme && CORRUPT_TOKEN.test(token) && afterUnit;
      if (isScheme || isCorrupt) {
        const start = section.start + match.index;
        candidates.push({ text: token, start, end: start + token.length, corrupt: isCorrupt });
      }
      prevToken = token;
    }
  }
  return candidates;
}

export type SpokenDosageSkipReason =
  | 'leerer Text'
  | 'keine gesprochenen Dosierschemata in der Phone-Kette'
  | 'keine Schema-Kandidaten im Text'
  | 'Anzahl gesprochener Schemata weicht von der Textliste ab'
  | 'Modus detect';

export interface SpokenDosageRescue {
  text: string;
  /** Anzahl der umgeschriebenen Textstellen. */
  replaced: number;
  /** Anzahl der in der Phone-Kette gefundenen Dosierschemata. */
  occurrences: number;
  skipped?: SpokenDosageSkipReason;
  /** Diagnose: die erkannten Schemata in Reihenfolge. */
  formatted?: string[];
  /** Diagnose: Anzahl der Schema-Kandidaten im Text. */
  candidates?: number;
}

/**
 * Schreibt verfälschte Dosierschemata im Abschnitt „Medikation" in die
 * akustisch gesprochene Form „x-y-z" um.
 *
 * Bewusst konservativ: Die Zuordnung erfolgt nur, wenn die Anzahl der
 * gesprochenen 3-Slot-Schemata exakt der Anzahl der Schema-Kandidaten in den
 * Medikationszeilen entspricht. Sonst bleibt der Text unverändert.
 */
export function rescueSpokenDosages(text: string, phones: string[]): SpokenDosageRescue {
  if (!text || !text.trim()) return { text, replaced: 0, occurrences: 0, skipped: 'leerer Text' };

  const candidates = findSchemeCandidates(text);
  if (candidates.length === 0) {
    return {
      text,
      replaced: 0,
      occurrences: 0,
      skipped: 'keine Schema-Kandidaten im Text',
    };
  }

  const occurrences = findSpokenDosageOccurrences(phones);
  if (occurrences.length === 0) {
    return {
      text,
      replaced: 0,
      occurrences: 0,
      candidates: candidates.length,
      skipped: 'keine gesprochenen Dosierschemata in der Phone-Kette',
    };
  }

  if (occurrences.length !== candidates.length) {
    return {
      text,
      replaced: 0,
      occurrences: occurrences.length,
      candidates: candidates.length,
      formatted: occurrences.map((o) => o.formatted),
      skipped: 'Anzahl gesprochener Schemata weicht von der Textliste ab',
    };
  }

  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const replacement = occurrences[i].formatted;
    if (candidate.text !== replacement) {
      edits.push({ start: candidate.start, end: candidate.end, replacement });
    }
  }

  let result = text;
  for (const edit of edits.sort((a, b) => b.start - a.start)) {
    result = `${result.slice(0, edit.start)}${edit.replacement}${result.slice(edit.end)}`;
  }

  return {
    text: result,
    replaced: edits.length,
    occurrences: occurrences.length,
    candidates: candidates.length,
    formatted: occurrences.map((o) => o.formatted),
  };
}

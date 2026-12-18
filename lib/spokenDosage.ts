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
import {
  getPhoneFeatures,
  phoneIndelCost,
  phoneSubstitutionCost,
  preparePhones,
} from './ipaAlignment';

/** Platzhalter für ein Phone, das der Sidecar nicht kennt (z. B. „??"). */
const WILDCARD_PHONE = '?';
/** Tokens, die der Sidecar an Wortgrenzen/Pausen liefert – keine Phone. */
const BOUNDARY_TOKEN = /^(<[^>]+>|\||_|sp|sil|·|#|\.)$/i;

/**
 * Phone-Kette wie `phoneChain`, aber unbekannte Sidecar-Tokens (``??``)
 * bleiben als Platzhalter erhalten. Sie entstehen im CTC-Modell bei seltenen
 * Vokalen („null" → `n ?? l`) und dürfen das Slot-Wort nicht verkürzen.
 */
function buildDosageChain(phones: string[]): string[] {
  const chain: string[] = [];
  for (const raw of phones) {
    const token = (raw || '').trim();
    if (!token || BOUNDARY_TOKEN.test(token)) continue;
    const prepared = preparePhones([token]);
    for (const phone of prepared) {
      if (getPhoneFeatures(phone).category !== 'other') chain.push(phone);
      else chain.push(WILDCARD_PHONE);
    }
    if (prepared.length === 0) chain.push(WILDCARD_PHONE);
  }
  return chain;
}

const substCostCache = new Map<string, number>();
const indelCostCache = new Map<string, number>();

/**
 * Wie `sequenceCost`, behandelt aber Platzhalter-Phone als Joker: Ein `?`
 * passt auf jedes Referenz-Phone (und umgekehrt) zu Kosten 0.
 *
 * Die Phonem-Kosten werden zwischengespeichert: `phoneSubstitutionCost`
 * normalisiert und schlägt Merkmale nach – bei langen Offline-Ketten
 * (mehrere Tausend Phone) sonst der dominante Anteil der Laufzeit.
 */
function sequenceCostWithWildcard(reference: string[], observed: string[]): number {
  const subst = (a: string, b: string): number => {
    if (a === WILDCARD_PHONE || b === WILDCARD_PHONE) return 0;
    const key = `${a}\u0000${b}`;
    let cost = substCostCache.get(key);
    if (cost === undefined) {
      cost = phoneSubstitutionCost(a, b);
      substCostCache.set(key, cost);
    }
    return cost;
  };
  const indel = (p: string): number => {
    if (p === WILDCARD_PHONE) return 0;
    let cost = indelCostCache.get(p);
    if (cost === undefined) {
      cost = phoneIndelCost(p);
      indelCostCache.set(p, cost);
    }
    return cost;
  };

  let prev = new Array<number>(observed.length + 1).fill(0);
  for (let j = 1; j <= observed.length; j++) {
    prev[j] = prev[j - 1] + indel(observed[j - 1]);
  }
  for (let i = 1; i <= reference.length; i++) {
    const cur = new Array<number>(observed.length + 1).fill(0);
    cur[0] = prev[0] + indel(reference[i - 1]);
    for (let j = 1; j <= observed.length; j++) {
      const substitute = prev[j - 1] + subst(reference[i - 1], observed[j - 1]);
      const del = prev[j] + indel(reference[i - 1]);
      const ins = cur[j - 1] + indel(observed[j - 1]);
      cur[j] = Math.min(substitute, del, ins);
    }
    prev = cur;
  }
  return prev[observed.length];
}

/** Maximal erlaubte Alignment-Kosten pro Phone für ein einzelnes Slot-Wort. */
export const SPOKEN_DOSAGE_MAX_SLOT_COST = 0.3;
/** Maximal erlaubte durchschnittliche Kosten über alle drei Slots. */
export const SPOKEN_DOSAGE_MAX_COST = 0.1;

export type DosageSlot = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '1/2';
/** Drei aus der erkannten Zahl ableitbare Slots (z. B. „111" → 1-1-1). */
export type DosageHint = [DosageSlot, DosageSlot, DosageSlot];

const VALID_SLOTS = new Set<string>(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '1/2']);

interface SlotVariant {
  slot: DosageSlot;
  phones: string[];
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

const SLOT_VARIANTS: SlotVariant[] = SLOT_WORDS.flatMap(({ slot, words }) =>
  words
    .flatMap((word) => wordToIpaVariants(word))
    .map((v) => preparePhones(v))
    .filter((v) => v.length > 0)
    .map((phones) => ({ slot, phones })),
);

/** Start-Phone-Kompatibilität je beobachtetem Phone (Kette ist meist klein). */
const startCompatCache = new Map<string, SlotVariant[]>();

function compatibleVariants(phone: string): SlotVariant[] {
  const cached = startCompatCache.get(phone);
  if (cached) return cached;
  const list =
    phone === WILDCARD_PHONE
      ? SLOT_VARIANTS
      : SLOT_VARIANTS.filter((v) => phoneSubstitutionCost(v.phones[0], phone) <= 0.35);
  startCompatCache.set(phone, list);
  return list;
}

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
  /** Je Slot: true, wenn dessen Phone-Ausschnitt einen Joker (`?`) enthält. */
  slotWildcards: [boolean, boolean, boolean];
}

interface SlotMatch {
  slot: DosageSlot;
  end: number;
  cost: number;
  wildcard: boolean;
}

function matchSlotAt(chain: string[], index: number): SlotMatch[] {
  // Pro Slot und Länge den günstigsten Treffer behalten. Nur EINEN Treffer
  // pro Slot zu behalten wäre falsch: „eins“ (aɪ n t s) und „ein“ (aɪ n)
  // beginnen beide bei /aɪ n/; je nach Folgeslot passt die kürzere oder die
  // längere Variante („eins eins null“ → 1-1-0, nicht 1-1-2).
  const best = new Map<string, SlotMatch>();
  for (const variant of compatibleVariants(chain[index])) {
    // Das CTC-Modell verschluckt oder verschmilzt gelegentlich ein Phone
    // („eins“ → /aɪ n/). Deshalb dürfen Varianten +1 wie -1 Phone belegen;
    // die Gesamtkosten-Schwelle bleibt trotzdem eng.
    for (const delta of [-1, 0, 1]) {
      const length = variant.phones.length + delta;
      if (length < 2 || index + length > chain.length) continue;
      const slice = chain.slice(index, index + length);
      const cost =
        sequenceCostWithWildcard(variant.phones, slice) / Math.max(variant.phones.length, length);
      if (cost > SPOKEN_DOSAGE_MAX_SLOT_COST) continue;
      const end = index + length;
      const key = `${variant.slot}|${end}`;
      const known = best.get(key);
      if (!known || cost < known.cost) {
        best.set(key, { slot: variant.slot, end, cost, wildcard: slice.includes(WILDCARD_PHONE) });
      }
    }
  }
  return [...best.values()];
}

interface SequenceMatch {
  end: number;
  slots: [DosageSlot, DosageSlot, DosageSlot];
  cost: number;
  slotWildcards: [boolean, boolean, boolean];
}

function formatSlots(slots: [DosageSlot, DosageSlot, DosageSlot]): string {
  return slots.join('-');
}

function matchDosageAt(
  chain: string[],
  start: number,
  slotCache: Map<number, SlotMatch[]>,
  hint: DosageHint | null = null,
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

  const search = (
    index: number,
    depth: number,
    slots: DosageSlot[],
    cost: number,
    wildcards: boolean[],
  ): void => {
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
        slotWildcards: wildcards as [boolean, boolean, boolean],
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

    const requiredSlot = hint?.[depth];
    for (const match of slotsAt(index)) {
      if (requiredSlot && match.slot !== requiredSlot) continue;
      const nextCost = cost + match.cost;
      // Restkosten sind nie negativ – lohnt sich das Ziel nicht mehr, abbrechen.
      if (nextCost > 3 * SPOKEN_DOSAGE_MAX_COST) continue;
      search(match.end, depth + 1, [...slots, match.slot], nextCost, [...wildcards, match.wildcard]);
    }
  };

  search(start, 0, [], 0, []);
  return best;
}

/** Sucht alle gesprochenen 3-Slot-Dosierschemata in der Phone-Kette. */
export function findSpokenDosageOccurrences(phones: string[]): SpokenDosageOccurrence[] {
  const chain = buildDosageChain(phones);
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
      slotWildcards: match.slotWildcards,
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

/**
 * Sucht für einen vorhandenen Treffer einen Ersatz, dessen drei Slots exakt
 * dem Hinweis aus der erkannten Zahl entsprechen. Nötig, weil Joker (`?`)
 * jede Slot-Belegung zu Kosten 0 erlauben – `aɪ n s aɪ n s ? ? ?` wurde
 * sonst als `1-1-0` („null" auf drei Joker) gelesen, obwohl die erkannte
 * Zahl `111` auf `1-1-1` zeigt.
 */
function rematchWithHint(
  chain: string[],
  occurrence: SpokenDosageOccurrence,
  hint: DosageHint,
  minStart: number,
  maxEnd: number,
): SpokenDosageOccurrence | null {
  const slotCache = new Map<number, SlotMatch[]>();
  const from = Math.max(minStart, occurrence.start - 2);
  const to = Math.min(occurrence.end + 2, chain.length - 4, maxEnd);
  let best: SpokenDosageOccurrence | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let start = from; start <= to; start += 1) {
    const match = matchDosageAt(chain, start, slotCache, hint);
    if (!match || match.end > maxEnd) continue;
    const distance = Math.abs(start - occurrence.start);
    if (
      !best ||
      match.cost < best.cost ||
      (match.cost === best.cost && distance < bestDistance)
    ) {
      best = {
        start,
        end: match.end,
        slots: match.slots,
        formatted: formatSlots(match.slots),
        cost: match.cost,
        slotWildcards: match.slotWildcards,
      };
      bestDistance = distance;
    }
  }
  return best;
}

// ────────────────────────────────────────────────────────────────────────────
// Textseite: nur im Abschnitt „Medikation"
// ────────────────────────────────────────────────────────────────────────────

interface SectionRange {
  start: number;
  end: number;
}

/**
 * „Medikation …:" – auch mitten in einer Zeile (STT liefert oft Fließtext).
 * Online steht statt des Doppelpunkts oft noch das Kontrollwort „Doppelpunkt",
 * weil die Ersetzung erst im Browser passiert.
 */
const MEDICATION_HEADING = /\bMedikation\b(?:\s+Doppelpunkt\b|[^:\n]{0,60}:)\s*/gi;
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
  /** Slots aus der erkannten Zahl; null, wenn die Zahl mehrdeutig ist. */
  hint: DosageHint | null;
}

/**
 * Leitet aus einer erkannten Zahl die drei Slot-Ziffern ab, soweit sie
 * eindeutig sind: `111` → `1-1-1`, `100` → `1-0-0`, `1,00` → `1-0-0`.
 * Bewusst mehrdeutig (null) bleiben z. B. `1,500`/`,500` (kann je nach Diktat
 * `1/2-0-0` oder `1-0-0` meinen) und `12.000`.
 */
function deriveDosageHint(token: string): DosageHint | null {
  if (SCHEME_TOKEN.test(token)) {
    const parts = token.split('-');
    if (parts.length === 3 && parts.every((p) => VALID_SLOTS.has(p))) {
      return parts as DosageHint;
    }
    return null;
  }
  // Dreistellige STT-Zahl, z. B. „111" oder „100".
  if (/^\d{3}$/.test(token)) {
    const digits = token.split('');
    if (digits.every((d) => VALID_SLOTS.has(d))) return digits as DosageHint;
  }
  // „1,00" → Ziffern 1,0,0 (das Komma stammt vom STT).
  const comma = /^(\d),(\d{2})$/.exec(token);
  if (comma) {
    const digits = `${comma[1]}${comma[2]}`.split('');
    if (digits.every((d) => VALID_SLOTS.has(d))) return digits as DosageHint;
  }
  return null;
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
      // Unsichtbare Zeichen (Zero-Width, Soft-Hyphen) entfernen und
      // Satzzeichen am Rand abschneiden – sonst scheitert der Token-Vergleich
      // an „100\u200B“. Führende Kommas bleiben: „,500“ ist eine STT-Form.
      const cleaned = raw.replace(/[\u200B-\u200D\uFEFF\u00AD]/g, '');
      const token = cleaned.replace(/[^\p{L}\p{N}]+$/u, '');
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
        candidates.push({
          text: token,
          start,
          end: start + token.length,
          corrupt: isCorrupt,
          hint: deriveDosageHint(token),
        });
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
  | 'erkannte Zahl widerspricht Joker-Slot im gesprochenen Schema'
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
      candidates: 0,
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

  // Joker (`?`) lassen jede Slot-Belegung zu Kosten 0 zu. Steht im Text eine
  // erkannte Zahl (z. B. „111"), widerspricht ein joker-basierter Slot
  // (z. B. „0" aus drei `?`) dieser Zahl: Dann den Treffer mit Hinweis neu
  // auflösen; scheitert das, lieber gar nicht umschreiben als falsch.
  let chain: string[] | null = null;
  const resolved = occurrences.slice();
  for (let i = 0; i < candidates.length; i += 1) {
    const hint = candidates[i].hint;
    const occurrence = occurrences[i];
    if (!hint || occurrence.formatted === formatSlots(hint)) continue;
    const wildcardConflict = hint.some(
      (slot, d) => occurrence.slots[d] !== slot && occurrence.slotWildcards[d],
    );
    if (!wildcardConflict) {
      // Ohne Joker ist die Akustik eindeutig und gewinnt (STT-Zahl kann falsch sein).
      continue;
    }
    chain ??= buildDosageChain(phones);
    const minStart = i > 0 ? resolved[i - 1].end : 0;
    const maxEnd =
      i + 1 < occurrences.length ? occurrences[i + 1].start : chain.length;
    const rematch = rematchWithHint(chain, occurrence, hint, minStart, maxEnd);
    if (!rematch) {
      return {
        text,
        replaced: 0,
        occurrences: occurrences.length,
        candidates: candidates.length,
        formatted: occurrences.map((o) => o.formatted),
        skipped: 'erkannte Zahl widerspricht Joker-Slot im gesprochenen Schema',
      };
    }
    resolved[i] = rematch;
  }

  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i];
    const replacement = resolved[i].formatted;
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
    formatted: resolved.map((o) => o.formatted),
  };
}

/**
 * Optionale Sätze für Vorlagen — das „Checklisten“-Konzept.
 *
 * **Idee.** Eine Vorlage kann neben Pflicht-Eingabefeldern (`[name]`) auch
 * *optionale Sätze* definieren. Jeder Satz hängt an einem **Schlagwort**, das der
 * Arzt sagt, wenn er den Satz im Befund haben will. Die Karte in der
 * Werkzeugleiste zeigt die Schlagwörter als Liste zum Abhaken; das Ergebnis
 * enthält genau die angesagten Sätze.
 *
 *     Vorlage Anamnese
 *     ☐ Trauma              Arzt: „Trauma“              → Satz wird aufgenommen
 *     ☐ Keine Allergien     Arzt: „Keine Allergien“     → „Allergien werden verneint.“
 *
 * **Warum das Schlagwort explizit ist.** Ein früherer Versuch (`{{ … }}`) hat
 * versucht, den Auslöser aus dem Satz zu *erraten* („markantes Wort“). Das war
 * unzuverlässig und ließ sich nicht steuern. Hier ist das Schlagwort eine
 * **Angabe des Autors** — deshalb ist die Zuordnung deterministisch, ohne LLM,
 * und die Checkliste zeigt exakt, was der Autor geschrieben hat.
 *
 * **Eine Variante pro Auslöser.** Verneinungen brauchen einen anderen Satz als
 * die Bejahung („Allergien“ → „… berichtet über Allergien.“, aber „keine
 * Allergien“ → „Allergien werden verneint.“). Dafür trägt ein Eintrag neben dem
 * Standardsatz beliebig viele **Varianten** mit eigenem Auslösewort.
 *
 * **Die Verneinung wird markiert, nicht geraten.** Eine Variante kann als
 * *Verneinung* gekennzeichnet werden (`negated`; im Editor eine Checkbox). Nur
 * diese Angabe des Autors erzeugt das ✗ in der Checkliste und den Zusatz `(kein)`
 * vor dem Schlagwort — es wird nichts aus dem Wortlaut abgeleitet. Eine
 * markierte Verneinung darf **ohne Satz** stehen; dann ist sie eine reine
 * Markierung („kein Trauma“ → ✗, ohne Text im Befund).
 *
 * **Anzeige-Schlagwort ≠ Varianten-Auslöser.** In der Checkliste steht nur
 * `keyword`; Varianten sind zusätzliche Sprechweisen desselben Punktes. Ihr
 * Auslöser wird ohne das Schlagwort und klein in Klammern gezeigt
 * („Schmerzen Unterleib“ → `Schmerzen (unterleib)`), weil er das ist, was der
 * Arzt tatsächlich gesagt hat.
 *
 * Reine Zustands-/Textlogik ohne React, DB oder DOM — dadurch testbar. Die
 * Schlagwort-Erkennung nutzt dieselbe Toleranz wie die Feldnamen-Zuordnung
 * (`lib/wordSimilarity.ts`), damit ein verhörtes Wort den Satz trotzdem trifft.
 */

import { isSimilarWord, normalizeWord } from '@/lib/wordSimilarity';

/** Ein zusätzlicher Auslöser eines optionalen Satzes mit eigenem Wortlaut. */
export interface OptionalSentenceVariant {
  /** Gesprochenes Auslösewort (z. B. „keine Allergien“). */
  match: string;
  /**
   * Satz, der bei dieser Ansage eingesetzt wird. Bei einer markierten
   * Verneinung darf er leer bleiben — dann wird nur ✗ angezeigt.
   */
  sentence: string;
  /**
   * Verneinung dieses Punktes („kein Trauma“). Wird vom Autor im Editor
   * gesetzt und **nie** aus dem Wortlaut abgeleitet. Höchstens eine Variante
   * je Eintrag trägt die Markierung (siehe {@link sanitizeOptionalSentences}).
   */
  negated?: boolean;
}

/** Ein optionaler Satz: Schlagwort (Anzeige + Auslöser) und Wortlaut. */
export interface OptionalSentence {
  /** Schlagwort in der Checkliste und Auslöser des Standardsatzes. */
  keyword: string;
  /** Satz, der bei Ansage von `keyword` eingesetzt wird. */
  sentence: string;
  /** Weitere Auslöser (z. B. Verneinungen) mit eigenem Satz. */
  variants?: OptionalSentenceVariant[];
}

/** Ein Auslöser mit dem Satz, der bei ihm eingesetzt wird. */
interface Trigger {
  match: string;
  sentence: string;
  /** `true`, wenn der Auslöser als Verneinung markiert ist. */
  negated: boolean;
  /** Nummer der Variante (1-basiert); fehlt beim Schlagwort selbst. */
  variantNumber?: number;
}

/**
 * Rang eines Auslösers für die Trefferwahl — kleiner ist spezifischer.
 *
 * Reihenfolge der Kriterien:
 * 1. **Wortzahl** absteigend: „keine Allergien“ schlägt „Allergien“.
 * 2. **Trefferqualität** absteigend: ein *exakter* Treffer schlägt einen über
 *    Wortstamm/Verhörer. Das ist das entscheidende Kriterium.
 * 3. **Zeichenlänge** absteigend (bei gleicher Qualität).
 * 4. **Listenposition** aufsteigend (bei echtem Gleichstand).
 *
 * Punkt 2 schließt eine Mehrdeutigkeit durch **Beugung**: „Schmerz“ ist Präfix
 * von „schmerzen“, also passen beide Auslöser auf die Ansage „Schmerzen“ — und
 * umgekehrt. Eine Regel „der längere gewinnt“ wäre falsch: Bei der Ansage
 * „Schmerz“ gewänne dann „Schmerzen“, obwohl genau „Schmerz“ gesagt wurde.
 * Entscheidend ist, wer **exakt** passt — deshalb die Qualität.
 */
function triggerRank(
  trigger: Trigger,
  order: number,
  quality: number,
): [number, number, number, number] {
  const wordCount = trigger.match.split(/\s+/).filter(Boolean).length;
  return [-wordCount, -quality, -trigger.match.length, order];
}

/** Vergleicht zwei Ränge; negativ = `a` ist spezifischer. */
function compareTriggerRank(
  a: [number, number, number, number],
  b: [number, number, number, number],
): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2] || a[3] - b[3];
}

/**
 * Wörter, die **zwischen** den Teilen eines Auslösers stehen dürfen
 * („keine, und Allergien“).
 *
 * Der Grund für diese enge Liste: Ohne Grenze band sich „kein“ aus
 * „kein **Trauma**, keine Allergien, **Belastungsschmerz**“ an
 * „Belastungsschmerz“ — der Auslöser „kein Belastungsschmerz“ verschluckte drei
 * andere Ansagen, und Trauma und Allergien fielen stillschweigend weg. Das ist
 * bei echtem Diktat (ohne Satzzeichen, mehrere Schlagwörter in einem Atemzug)
 * der Normalfall, nicht der Ausnahmefall.
 */
const TRIGGER_GAP_WORDS = new Set([
  'und', 'oder', 'bzw', 'beziehungsweise', 'sowie',
  'äh', 'ähm', 'ä', 'hmm', 'also',
]);

/** Höchstens so viele Füllwörter insgesamt zwischen den Teilen eines Auslösers. */
const TRIGGER_GAP_MAX = 2;

/** `true`, wenn ein Wort zwischen zwei Teilen eines Auslösers stehen darf. */
function isTriggerGapWord(key: string): boolean {
  return TRIGGER_GAP_WORDS.has(key);
}

/** Trefferqualität eines einzelnen Wortes: `2` exakt, `1` tolerant, `0` keins. */
function wordQuality(spoken: string, word: string): number {
  if (spoken === word) return 2;
  return wordsMatch(spoken, word) ? 1 : 0;
}

/**
 * Wie gut passen die Wörter eines Auslösers auf die gesprochenen Wörter?
 * `0` = kein Treffer, `1` = über Wortstamm/Verhörer, `2` = exakt.
 *
 * Die Wörter müssen in der gesprochenen **Reihenfolge** stehen und dürfen
 * höchstens durch wenige **Füllwörter** getrennt sein ({@link TRIGGER_GAP_WORDS}).
 * Ein Inhaltswort dazwischen beendet den Versuch: Dort beginnt eine andere
 * Ansage, nicht diese.
 *
 * Bei mehreren Wörtern zählt das **schlechteste** — ein Auslöser gilt nur dann
 * als exakt getroffen, wenn alle seine Wörter exakt vorkommen.
 */
function phraseMatchQuality(spokenWords: string[], words: string[]): number {
  if (words.length === 0 || spokenWords.length === 0) return 0;

  for (let start = 0; start < spokenWords.length; start += 1) {
    const first = wordQuality(spokenWords[start], words[0]);
    if (first === 0) continue;

    let worst = first;
    let cursor = start + 1;
    let gap = 0;
    let complete = true;

    for (let p = 1; p < words.length; p += 1) {
      let found = -1;
      let quality = 0;
      for (let j = cursor; j < spokenWords.length; j += 1) {
        const candidate = wordQuality(spokenWords[j], words[p]);
        if (candidate > 0) {
          found = j;
          quality = candidate;
          break;
        }
        if (!isTriggerGapWord(spokenWords[j])) break;
        gap += 1;
        if (gap > TRIGGER_GAP_MAX) break;
      }
      if (found < 0) {
        complete = false;
        break;
      }
      if (quality < worst) worst = quality;
      cursor = found + 1;
    }

    if (complete) return worst;
  }

  return 0;
}

/**
 * Zustand eines Listenpunkts in der Checkliste.
 *
 * - `open`     – noch nichts angesagt (leeres Kästchen)
 * - `affirmed` – Schlagwort angesagt (✓)
 * - `negated`  – Verneinung angesagt (✗)
 * - `variant`  – eine Variante angesagt; im Kästchen steht ihre Nummer
 */
export type OptionalSentenceState = 'open' | 'affirmed' | 'negated' | 'variant';

/** Ein Varianten-Hinweis für die Checkliste (`(unterleib)`). */
export interface OptionalVariantHint {
  /** Nummer der Variante im Eintrag (1-basiert) – Position in `variants`. */
  number: number;
  /** Auslöser ohne das Schlagwort, klein geschrieben (z. B. `unterleib`). */
  hint: string;
  /** `true`, wenn genau diese Variante angesagt wurde. */
  matched: boolean;
}

/**
 * Auswahl eines Listenpunkts im Füll-Modus.
 *
 * Enthält den Wortlaut *und* die Herkunft des Treffers — ohne die Herkunft
 * ließe sich nicht entscheiden, ob das Kästchen ✓, ✗ oder eine Variantennummer
 * zeigt.
 */
export interface OptionalSelection {
  /** Der einzusetzende Satz; leer bei einer reinen Verneinungs-Markierung. */
  sentence: string;
  /** Der Auslöser, der gepasst hat. */
  match: string;
  /** `true`, wenn eine Verneinung angesagt wurde. */
  negated: boolean;
  /** Nummer der Variante (1-basiert); fehlt beim Schlagwort selbst. */
  variantNumber?: number;
  /**
   * Zusätzliche Angabe, die der Arzt **hinter** diesem Schlagwort gesagt hat
   * („Trauma **seit 3 Tagen**“). Wortgetreu, ohne die Satzzeichen der Trennung.
   * Sie wird in Klammern direkt an den Satz gehängt:
   * `Der Patient berichtet über ein Trauma. (seit 3 Tagen)`.
   *
   * Bewusst hier und nicht als eigene Liste: Die Angabe gehört zu **diesem**
   * Punkt und muss dessen Umsortierung in die Listenreihenfolge mitmachen.
   */
  annotation?: string;
}

/** Ausgewählte Listenpunkte: Index in der Liste → Auswahl. */
export type OptionalSelectionMap = Record<number, OptionalSelection>;

/**
 * Anzeige-Sicht auf einen optionalen Satz. Quelle für Checkliste und
 * Baustein-Karte — dieselbe Liste, aus der auch der Block gebaut wird.
 */
export interface TemplateOptionalInfo {
  /** Schlagwort, wie es in der Checkliste steht. */
  keyword: string;
  /** `true`, wenn der Punkt aufgenommen wurde (✓, ✗ oder Variante). */
  selected: boolean;
  /** Der aufgenommene Satz (Standard oder Variante), falls ausgewählt. */
  sentence?: string;
  /** Zustand des Kästchens. */
  state: OptionalSentenceState;
  /**
   * Hinweis der markierten Verneinung ohne Schlagwort (z. B. `kein`), steht
   * **vor** dem Schlagwort: `(kein) Trauma`.
   */
  negationHint?: string;
  /**
   * Hinweise der **übrigen** Varianten, stehen **hinter** dem Schlagwort. Die
   * markierte Verneinung ist hier bewusst **nicht** enthalten — sie steht schon
   * als {@link negationHint} davor, sonst stünde sie zweimal in der Zeile
   * (`(kein) Trauma (kein)`). `number` bleibt trotzdem die Position in
   * `variants`, damit die Nummer zur Ansage passt.
   */
  variantHints: OptionalVariantHint[];
  /** Bei `state === 'variant'`: die Nummer der getroffenen Variante. */
  variantNumber?: number;
  /**
   * Zusätzliche Angabe hinter dem Schlagwort („seit 3 Tagen“), wie sie in
   * Klammern an den Satz gehängt wird. Nur gesetzt, wenn der Arzt sie gesagt hat.
   */
  annotation?: string;
}

/** Die als Verneinung markierte Variante eines Eintrags (falls vorhanden). */
function findNegationVariant(item: OptionalSentence): OptionalSentenceVariant | undefined {
  return (item.variants ?? []).find((variant) => variant.negated === true);
}

/**
 * Der Auslöser ohne das Schlagwort, klein geschrieben — der Zusatz, den die
 * Checkliste in Klammern zeigt:
 *
 *     „kein Trauma“          + Schlagwort „Trauma“     → „kein“       → (kein) Trauma
 *     „Schmerzen Unterleib“  + Schlagwort „Schmerzen“  → „unterleib“  → Schmerzen (unterleib)
 *
 * Wörter des Schlagworts werden also aus dem Auslöser entfernt. Bleibt nichts
 * übrig (der Auslöser *ist* das Schlagwort), fällt der Hinweis weg.
 */
export function triggerHint(trigger: string, keyword: string): string {
  const keywordKeys = keyword.split(/\s+/).map(normalizeWord).filter(Boolean);
  const words = trigger
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);

  const remaining = [...words];
  for (const key of keywordKeys) {
    const at = remaining.findIndex((word) => normalizeWord(word) === key);
    if (at >= 0) remaining.splice(at, 1);
  }

  return remaining.join(' ').toLowerCase();
}

/** Leitet den Kästchen-Zustand aus einer Auswahl ab. */
function selectionState(selection: OptionalSelection | undefined): OptionalSentenceState {
  if (!selection) return 'open';
  if (selection.negated) return 'negated';
  if (selection.variantNumber !== undefined) return 'variant';
  return 'affirmed';
}

/**
 * Baut die Anzeige-Sicht auf die optionalen Sätze: jedes Schlagwort mit
 * Kästchen-Zustand, Verneinungs-Hinweis und Varianten-Hinweisen.
 *
 * Die markierte Verneinung wird **einmal** gezeigt (vor dem Schlagwort) und
 * fällt aus den Varianten-Hinweisen heraus — sie ist eine Aussage über den
 * Punkt, keine zusätzliche Sprechweise daneben.
 */
export function optionalSentenceInfos(
  items: OptionalSentence[],
  selections: OptionalSelectionMap = {},
): TemplateOptionalInfo[] {
  return items.map((item, index) => {
    const selection = selections[index];
    const sentence = selection?.sentence.trim();
    const variants = item.variants ?? [];
    const negation = findNegationVariant(item);
    const state = selectionState(selection);

    return {
      keyword: item.keyword,
      selected: state !== 'open',
      sentence: sentence || undefined,
      state,
      negationHint: negation ? triggerHint(negation.match, item.keyword) || undefined : undefined,
      variantHints: variants
        .map((variant, variantIndex) => ({ variant, variantIndex }))
        // Die Verneinung steht schon vorne (`negationHint`) – hier weglassen.
        .filter(({ variant }) => variant.negated !== true)
        .map(({ variant, variantIndex }) => ({
          number: variantIndex + 1,
          hint: triggerHint(variant.match, item.keyword),
          matched: selection?.variantNumber === variantIndex + 1,
        })),
      variantNumber: state === 'variant' ? selection?.variantNumber : undefined,
      annotation: selection?.annotation?.trim() || undefined,
    };
  });
}

/** Ab so vielen Zeichen gilt ein Wortstamm-Präfix als Treffer (Plural/Beugung). */
const PREFIX_MIN_LENGTH = 6;

/** Bereinigt einen Text: trimmt und zieht Mehrfach-Leerzeichen zusammen. */
function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

/**
 * Bereinigt einen ausgeschnittenen Textteil: führende und abschließende
 * Trenn-Satzzeichen fallen weg, innen bleibt alles wortgetreu.
 *
 * Beim Zerschneiden einer Äußerung bleiben die Kommas beim Nachbarn hängen
 * („seit 3 Tagen,“). In Klammern gesetzt sieht das falsch aus – die Wörter
 * selbst werden dabei nicht angetastet.
 */
function stripSeparators(value: string): string {
  return clean(value)
    .replace(/^[,;:.\-–—]+/, '')
    .replace(/[,;:.\-–—]+$/, '')
    .trim();
}

/**
 * `true`, wenn der Text **nur** aus Füllwörtern besteht („und“, „ähm“).
 *
 * Solche Wörter dürfen zwischen den Teilen eines Auslösers stehen
 * ({@link TRIGGER_GAP_WORDS}) — sie sind aber **keine Zusatzangabe**. Ohne diese
 * Prüfung wurde aus „kein Trauma **und** keine Allergien“ die Angabe „(und)“ am
 * Trauma-Satz. Die Angabe löste dann eine überflüssige KI-Einarbeitung aus, die
 * den Text umschrieb und die gerade eingesetzten Sätze wieder verdrängte
 * (gemeldet 23.10.2026).
 */
function isOnlyFiller(value: string): boolean {
  const words = value
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return words.length > 0 && words.every((word) => isTriggerGapWord(word));
}

/**
 * Prüft und bereinigt eine rohe Liste (z. B. aus der Datenbank oder dem
 * Request-Body).
 *
 * Verworfen werden: Einträge ohne Schlagwort oder Satz, Varianten ohne
 * Auslösewort oder Satz, Varianten mit demselben Auslösewort wie das Schlagwort
 * sowie doppelte Schlagwörter (das erste gewinnt). So kann weder eine kaputte
 * Anzeige noch eine mehrdeutige Zuordnung entstehen.
 *
 * Ausnahme: Eine als **Verneinung markierte** Variante darf ohne Satz stehen —
 * dann ist sie eine reine Markierung (✗ im Befund-Hinweis, kein Text). Je
 * Eintrag behält nur die **erste** markierte Variante die Markierung; alle
 * weiteren werden wie normale Varianten behandelt und brauchen einen Satz.
 */
export function sanitizeOptionalSentences(raw: unknown): OptionalSentence[] {
  if (!Array.isArray(raw)) return [];

  const result: OptionalSentence[] = [];
  const seenKeywords = new Set<string>();

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Record<string, unknown>;
    const keyword = clean(candidate.keyword);
    const sentence = clean(candidate.sentence);
    if (!keyword || !sentence) continue;

    const keywordKey = normalizeWord(keyword);
    if (!keywordKey || seenKeywords.has(keywordKey)) continue;
    seenKeywords.add(keywordKey);

    const variants: OptionalSentenceVariant[] = [];
    const seenMatches = new Set<string>([keywordKey]);
    let negationSeen = false;
    if (Array.isArray(candidate.variants)) {
      for (const rawVariant of candidate.variants) {
        if (!rawVariant || typeof rawVariant !== 'object') continue;
        const variant = rawVariant as Record<string, unknown>;
        const match = clean(variant.match);
        const variantSentence = clean(variant.sentence);
        const negated = variant.negated === true && !negationSeen;
        // Eine markierte Verneinung darf ohne Satz stehen (reine Markierung).
        if (!match || (!variantSentence && !negated)) continue;
        const matchKey = normalizeWord(match);
        if (!matchKey || seenMatches.has(matchKey)) continue;
        seenMatches.add(matchKey);
        if (negated) negationSeen = true;
        variants.push(
          negated ? { match, sentence: variantSentence, negated: true } : { match, sentence: variantSentence },
        );
      }
    }

    // Abschnitte gibt es nicht mehr: Die gewählten Sätze werden als eigener
    // Block an das Feld angehängt (das Block-System ersetzt sie).
    result.push(
      variants.length > 0
        ? { keyword, sentence, variants }
        : { keyword, sentence },
    );
  }

  return result;
}

/** Liest die Liste aus einem JSON-String (DB-Spalte). Kaputt/leer → `[]`. */
export function parseOptionalSentences(value: string | null | undefined): OptionalSentence[] {
  if (!value) return [];
  try {
    return sanitizeOptionalSentences(JSON.parse(value));
  } catch {
    return [];
  }
}

/** Serialisiert die Liste für die DB-Spalte. Leer → `null`. */
export function serializeOptionalSentences(raw: unknown): string | null {
  const list = sanitizeOptionalSentences(raw);
  return list.length > 0 ? JSON.stringify(list) : null;
}

/**
 * Alle Auslöser eines Eintrags: das Schlagwort zuerst, danach die Varianten.
 * Reihenfolge = Priorität bei gleich langen Treffern.
 */
export function optionalSentenceTriggers(item: OptionalSentence): Trigger[] {
  return [
    { match: item.keyword, sentence: item.sentence, negated: false },
    ...(item.variants ?? []).map((variant, index) => ({
      match: variant.match,
      sentence: variant.sentence,
      negated: variant.negated === true,
      variantNumber: index + 1,
    })),
  ];
}

/**
 * Vergleicht zwei normalisierte Wörter.
 *
 * Erst die übliche Verhörer-Toleranz (eine Editier-Operation, wie bei
 * Feldnamen). Zusätzlich gilt ein **Wortstamm** als Treffer: Ist das eine Wort
 * ein Präfix des anderen und mindestens {@link PREFIX_MIN_LENGTH} Zeichen lang,
 * trifft der Auslöser trotzdem. Damit werden Beugungen und Pluralformen
 * erkannt („Belastungsschmerz“ ← „Belastungsschmerzen“, „Allergien“ ←
 * „Allergie“), ohne kurze Wörter unscharf zu machen.
 */
function wordsMatch(spokenWord: string, phraseWord: string): boolean {
  if (isSimilarWord(spokenWord, phraseWord)) return true;
  const shorter = spokenWord.length <= phraseWord.length ? spokenWord : phraseWord;
  const longer = shorter === spokenWord ? phraseWord : spokenWord;
  return shorter.length >= PREFIX_MIN_LENGTH && longer.startsWith(shorter);
}

/** Ein Treffer der Schlagwort-Erkennung. */
export interface OptionalSentenceMatch extends OptionalSelection {
  /** Index des Eintrags in der Liste. */
  index: number;
}

/**
 * Sucht den optionalen Satz, den eine Äußerung nennt.
 *
 * Es gewinnt der **spezifischste** Auslöser (die meisten Wörter) — „keine
 * Allergien“ schlägt also „Allergien“. Bei Gleichstand entscheidet die
 * Reihenfolge in der Liste (Schlagwort vor Variante). Gibt `null` zurück, wenn
 * nichts passt; der Aufrufer behandelt die Äußerung dann wie bisher.
 *
 * Der Treffer trägt seine Herkunft mit (`negated`, `variantNumber`), damit die
 * Checkliste ✓, ✗ oder die Variantennummer zeigen kann.
 */
export function matchOptionalSentence(
  items: OptionalSentence[],
  utterance: string,
): OptionalSentenceMatch | null {
  if (items.length === 0) return null;
  const spokenWords = utterance
    .split(/\s+/)
    .map(normalizeWord)
    .filter(Boolean);
  if (spokenWords.length === 0) return null;

  let best: (OptionalSentenceMatch & { rank: [number, number, number, number] }) | null = null;
  // Zählt nur **passende** Auslöser: Bei echtem Gleichstand zählt die
  // Listenreihenfolge, und die bleibt so auch ohne Treffer-Prüfung stabil.
  let order = 0;

  for (let index = 0; index < items.length; index += 1) {
    for (const trigger of optionalSentenceTriggers(items[index])) {
      const words = trigger.match
        .split(/\s+/)
        .map(normalizeWord)
        .filter(Boolean);
      const quality = phraseMatchQuality(spokenWords, words);
      if (quality === 0) continue;
      const rank = triggerRank(trigger, order++, quality);
      if (!best || compareTriggerRank(rank, best.rank) < 0) {
        best = {
          index,
          sentence: trigger.sentence,
          match: trigger.match,
          negated: trigger.negated,
          variantNumber: trigger.variantNumber,
          rank,
        };
      }
    }
  }

  if (!best) return null;
  return {
    index: best.index,
    sentence: best.sentence,
    match: best.match,
    negated: best.negated,
    variantNumber: best.variantNumber,
  };
}

/** Ein Treffer mit seiner Fundstelle im Äußerungstext. */
export interface OptionalSentenceSpan extends OptionalSentenceMatch {
  /** Zeichenindex des ersten Wortes des Auslösers im Originaltext. */
  start: number;
  /** Zeichenindex direkt **hinter** dem letzten Wort des Auslösers. */
  end: number;
  /**
   * Die zusätzliche Angabe, die der Arzt zwischen **diesem** Auslöser und dem
   * nächsten gesagt hat („Trauma **seit 3 Tagen**, keine Allergien“ → für
   * „Trauma“ die Angabe `seit 3 Tagen`). Beim letzten Treffer zählt der Text bis
   * zum Ende der Äußerung.
   *
   * Wortgetreu, aber ohne die Trenn-Satzzeichen (Komma, Semikolon, …), die beim
   * Zerschneiden mitgenommen werden.
   */
  annotation?: string;
}

/** Ergebnis der Auswertung einer Äußerung gegen die optionalen Sätze. */
export interface OptionalUtteranceResult {
  /** Die Auswahl nach dieser Äußerung (vorherige Auswahl bleibt erhalten). */
  selections: OptionalSelectionMap;
  /** Die gefundenen Sprechweisen, in der Reihenfolge ihrer Ansage. */
  matches: OptionalSentenceSpan[];
  /**
   * Text, der **keinem** Schlagwort zugeordnet werden konnte: der Teil **vor**
   * dem ersten Treffer sowie ein abgetrennter Befehl am Ende. Der Text zwischen
   * den Schlagwörtern steht stattdessen als
   * {@link OptionalSentenceSpan.annotation} am jeweiligen Treffer; ohne Treffer
   * ist es die ganze Äußerung (Befehl wie „fertig“ oder Fließtext).
   */
  remainder: string;
}

/** Zusatzregeln des Aufrufers, die die reine Textlogik nicht kennen muss. */
export interface OptionalUtteranceOptions {
  /**
   * Erkennt einen eigenständigen Befehl („fertig“, „abbrechen“). Solcher Text
   * wird **nicht** als Zusatzangabe an einen Satz gehängt, sondern bleibt im
   * `remainder`.
   *
   * Ohne diese Regel würde „Trauma fertig“ aus dem Befehlswort eine Angabe
   * machen — der Satz endete dann mit „(fertig)“.
   */
  isCommand?: (text: string) => boolean;
}

/**
 * Trennt einen am Ende stehenden Befehl von der Zusatzangabe davor.
 *
 *     „seit 3 Tagen fertig“  → Angabe „seit 3 Tagen“, Befehl „fertig“
 *     „fertig“               → keine Angabe,       Befehl „fertig“
 *     „und ist stabil“       → Angabe „und ist stabil“, kein Befehl
 *
 * Gesucht wird die **früheste** Wortgrenze, ab der der Rest ein Befehl ist —
 * damit bleibt möglichst viel Inhalt in der Angabe.
 */
function splitTrailingCommand(
  text: string,
  isCommand?: (text: string) => boolean,
): { annotation: string; command: string } {
  const trimmed = stripSeparators(text);
  if (!trimmed) return { annotation: '', command: '' };
  if (!isCommand) return { annotation: trimmed, command: '' };

  const words = trimmed.split(/\s+/);
  for (let i = 1; i < words.length; i += 1) {
    const tail = words.slice(i).join(' ');
    if (isCommand(tail)) {
      return { annotation: stripSeparators(words.slice(0, i).join(' ')), command: tail };
    }
  }
  return isCommand(trimmed)
    ? { annotation: '', command: trimmed }
    : { annotation: trimmed, command: '' };
}

/** Ein Wort der Äußerung mit seiner Lage im Originaltext. */
interface SpokenToken {
  /** Vergleichsform (wie `normalizeWord` sie liefert). */
  key: string;
  start: number;
  end: number;
}

/**
 * Zerlegt eine Äußerung in Wörter samt Zeichenpositionen. Die Vergleichsform
 * entspricht genau der, die {@link matchOptionalSentence} bildet
 * (`split(/\s+/)` + `normalizeWord`), damit beide dieselben Treffer sehen.
 */
function tokenizeSpoken(utterance: string): SpokenToken[] {
  const tokens: SpokenToken[] = [];
  const pattern = /\S+/gu;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(utterance)) !== null) {
    const key = normalizeWord(match[0]);
    if (key) tokens.push({ key, start: match.index, end: match.index + match[0].length });
  }
  return tokens;
}

/**
 * Sucht die erste Stelle, an der die Wörter eines Auslösers in der Äußerung
 * vorkommen. Die Wörter müssen in der gesprochenen **Reihenfolge** stehen und
 * dürfen höchstens durch wenige **Füllwörter** getrennt sein
 * ({@link TRIGGER_GAP_WORDS}) — „keine, und Allergien“ bleibt also ein Treffer.
 *
 * Ein Inhaltswort zwischen den Teilen beendet den Versuch. Ohne diese Grenze
 * band sich „kein“ aus „kein Trauma, keine Allergien, Belastungsschmerz“ an
 * „Belastungsschmerz“: Der Auslöser „kein Belastungsschmerz“ verschluckte drei
 * Ansagen, die beiden ersten fielen stillschweigend weg.
 *
 * @param consumed Wörter, die ein spezifischerer Auslöser schon belegt hat.
 */
function findTriggerSpan(
  tokens: SpokenToken[],
  phraseWords: string[],
  consumed: boolean[],
): { first: number; last: number } | null {
  if (phraseWords.length === 0) return null;

  for (let start = 0; start < tokens.length; start += 1) {
    if (consumed[start] || !wordsMatch(tokens[start].key, phraseWords[0])) continue;

    let cursor = start + 1;
    let last = start;
    let gap = 0;
    let complete = true;
    for (let p = 1; p < phraseWords.length; p += 1) {
      let found = -1;
      for (let j = cursor; j < tokens.length; j += 1) {
        if (consumed[j]) continue;
        if (wordsMatch(tokens[j].key, phraseWords[p])) {
          found = j;
          break;
        }
        // Nur Füllwörter dürfen zwischen den Teilen stehen. Alles andere
        // bedeutet: Hier beginnt eine andere Ansage.
        if (!isTriggerGapWord(tokens[j].key)) break;
        gap += 1;
        if (gap > TRIGGER_GAP_MAX) break;
      }
      if (found < 0) {
        complete = false;
        break;
      }
      last = found;
      cursor = found + 1;
    }

    if (complete) return { first: start, last };
  }

  return null;
}

/**
 * Wertet eine **ganze Äußerung** gegen die optionalen Sätze aus und liefert
 * *alle* Treffer plus den übrigen Text.
 *
 * Warum es das braucht: Eine Äußerung kann mehrere Schlagwörter enthalten, wenn
 * der Arzt ohne Pausen spricht („Schlafstörungen, keine Allergien, Trauma,
 * fertig“). {@link matchOptionalSentence} liefert bewusst nur *einen* Treffer —
 * den spezifischsten. Hier werden alle gesucht, damit eine schnell gesprochene
 * Ansage nicht nur den ersten Punkt trifft und den Rest verschluckt.
 *
 * Regeln:
 * - **Spezifischster zuerst:** Längere Auslöser („keine Allergien“) belegen ihre
 *   Wörter vor kürzeren („Allergien“) — wie beim Einzel-Vergleich.
 * - **Kein Wort zweimal:** Ein belegtes Wort steht keinem weiteren Treffer zur
 *   Verfügung, sonst würde eine Sprechweise zwei Punkte auslösen.
 * - **Ansage-Reihenfolge:** Die Auswahl wird in der Reihenfolge des Gesagten
 *   gesetzt; spätere Nennungen überschreiben frühere (wie bisher).
 *
 * Der Rest dient dem Aufrufer dazu, einen Abschluss-Befehl im selben Atemzug zu
 * erkennen oder ihn als Fließtext zu übernehmen.
 */
/**
 * Zerlegt den Text **zwischen** zwei Auslösern am **letzten** Trenn-Satzzeichen.
 *
 * Warum das nötig ist. Bisher ging dieser Text komplett an den **vorangehenden**
 * Auslöser. Das stimmt für nachgestellte Angaben („Trauma **seit 3 Tagen**“),
 * aber nicht für vorangestellte: Bei „kein Trauma, **gutes** Erscheinungsbild“
 * gehört „gutes“ zum **Erscheinungsbild** — die Angabe steht davor.
 *
 * Das Signal ist die Stellung des Kommas:
 *
 *     „Trauma seit 3 Tagen, keine Allergien“  → „seit 3 Tagen“  → Trauma
 *     „kein Trauma, gutes Erscheinungsbild“   → „gutes“         → Erscheinungsbild
 *     „Trauma seit 3 Tagen, gutes Bild“       → beides, je nach Seite
 *
 * Ohne Komma ist es nicht entscheidbar („Trauma gutes Bild“); dann bleibt der
 * Text beim vorangehenden Auslöser — das ist das langjährige Verhalten.
 */
function splitAtLastSeparator(text: string): { before: string; after: string } {
  const at = Math.max(text.lastIndexOf(','), text.lastIndexOf(';'));
  if (at < 0) return { before: stripSeparators(text), after: '' };
  return {
    before: stripSeparators(text.slice(0, at)),
    after: stripSeparators(text.slice(at + 1)),
  };
}

export function applyOptionalUtterance(
  items: OptionalSentence[],
  selections: OptionalSelectionMap,
  utterance: string,
  options: OptionalUtteranceOptions = {},
): OptionalUtteranceResult {
  const tokens = tokenizeSpoken(utterance);
  if (items.length === 0 || tokens.length === 0) {
    return { selections, matches: [], remainder: clean(utterance) };
  }

  // Kandidaten: jeder Auslöser jedes Punkts, der überhaupt passt — spezifischste
  // zuerst. Die Qualität wird **gegen diese Äußerung** bestimmt und ist damit
  // Teil der Rangfolge (exakt vor Wortstamm).
  const candidates: Array<{
    index: number;
    trigger: Trigger;
    rank: [number, number, number, number];
  }> = [];
  const spokenKeys = tokens.map((token) => token.key);
  let order = 0;
  for (let index = 0; index < items.length; index += 1) {
    for (const trigger of optionalSentenceTriggers(items[index])) {
      const words = trigger.match
        .split(/\s+/)
        .map(normalizeWord)
        .filter(Boolean);
      const quality = phraseMatchQuality(spokenKeys, words);
      if (quality === 0) continue;
      candidates.push({ index, trigger, rank: triggerRank(trigger, order++, quality) });
    }
  }
  // Wortzahl, Trefferqualität, Länge, dann Listenreihenfolge (siehe `triggerRank`).
  candidates.sort((a, b) => compareTriggerRank(a.rank, b.rank));

  const consumed = new Array<boolean>(tokens.length).fill(false);
  const spans: OptionalSentenceSpan[] = [];

  for (const candidate of candidates) {
    const phraseWords = candidate.trigger.match
      .split(/\s+/)
      .map(normalizeWord)
      .filter(Boolean);
    const span = findTriggerSpan(tokens, phraseWords, consumed);
    if (!span) continue;

    for (let i = span.first; i <= span.last; i += 1) consumed[i] = true;
    spans.push({
      index: candidate.index,
      sentence: candidate.trigger.sentence,
      match: candidate.trigger.match,
      negated: candidate.trigger.negated,
      variantNumber: candidate.trigger.variantNumber,
      start: tokens[span.first].start,
      end: tokens[span.last].end,
    });
  }

  // In Ansage-Reihenfolge bringen (die Suche lief nach Spezifität, nicht nach Ort).
  spans.sort((a, b) => a.start - b.start);

  // Der Text **zwischen** zwei Auslösern wird am letzten Komma geteilt: Was
  // davor steht, gehört zum vorangehenden Satz (nachgestellte Angabe, „seit
  // 3 Tagen“); was dahinter steht, gehört zum **nächsten** (vorangestellte
  // Angabe, „gutes“ in „kein Trauma, gutes Erscheinungsbild“).
  const leading: Record<number, string> = {};
  let trailingCommand = '';
  for (let i = 0; i < spans.length; i += 1) {
    const from = spans[i].end;
    const isLast = i + 1 >= spans.length;

    if (isLast) {
      // Beim letzten Treffer gibt es keinen, dem eine vorangestellte Angabe
      // gehören könnte — alles bis zum Ende bleibt bei ihm („Trauma, seit 3 Tagen“).
      const { annotation, command } = splitTrailingCommand(
        utterance.slice(from),
        options.isCommand,
      );
      if (annotation && !isOnlyFiller(annotation)) spans[i].annotation = annotation;
      trailingCommand = command;
      continue;
    }

    // Das Trenn-Satzzeichen direkt hinter dem Auslöser gehört zur Grenze, nicht
    // mehr zum Auslöser: Der Zerleger trennt nur an Leerraum, deshalb klebt ein
    // Komma am vorigen Wort („trauma,“) und läge sonst außerhalb des Fensters.
    const preceding = from > 0 && /[,;]/.test(utterance[from - 1]) ? utterance[from - 1] : '';
    const { before, after } = splitAtLastSeparator(
      preceding + utterance.slice(from, spans[i + 1].start),
    );
    // Ein bloßes Füllwort zwischen zwei Auslösern ist **keine** Zusatzangabe —
    // sonst entstand aus „kein Trauma und keine Allergien“ die Angabe „(und)“.
    if (before && !isOnlyFiller(before)) spans[i].annotation = before;
    if (after && !isOnlyFiller(after)) leading[i + 1] = after;
  }

  // Vorangestellte Angaben mit den nachgestellten desselben Satzes zusammenführen
  // — in der Reihenfolge des Gesagten („gutes“ stand vor „seit 2 Jahren“).
  for (const [key, value] of Object.entries(leading)) {
    const index = Number(key);
    const existing = spans[index].annotation;
    spans[index].annotation = existing ? `${value} ${existing}` : value;
  }

  const next: OptionalSelectionMap = { ...selections };
  for (const span of spans) {
    next[span.index] = {
      sentence: span.sentence,
      match: span.match,
      negated: span.negated,
      variantNumber: span.variantNumber,
      annotation: span.annotation,
    };
  }

  // Übrig bleibt nur, was keinem Punkt zuzuordnen ist: der Text **vor** dem
  // ersten Treffer und ein abgetrennter Befehl am Ende.
  const beforeFirst = spans.length > 0 ? utterance.slice(0, spans[0].start) : utterance;
  const remainder = [stripSeparators(beforeFirst), trailingCommand].filter(Boolean).join(' ');

  return { selections: next, matches: spans, remainder };
}

/** Alle Treffer einer Äußerung ohne Auswahl-Kontext (für Anzeige/Tests). */
export function matchAllOptionalSentences(
  items: OptionalSentence[],
  utterance: string,
): OptionalSentenceSpan[] {
  return applyOptionalUtterance(items, {}, utterance).matches;
}

/** Der Wortlaut eines gewählten Satzes, mit Klammer-Angabe falls vorhanden. */
function selectionText(selection?: OptionalSelection): string {
  const sentence = selection?.sentence.trim();
  if (!sentence) return '';
  const annotation = selection?.annotation?.trim();
  return annotation ? `${sentence} (${annotation})` : sentence;
}

/**
 * Ein Textblock optionaler Sätze.
 *
 * Die gewählten Sätze bilden **einen** Block; er wird an das Feld angehängt.
 * Frühere Abschnitts-Zuordnung gibt es nicht mehr — das Block-System des
 * Editors ersetzt sie.
 */
export interface OptionalSentenceBlock {
  /** Der fertige Text des Blocks (Sätze durch Leerzeile getrennt). */
  text: string;
}

/**
 * Baut den Textblock der gewählten Sätze.
 *
 * Die Reihenfolge ist die Listenreihenfolge der Vorlage (nicht die
 * Ansage-Reihenfolge) — dadurch ist der Befund reproduzierbar.
 *
 * Eine zusätzliche Angabe des Arztes („Trauma seit 3 Tagen“) steht **in
 * Klammern direkt hinter ihrem Satz**.
 *
 * Eine reine Verneinungs-Markierung („kein Trauma“ ohne hinterlegten Satz)
 * trägt nichts bei — sie erscheint nur als ✗ in der Checkliste.
 */
export function buildOptionalSentenceBlocks(
  items: OptionalSentence[],
  selections: OptionalSelectionMap,
): OptionalSentenceBlock[] {
  const text = items
    .map((_, index) => selectionText(selections[index]))
    .filter(Boolean)
    .join('\n\n');
  return text ? [{ text }] : [];
}

/**
 * Hängt den Block der optionalen Sätze **hinten** an den Vorlagentext an.
 * Das verschiebt keine Format-Bereiche.
 */
export function appendOptionalSentenceBlock(content: string, block: string): string {
  const trimmedBlock = block.trim();
  if (!trimmedBlock) return content;
  if (!content.trim()) return trimmedBlock;

  const base = content.replace(/[ \t]+$/, '');
  const separator = base.endsWith('\n\n') ? '' : base.endsWith('\n') ? '\n' : '\n\n';
  return `${base}${separator}${trimmedBlock}`;
}

/**
 * Setzt die Textblöcke der optionalen Sätze **ans Ende** des Textes ein.
 */
export function insertOptionalSentenceBlocks(
  content: string,
  blocks: OptionalSentenceBlock[],
): string {
  const text = blocks
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join('\n\n');
  return appendOptionalSentenceBlock(content, text);
}

/** Eine Zeile im Text, in der ein optionaler Satz steht. */
export interface OptionalSentenceLine {
  /** Zeichenposition des ersten Zeichens der Zeile. */
  start: number;
  /** Zeichenposition direkt hinter dem letzten Zeichen der Zeile. */
  end: number;
  /** Der Zeilentext ohne umgebende Leerzeichen. */
  text: string;
}

/** Grenzen der Zeile, in der `at` liegt (ohne umgebende Leerzeichen). */
function lineAt(content: string, at: number): OptionalSentenceLine {
  let start = content.lastIndexOf('\n', Math.max(0, at - 1)) + 1;
  const breakIndex = content.indexOf('\n', at);
  let end = breakIndex < 0 ? content.length : breakIndex;
  while (start < end && /\s/.test(content[start])) start += 1;
  while (end > start && /\s/.test(content[end - 1])) end -= 1;
  return { start, end, text: content.slice(start, end) };
}

/** Findet eine Zeile, die mit `prefix` beginnt (getrimmt). */
function lineStartingWith(content: string, prefix: string): OptionalSentenceLine | null {
  if (!prefix) return null;
  const lines = content.split('\n');
  let offset = 0;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith(prefix)) {
      const start = offset + raw.indexOf(trimmed);
      return { start, end: start + trimmed.length, text: trimmed };
    }
    offset += raw.length + 1;
  }
  return null;
}

/** Regulärer Ausdruck, der den Satz mit beliebigem Leerraum zwischen Wörtern findet. */
function looseSentencePattern(sentence: string): RegExp {
  const words = sentence
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(words.join('\\s+'));
}

/**
 * Sucht die Zeile, in der ein Satz steht — **tolerant** gegenüber dem, was die
 * KI mit dem Text gemacht hat.
 *
 * Warum nicht einfach exact-match: Nach der Einarbeitung von Werten schreibt das
 * Modell die Zeile um („… [Wert] …“ → „… 15 …“). Der ursprüngliche Satz steht
 * dann nicht mehr im Text; ohne Toleranz würde die Zeile beim nächsten
 * Änderungsschritt **nicht gefunden** und der ganze Block ein zweites Mal
 * angehängt.
 *
 * Reihenfolge:
 * 1. exakt,
 * 2. gleicher Wortlaut, nur anderer Leerraum,
 * 3. Zeile beginnt mit dem Satzanfang vor der ersten `[`-Klammer,
 * 4. Zeile beginnt mit den ersten vier Wörtern.
 */
export function findOptionalSentenceLine(
  content: string,
  sentence: string,
): OptionalSentenceLine | null {
  const target = sentence.trim();
  if (!target || !content) return null;

  const exact = content.indexOf(target);
  if (exact >= 0) return lineAt(content, exact);

  const loose = looseSentencePattern(target).exec(content);
  if (loose) return lineAt(content, loose.index);

  const bracket = target.indexOf('[');
  const anchor = (bracket > 0 ? target.slice(0, bracket) : '').trim();
  if (anchor.length >= 8) {
    const byAnchor = lineStartingWith(content, anchor);
    if (byAnchor) return byAnchor;
  }

  const leadingWords = target.split(/\s+/).slice(0, 4).join(' ');
  if (leadingWords.length >= 12) {
    const byWords = lineStartingWith(content, leadingWords);
    if (byWords) return byWords;
  }

  return null;
}

/** Nimmt eine Zeile samt ihrem Trenn-Absatz heraus. */
function removeLine(content: string, line: OptionalSentenceLine): string {
  const before = content.slice(0, line.start).replace(/[ \t]+$/, '').replace(/\n+$/, '');
  const after = content.slice(line.end).replace(/^[ \t]+/, '').replace(/^\n+/, '');
  if (!before.trim()) return after;
  if (!after.trim()) return before;
  return `${before}\n\n${after}`;
}

/**
 * Zieht den Text nach, wenn sich die Auswahl optionaler Sätze **nachträglich**
 * ändert (Klick in der grünen Box, Ansage im aktiven Baustein).
 *
 * Die Funktion arbeitet **zeilenweise** und nur für die betroffenen Punkte:
 *
 * - Nur die Zusatzangabe hat sich geändert → die vorhandene Zeile bleibt
 *   **unangetastet** (samt bereits eingearbeiteter Werte) und bekommt nur die
 *   Klammer hinten angehängt bzw. ersetzt.
 * - Punkt neu gewählt → seine Zeile wird ans Textende eingesetzt — aber nur,
 *   wenn sie nicht schon (in ähnlicher Form) im Text steht.
 * - Punkt abgewählt → seine Zeile wird entfernt.
 * - Andere Sprechweise (Variante) → die vorhandene Zeile wird ersetzt.
 *
 * **Hintergrund (Fehlerbild 19.10.2026):** Vorher wurde der Text aus den
 * Vorlagensätzen **neu gebaut** und der alte Block gesucht. Hatte die KI
 * zwischenzeitlich Werte eingearbeitet, fand die Suche den alten Block nicht
 * mehr — der neue Block wurde zusätzlich angehängt, der Text stand doppelt da.
 *
 * **`appendOnly`** (Sprach-Pfad): Es wird ausschließlich **angehängt**. Keine
 * Zeile wird entfernt oder ersetzt — die Ziel-App beim Direkt-Diktat kann Text
 * nur anhängen, ein Zurücknehmen ist dort unmöglich. Eine geänderte
 * Sprechweise wird deshalb ergänzt statt ausgetauscht; nur die Zusatzangabe
 * einer bereits stehenden Zeile wird weiterhin nachgezogen (das ist ein
 * Anhängen an die Zeile).
 */
export function patchOptionalSentenceLines(
  content: string,
  items: OptionalSentence[],
  previous: OptionalSelectionMap,
  next: OptionalSelectionMap,
  options: { appendOnly?: boolean } = {},
): string {
  const appendOnly = options.appendOnly === true;
  let result = content;

  items.forEach((item, index) => {
    const before = previous[index];
    const after = next[index];
    const beforeText = selectionText(before);
    const afterText = selectionText(after);
    if (beforeText === afterText) return;

    const beforeSentence = (before?.sentence ?? '').trim();
    const afterSentence = (after?.sentence ?? '').trim();
    // Zuerst nach dem **bisherigen** Satz suchen (er steht im Text), sonst nach
    // dem neuen — der kann bereits aus der Vorlage im Text stehen.
    const line = (beforeSentence && findOptionalSentenceLine(result, beforeSentence))
      || (afterSentence && findOptionalSentenceLine(result, afterSentence))
      || null;

    // Gleicher Satz, nur die Zusatzangabe ist neu/anders/weggefallen: Die Zeile
    // bleibt stehen (inklusive eingearbeiteter Werte), nur die Klammer ändert sich.
    if (line && before?.sentence && after?.sentence && before.sentence.trim() === after.sentence.trim()) {
      let text = line.text;
      const oldAnnotation = before.annotation?.trim();
      // Beim reinen Anhängen wird eine vorhandene Klammer nicht entfernt.
      if (oldAnnotation && !appendOnly) {
        const suffix = ` (${oldAnnotation})`;
        if (text.endsWith(suffix)) text = text.slice(0, -suffix.length).trimEnd();
      }
      const newAnnotation = after.annotation?.trim();
      if (newAnnotation) text = `${text.trimEnd()} (${newAnnotation})`;
      if (text !== line.text) {
        result = result.slice(0, line.start) + text + result.slice(line.end);
      }
      return;
    }

    // Abgewählt (oder reine Verneinungs-Markierung ohne Satz).
    if (!afterText) {
      if (!appendOnly && line) result = removeLine(result, line);
      return;
    }

    // Neu gewählt oder andere Sprechweise: steht die Zeile schon da, wird sie
    // ersetzt statt ein zweites Mal eingesetzt.
    if (line) {
      if (!appendOnly) {
        result = result.slice(0, line.start) + afterText + result.slice(line.end);
        return;
      }
      // Reines Anhängen: Die neue Sprechweise kommt dazu, sofern sie nicht
      // bereits im Text steht.
      if (!findOptionalSentenceLine(result, afterSentence)) {
        result = insertOptionalSentenceBlocks(result, [{ text: afterText }]);
      }
      return;
    }

    // Sonst ans Ende einsetzen. `afterText` bringt die Zusatzangabe bereits in
    // Klammern mit.
    result = insertOptionalSentenceBlocks(result, [{ text: afterText }]);
  });

  return result;
}


/** Die Auswahl, die ein **Klick** auf das Schlagwort erzeugt: der Standardsatz. */
export function keywordSelection(item: OptionalSentence): OptionalSelection {
  return { sentence: item.sentence, match: item.keyword, negated: false };
}

/**
 * Alle Zusatzangaben der gewählten Punkte, in Listenreihenfolge — also genau die
 * Klammer-Einschübe, die im eingesetzten Block stehen.
 *
 * Wird gebraucht, damit die nachträgliche Einarbeitung **weiß**, welche Klammern
 * ihre sind. Die Vorlage selbst darf echte Klammern enthalten (Eingabefelder wie
 * `(Schober)`); die dürfen nicht angefasst werden. Deshalb werden die Einschübe
 * nicht aus dem Text geraten, sondern aus der Auswahl gelesen.
 *
 * Doppelte Angaben erscheinen nur einmal — dasselbe Wort zweimal einzuarbeiten
 * wäre sinnlos.
 */
export function selectedAnnotations(
  items: OptionalSentence[],
  selections: OptionalSelectionMap,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  items.forEach((_, index) => {
    const annotation = clean(selections[index]?.annotation);
    if (!annotation) return;
    const key = annotation.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    result.push(annotation);
  });
  return result;
}

/** Ein per Klick erreichbarer Zustand eines Listenpunkts. */
export interface OptionalClickOption {
  /** Der Auslöser dieser Sprechweise (wie er gesprochen würde). */
  match: string;
  /** Kurze Beschriftung für Hinweise (z. B. `Trauma`, `(kein)`, `(unterleib)`). */
  label: string;
  /** Kästchen-Zustand, den diese Sprechweise erzeugt. */
  state: OptionalSentenceState;
  /** Die Auswahl, die dieser Klick setzt. */
  selection: OptionalSelection;
}

/**
 * Die per Klick erreichbaren Sprechweisen eines Punkts, in fester Reihenfolge:
 * erst das Schlagwort, dann die Varianten in Listenreihenfolge — die markierte
 * Verneinung steht also dort, wo der Autor sie eingetragen hat.
 *
 * Ein Klick kann nicht ausdrücken, *welche* Sprechweise gemeint ist. Deshalb
 * ist die Reihenfolge die Aussage: Weiterschalten führt durch genau diese Liste.
 */
export function optionalClickOptions(item: OptionalSentence): OptionalClickOption[] {
  const options: OptionalClickOption[] = [
    {
      match: item.keyword,
      label: item.keyword,
      state: 'affirmed',
      selection: keywordSelection(item),
    },
  ];

  (item.variants ?? []).forEach((variant, index) => {
    const hint = triggerHint(variant.match, item.keyword);
    const negated = variant.negated === true;
    options.push({
      match: variant.match,
      label: hint ? `(${hint})` : variant.match,
      state: negated ? 'negated' : 'variant',
      selection: {
        sentence: variant.sentence,
        match: variant.match,
        negated,
        variantNumber: index + 1,
      },
    });
  });

  return options;
}

/** Index der gerade gewählten Klick-Option (`-1` = nichts gewählt). */
export function selectedClickOptionIndex(
  item: OptionalSentence,
  selection?: OptionalSelection,
): number {
  if (!selection) return -1;
  const key = normalizeWord(selection.match);
  return optionalClickOptions(item).findIndex((option) => normalizeWord(option.match) === key);
}

/**
 * Schaltet die Auswahl eines Listenpunkts per Klick weiter:
 * offen → Schlagwort → Variante 1 → Variante 2 … → offen.
 *
 * So ist auch die markierte Verneinung per Klick erreichbar (sie ist eine
 * Variante) — der Klick muss dafür nur ein zweites Mal erfolgen. Der Weg ist
 * umlaufend, damit man ohne Umweg über einen „Zurücksetzen“-Knopf wieder auf
 * offen kommt.
 *
 * Eine vom Arzt **gesagte** Zusatzangabe („seit 3 Tagen“) bleibt beim
 * Weiterschalten erhalten: Der Klick wechselt die Sprechweise desselben Punkts,
 * die Angabe gehört aber weiterhin dazu. Nur beim Abwählen fällt sie weg.
 */
export function cycleOptionalSelection(
  items: OptionalSentence[],
  selections: OptionalSelectionMap,
  index: number,
): OptionalSelectionMap {
  const item = items[index];
  if (!item) return selections;

  const options = optionalClickOptions(item);
  const next = { ...selections };
  const following = options[selectedClickOptionIndex(item, selections[index]) + 1];
  if (following) {
    const annotation = selections[index]?.annotation;
    next[index] = annotation ? { ...following.selection, annotation } : following.selection;
  } else {
    delete next[index];
  }
  return next;
}

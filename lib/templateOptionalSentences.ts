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
 * **Anzeige-Schlagwort ≠ Varianten-Auslöser.** In der Checkliste steht nur
 * `keyword`; Varianten sind zusätzliche Sprechweisen desselben Punktes.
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
  /** Satz, der bei dieser Ansage eingesetzt wird. */
  sentence: string;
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
}

/** Anzeige-Sicht auf einen optionalen Satz (für die Baustein-Karte). */
export interface TemplateOptionalInfo {
  /** Schlagwort, wie es in der Checkliste steht. */
  keyword: string;
  /** `true`, wenn der Satz aufgenommen wurde. */
  selected: boolean;
  /** Der aufgenommene Satz (Standard oder Variante), falls ausgewählt. */
  sentence?: string;
}

/**
 * Baut die Anzeige-Sicht auf die optionalen Sätze: jedes Schlagwort mit
 * Auswahlstatus. Quelle für die Baustein-Karte — dieselbe Liste, aus der auch
 * der Block gebaut wird, damit Anzeige und Text nicht auseinanderlaufen.
 */
export function optionalSentenceInfos(
  items: OptionalSentence[],
  selected: Record<number, string> = {},
): TemplateOptionalInfo[] {
  return items.map((item, index) => {
    const sentence = selected[index]?.trim();
    return sentence
      ? { keyword: item.keyword, selected: true, sentence }
      : { keyword: item.keyword, selected: false };
  });
}

/** Ab so vielen Zeichen gilt ein Wortstamm-Präfix als Treffer (Plural/Beugung). */
const PREFIX_MIN_LENGTH = 6;

/** Bereinigt einen Text: trimmt und zieht Mehrfach-Leerzeichen zusammen. */
function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

/**
 * Prüft und bereinigt eine rohe Liste (z. B. aus der Datenbank oder dem
 * Request-Body).
 *
 * Verworfen werden: Einträge ohne Schlagwort oder Satz, Varianten ohne
 * Auslösewort oder Satz, Varianten mit demselben Auslösewort wie das Schlagwort
 * sowie doppelte Schlagwörter (das erste gewinnt). So kann weder eine kaputte
 * Anzeige noch eine mehrdeutige Zuordnung entstehen.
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
    if (Array.isArray(candidate.variants)) {
      for (const rawVariant of candidate.variants) {
        if (!rawVariant || typeof rawVariant !== 'object') continue;
        const variant = rawVariant as Record<string, unknown>;
        const match = clean(variant.match);
        const variantSentence = clean(variant.sentence);
        if (!match || !variantSentence) continue;
        const matchKey = normalizeWord(match);
        if (!matchKey || seenMatches.has(matchKey)) continue;
        seenMatches.add(matchKey);
        variants.push({ match, sentence: variantSentence });
      }
    }

    result.push(variants.length > 0 ? { keyword, sentence, variants } : { keyword, sentence });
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
    { match: item.keyword, sentence: item.sentence },
    ...(item.variants ?? []).map((variant) => ({
      match: variant.match,
      sentence: variant.sentence,
    })),
  ];
}

/** `true`, wenn eine gesprochene Wortfolge den Auslöser nennt (tolerant). */
function utteranceMentions(spokenWords: string[], phrase: string): boolean {
  const phraseWords = phrase
    .split(/\s+/)
    .map(normalizeWord)
    .filter(Boolean);
  if (phraseWords.length === 0 || spokenWords.length === 0) return false;

  return phraseWords.every((phraseWord) =>
    spokenWords.some((spokenWord) => wordsMatch(spokenWord, phraseWord)),
  );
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
export interface OptionalSentenceMatch {
  /** Index des Eintrags in der Liste. */
  index: number;
  /** Der einzusetzende Satz (Standard oder Variante). */
  sentence: string;
  /** Der Auslöser, der gepasst hat. */
  match: string;
}

/**
 * Sucht den optionalen Satz, den eine Äußerung nennt.
 *
 * Es gewinnt der **spezifischste** Auslöser (die meisten Wörter) — „keine
 * Allergien“ schlägt also „Allergien“. Bei Gleichstand entscheidet die
 * Reihenfolge in der Liste (Schlagwort vor Variante). Gibt `null` zurück, wenn
 * nichts passt; der Aufrufer behandelt die Äußerung dann wie bisher.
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

  let best: (OptionalSentenceMatch & { wordCount: number }) | null = null;

  for (let index = 0; index < items.length; index += 1) {
    for (const trigger of optionalSentenceTriggers(items[index])) {
      if (!utteranceMentions(spokenWords, trigger.match)) continue;
      const wordCount = trigger.match.split(/\s+/).filter(Boolean).length;
      if (!best || wordCount > best.wordCount) {
        best = { index, sentence: trigger.sentence, match: trigger.match, wordCount };
      }
    }
  }

  if (!best) return null;
  return { index: best.index, sentence: best.sentence, match: best.match };
}

/**
 * Baut den Textblock aus den gewählten Sätzen.
 *
 * Die Reihenfolge ist die **Listenreihenfolge** der Vorlage (nicht die Ansage-
 * Reihenfolge) — dadurch ist der Befund reproduzierbar. Die Sätze werden durch
 * eine Leerzeile getrennt (eigene Absätze), wie im Anamnese-Beispiel.
 */
export function buildOptionalSentenceBlock(
  items: OptionalSentence[],
  selected: Record<number, string>,
): string {
  return items
    .map((_, index) => selected[index]?.trim())
    .filter((sentence): sentence is string => Boolean(sentence))
    .join('\n\n');
}

/**
 * Hängt den Block der optionalen Sätze **hinten** an den Vorlagentext an.
 *
 * Bewusst am Ende und nicht an einer Markerposition: Die Sätze sind Zusatz-
 * bausteine zum Grundgerüst („Anamnese:“ → Sätze), und ein Anhängen am Ende
 * verschiebt keine Format-Bereiche. Das Ergebnis steht damit in einer
 * vorhersehbaren, für den Befund üblichen Reihenfolge.
 */
export function appendOptionalSentenceBlock(content: string, block: string): string {
  const trimmedBlock = block.trim();
  if (!trimmedBlock) return content;
  if (!content.trim()) return trimmedBlock;

  const base = content.replace(/[ \t]+$/, '');
  const separator = base.endsWith('\n\n') ? '' : base.endsWith('\n') ? '\n' : '\n\n';
  return `${base}${separator}${trimmedBlock}`;
}

/**
 * Füll-Modus für den Vorlagen-Sprachbefehl.
 *
 * **Problem:** Der Arzt erinnert sich an den Namen eines Bausteins, aber nicht an
 * alle Werte („Schober“, „Ott“, „Atembreite“). Deshalb macht er direkt nach dem
 * Namen eine Sprechpause – und genau diese Pause beendet die VAD-Äußerung
 * (`redemptionMs` in `lib/useVadChunking.ts`, aktuell 1200 ms).
 *
 * **Ablauf:** Statt den Baustein sofort mit leeren Feldern einzusetzen
 * (bisheriges Verhalten), beginnt nach „Vorlage Wirbelsäule“ dieser Füll-Modus.
 * Die Werte-Karte in der Werkzeugleiste zeigt, was fehlt; der Arzt diktiert die
 * Werte nacheinander, die Liste wird live abgehakt. Erst wenn alle Felder versorgt
 * sind (oder er „fertig“ sagt), wird der Baustein in den Text eingesetzt.
 *
 * **Zuordnung der Werte.** Jede Äußerung wird auf zwei Wegen ausgewertet:
 *
 * 1. **Benannt:** Wird ein Feldname gesprochen („Schober 5“, auch verhört als
 *    „Schuber 5“), gilt die Zuordnung des Parsers. Sie darf ein bereits gefülltes
 *    Feld **überschreiben** – der Arzt kann sich so korrigieren.
 * 2. **Der Reihe nach:** Ohne Feldnamen („10“) wird gegen eine **reduzierte
 *    Kopie** der Vorlage geparst, in der die versorgten Felder durch ihren Wert
 *    ersetzt sind. Dadurch landet die Zahl im nächsten offenen Feld, statt an
 *    einem bereits gefüllten Feld zu „kleben“.
 *
 * Für Anzeige und Einsetzen wird aus den gemergten Werten eine kanonische
 * Äußerung `„Vorlage <Name> <Name Wert …>“` gebaut und erneut geparst; so stammen
 * `filledContent`, `fields`, `optionGroups` und die Formate weiterhin aus dem
 * regulären Parser-Code.
 *
 * **Optionsklammern** werden im Füll-Modus nicht aktiv aufgelöst: Vorlagen mit
 * Feldern *und* Optionsklammern sind laut `docs/FORMATIERUNGSREGELN.md` nicht
 * vorgesehen, und reine Optionsvorlagen haben keine Felder – die landen gar nicht
 * im Füll-Modus. Nicht genannte Klammern bleiben wie bisher sichtbar stehen.
 *
 * Reine Zustandslogik ohne React/DOM – dadurch testbar.
 */

import { isSimilarWord } from '@/lib/wordSimilarity';
import { remapRichTextRangesByContent } from '@/lib/richTextFormatting';
import { trimHorizontalWhitespace } from '@/lib/textStructure';
import {
  convertTemplateMarkdownBold,
  fillTemplateContent,
  parseTemplateOptionBrackets,
  parseTemplatePlaceholders,
  parseTemplateVoiceCommand,
  placeholderValueKey,
  resolveTemplateOptionalBlocks,
  resolveTemplateOptionalPreview,
  type TemplateOptionBracket,
  type TemplatePlaceholder,
  type TemplateVoiceCommandResult,
  type TemplateVoiceFieldInfo,
  type TemplateVoiceOptionGroupInfo,
  type VoiceTemplate,
} from '@/lib/templateVoiceCommand';

/**
 * Wie lange ohne neuen Wert, bis der Füll-Modus endet (ms). Danach wird der
 * Baustein mit dem bisherigen Stand eingesetzt. Bewusst ohne Timer: geprüft wird
 * bei der nächsten Äußerung bzw. beim Aufnahme-Stopp – so kann kein veralteter
 * Timer den Zustand überschreiben.
 */
export const FILL_IDLE_TIMEOUT_MS = 30_000;

/** Ab so vielen Wörtern ohne Ziffer gilt eine Äußerung als Themenwechsel. */
const PROSE_WORD_THRESHOLD = 3;

/** Ansagen, die den Füll-Modus sofort verwerfen (Baustein wird trotzdem gesetzt). */
const ABORT_PATTERN = /\b(?:abbrechen|abbruch|vergiss\s+die\s+vorlage|stop)\b/i;

/** Ansagen, die den Füll-Modus sofort abschließen. */
const FINISH_PATTERN = /\b(?:fertig|einfügen|einfuegen|passt|übernehmen|uebernehmen)\b/i;

export interface TemplateFillSession {
  template: VoiceTemplate;
  /** Zugeordnete Werte (Schlüssel wie in `values`: `name`, `name#2`, …). */
  values: Record<string, string>;
  /** Kanonische Parser-Sicht auf `values` (Anzeige + Einsetzen). */
  result: TemplateVoiceCommandResult;
  /** Angaben, die nirgends hingepasst haben (für „Nicht eingebaut“). */
  unusedText: string;
  /**
   * Fließtext aus der Startäußerung („Vorlage Wirbelsäule, und der Patient ist
   * stabil“) – wird hinter dem Baustein wieder angehängt.
   */
  trailingProse: string;
  /** Die Rohäußerungen seit Beginn – nur für Log/Diagnose. */
  spoken: string;
  /** Zeitpunkt der letzten Äußerung, die einen Wert beigetragen hat. */
  lastValueAt: number;
  /** Startzeitpunkt (für Anzeige/Log). */
  startedAt: number;
}

export type TemplateFillOutcome =
  /** Äußerung übernommen (oder verworfen) – Füll-Modus läuft weiter. */
  | { kind: 'collect'; session: TemplateFillSession }
  /** Alle Felder versorgt – Baustein kann eingesetzt werden. */
  | { kind: 'complete'; session: TemplateFillSession }
  /** Äußerung gehört nicht zum Baustein – Modus verlassen, Text normal verarbeiten. */
  | { kind: 'leave'; session: TemplateFillSession }
  /** „abbrechen“ – Modus beenden und den bisherigen Stand einsetzen. */
  | { kind: 'abort'; session: TemplateFillSession };

/** Ein Feld-Vorkommen der Vorlage (Bereich im Inhalt + Metadaten). */
interface FieldEntry {
  key: string;
  rawName: string;
  defaultValue?: string;
  start: number;
  end: number;
}

/**
 * Vorlageninhalt mit aufgelösten optionalen Sätzen (`{{ … }}`). Die markanten
 * Wörter im gesprochenen Text entscheiden, ob ein Block eingesetzt oder entfernt
 * wird. Grundlage für Feld-Erkennung und reduzierte Vorlage (gleiche Offsets!).
 */
function resolveOptionalContent(template: VoiceTemplate, spokenText: string): string {
  const markdown = convertTemplateMarkdownBold(template.content).text;
  return resolveTemplateOptionalBlocks(markdown, spokenText).content;
}

/**
 * Alle Feld-Vorkommen einer Vorlage in Reihenfolge (inkl. Mehrfachfelder),
 * OHNE Felder in ausgeschlossenen optionalen Blöcken.
 */
function fieldEntries(template: VoiceTemplate, spokenText = ''): FieldEntry[] {
  const base = resolveOptionalContent(template, spokenText);
  return parseTemplatePlaceholders(base, { duplicates: true }).map(toFieldEntry);
}

function toFieldEntry(placeholder: TemplatePlaceholder): FieldEntry {
  return {
    key: placeholderValueKey(placeholder),
    rawName: placeholder.rawName,
    defaultValue: placeholder.defaultValue?.trim() ? placeholder.defaultValue.trim() : undefined,
    start: placeholder.start,
    end: placeholder.end,
  };
}

/** `true`, wenn das Feld einen Wert hat oder per Standardwert versorgt ist. */
function isSatisfied(entry: FieldEntry, values: Record<string, string>): boolean {
  return values[entry.key] !== undefined || entry.defaultValue !== undefined;
}

/** Normalisiert ein Wort für den Namensvergleich (wie `lib/wordSimilarity`). */
function normalizeToken(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * `true`, wenn die Äußerung den Feldnamen nennt – tolerant, damit auch ein
 * verhörtes Wort („Schuber“ für „Schober“) als Benennung gilt.
 */
function mentionsFieldName(text: string, rawName: string): boolean {
  const spoken = text.split(/\s+/).map(normalizeToken).filter(Boolean);
  const tokens = rawName.split(/\s+/).map(normalizeToken).filter(Boolean);
  if (tokens.length === 0 || spoken.length === 0) return false;
  return tokens.every((token) => spoken.some((word) => isSimilarWord(word, token)));
}

/**
 * Vorlagenkopie, in der alle versorgten Felder durch ihren Wert ersetzt sind.
 * Übrig bleiben genau die offenen Felder – auf sie bezieht sich das
 * Reihenfolge-Füllen.
 */
function buildReducedTemplate(
  template: VoiceTemplate,
  entries: FieldEntry[],
  values: Record<string, string>,
  baseContent: string,
): { template: VoiceTemplate; openEntries: FieldEntry[] } {
  let content = baseContent;
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    const value = values[entry.key] ?? entry.defaultValue;
    if (value === undefined) continue;
    content = content.slice(0, entry.start) + value + content.slice(entry.end);
  }

  return {
    template: { id: template.id, name: template.name, content },
    openEntries: entries.filter((entry) => !isSatisfied(entry, values)),
  };
}

/**
 * Baut die Parser-Sicht auf die gemergten Werte.
 *
 * Bewusst **direkt aus den Werten** statt über eine kanonische Äußerung
 * `„Name Wert Name Wert“`: Bei mehrfach gleichen Feldnamen (`[Wert]` an zwei
 * Stellen) findet der Namens-Scanner nur das erste Vorkommen – eine Äußerung
 * „Wert 8 Wert 9“ würde den zweiten Wert an das erste Feld hängen. Das direkte
 * Füllen über `fillTemplateContent` trifft dagegen jedes Vorkommen korrekt
 * (`wert`, `wert#2`).
 */
export function recomputeFillResult(
  template: VoiceTemplate,
  values: Record<string, string>,
  trailingProse = '',
  spokenText = '',
): TemplateVoiceCommandResult {
  const markdown = convertTemplateMarkdownBold(template.content, template.formatRanges ?? []);
  // Optionale Sätze `{{ … }}` zuerst auflösen: markante Wörter im gesprochenen
  // Text entscheiden, ob der Block eingesetzt oder entfernt wird.
  const baseContent = resolveTemplateOptionalBlocks(markdown.text, spokenText).content;
  const placeholders = parseTemplatePlaceholders(baseContent, { duplicates: true });
  // Nur horizontale Ränder trimmen, damit bewusst definierte leere Zeilen am
  // Vorlagenanfang beim Einsetzen erhalten bleiben.
  const filledContent = trimHorizontalWhitespace(fillTemplateContent(baseContent, values));
  const formatRanges = markdown.ranges.length > 0
    ? remapRichTextRangesByContent(markdown.text, filledContent, markdown.ranges)
    : [];

  const fields: TemplateVoiceFieldInfo[] = placeholders.map((placeholder) => {
    const key = placeholderValueKey(placeholder);
    const value = values[key];
    const filled = value !== undefined && value.trim() !== '';
    const defaultValue = placeholder.defaultValue?.trim() || undefined;
    return {
      key,
      label: placeholder.occurrence > 1
        ? `${placeholder.rawName} (${placeholder.occurrence}. Vorkommen)`
        : placeholder.rawName,
      filled,
      value: filled ? value : undefined,
      defaultValue,
      position: placeholder.start,
    };
  });

  // Optionen löst der Füll-Modus nicht aktiv auf: was noch als Klammer im Text
  // steht, gilt als offen (siehe Modulkommentar).
  const optionKey = (bracket: TemplateOptionBracket) =>
    bracket.options.map((option) => option.name).join('|');
  const openOptionKeys = new Set(parseTemplateOptionBrackets(filledContent).map(optionKey));
  const optionGroups: TemplateVoiceOptionGroupInfo[] = parseTemplateOptionBrackets(markdown.text)
    .map((bracket) => ({
      options: bracket.options.map((option) => option.raw),
      multiple: bracket.multiple,
      open: openOptionKeys.has(optionKey(bracket)),
      label: bracket.label,
      position: bracket.start,
    }));

  // Anzeige der optionalen Sätze – auch hier bleiben offene Blöcke in der
  // Vorschau als `{{ … }}` sichtbar (eingesetzt werden sie nicht).
  const optionalPreview = resolveTemplateOptionalPreview(markdown.text, spokenText, values);

  return {
    templateId: template.id,
    templateName: template.name,
    filledContent,
    before: '',
    after: trailingProse,
    unused: '',
    needsIntegration: false,
    valueText: '',
    rawValueText: '',
    formatRanges,
    values,
    fields,
    optionGroups,
    optionalBlocks: optionalPreview.blocks,
    previewContent: optionalPreview.previewContent,
  };
}

/**
 * `true`, wenn alle Felder versorgt sind.
 *
 * Standardwerte (`[puls=72]`) zählen als versorgt, damit eine Vorlage mit lauter
 * Defaults keinen Füll-Modus auslöst. Offene Optionsklammern blockieren nicht.
 */
export function isFillComplete(result: TemplateVoiceCommandResult): boolean {
  return (
    result.fields.length > 0 &&
    result.fields.every((field) => field.filled || field.defaultValue !== undefined)
  );
}

/**
 * `true`, wenn die Vorlage Eingabefelder hat und mindestens eines noch offen ist
 * (kein Wert, kein Standardwert). Genau dann wird der eingesetzte Baustein zum
 * „aktiven Baustein“, damit weitere Diktat-Runden die fehlenden Stellen
 * nachtragen können, statt den ganzen Baustein erneut einzusetzen.
 */
export function hasOpenFields(result: TemplateVoiceCommandResult): boolean {
  return result.fields.length > 0 && !isFillComplete(result);
}

/** `true`, wenn zu lange kein neuer Wert kam. */
export function isFillIdle(session: TemplateFillSession, now: number): boolean {
  return now - session.lastValueAt >= FILL_IDLE_TIMEOUT_MS;
}

/**
 * Wertet eine Äußerung gegen den aktuellen Stand aus und liefert die neu
 * zugeordneten Werte.
 *
 * Bevorzugt die **benannte** Zuordnung (toleranter Parser-Namensvergleich, darf
 * überschreiben). Nur wenn kein Feldname gesprochen wurde und eine Ziffer
 * vorkommt, wird **der Reihe nach** auf die offenen Felder verteilt.
 */
function resolveUtteranceValues(
  template: VoiceTemplate,
  entries: FieldEntry[],
  values: Record<string, string>,
  text: string,
  spokenText = '',
): { added: Record<string, string>; unused: string } {
  const full = parseTemplateVoiceCommand(`Vorlage ${template.name} ${text}`, [template]);

  if (full) {
    const namedKeys = Object.keys(full.values).filter((key) => {
      const entry = entries.find((candidate) => candidate.key === key);
      return entry ? mentionsFieldName(text, entry.rawName) : false;
    });
    if (namedKeys.length > 0) {
      const added: Record<string, string> = {};
      for (const key of namedKeys) added[key] = full.values[key];
      return { added, unused: full.unused.trim() };
    }
  }

  // Ohne Feldnamen: nur bei einer Zahl der Reihe nach verteilen. Ein Füllwort
  // ohne Ziffer darf kein offenes Feld belegen.
  if (!/\d/.test(text)) return { added: {}, unused: '' };

  const { template: reduced, openEntries } = buildReducedTemplate(template, entries, values, resolveOptionalContent(template, spokenText));
  if (openEntries.length === 0) return { added: {}, unused: '' };

  const positional = parseTemplateVoiceCommand(`Vorlage ${template.name} ${text}`, [reduced]);
  if (!positional) return { added: {}, unused: '' };

  const added: Record<string, string> = {};
  // Die offenen Felder stehen in der reduzierten Kopie in derselben Reihenfolge
  // wie in `openEntries`. Deshalb wird **über die Position** zugeordnet: die
  // Vorkommens-Nummerierung der Kopie weicht ab, sobald ein früheres Vorkommen
  // eines mehrfach verwendeten Namens bereits gefüllt ist (dann heißt das
  // verbleibende Feld in der Kopie wieder `wert`, in der Vorlage aber `wert#2`).
  const reducedPlaceholders = parseTemplatePlaceholders(reduced.content, { duplicates: true });
  for (let i = 0; i < openEntries.length; i++) {
    const placeholder = reducedPlaceholders[i];
    if (!placeholder) break;
    const value = positional.values[placeholderValueKey(placeholder)];
    if (value !== undefined && value !== '') added[openEntries[i].key] = value;
  }

  return { added, unused: positional.unused.trim() };
}

/**
 * Startet den Füll-Modus aus einem bereits erkannten Befehl.
 *
 * @param rawValueText Der Wertetext aus der Startäußerung (meist leer, weil der
 *   Arzt nach dem Namen pausiert) – siehe `rawValueText` im Parser-Ergebnis.
 */
export function startFillSession(
  template: VoiceTemplate,
  rawValueText: string,
  now: number,
): TemplateFillSession | null {
  const text = rawValueText.trim();
  const entries = fieldEntries(template, text);
  if (entries.length === 0) return null;

  const values: Record<string, string> = {};
  let unusedText = '';
  let trailingProse = '';

  if (text) {
    const resolved = resolveUtteranceValues(template, entries, {}, text, text);
    Object.assign(values, resolved.added);
    unusedText = resolved.unused;
    // Fließtext im selben Atemzug wie der Name („Vorlage Wirbelsäule, und der
    // Patient ist stabil“) gehört hinter den Baustein – sonst ginge er verloren.
    if (
      Object.keys(resolved.added).length === 0 &&
      !resolved.unused &&
      !/\d/.test(text) &&
      text.split(/\s+/).filter(Boolean).length >= PROSE_WORD_THRESHOLD
    ) {
      trailingProse = text;
    }
  }

  return {
    template,
    values,
    result: recomputeFillResult(template, values, trailingProse, text),
    unusedText,
    trailingProse,
    spoken: text,
    lastValueAt: now,
    startedAt: now,
  };
}

/**
 * Wendet eine Äußerung auf eine laufende Füll-Sitzung an.
 *
 * - Beitragende Äußerung → `collect` (oder `complete`, wenn alles versorgt ist).
 * - Zusammenhängender Text ohne Ziffer („und dann klagt der Patient …“) →
 *   `leave`: der Arzt ist thematisch weiter.
 * - Kurzes Füllwort ohne Beitrag („ähm“) → verworfen, der Stand bleibt.
 */
export function applyFillUtterance(
  session: TemplateFillSession,
  utterance: string,
  now: number,
): TemplateFillOutcome {
  const text = utterance.trim();
  if (!text) return { kind: 'collect', session };

  if (ABORT_PATTERN.test(text)) return { kind: 'abort', session };
  if (FINISH_PATTERN.test(text)) return { kind: 'complete', session };

  const combinedSpoken = session.spoken ? `${session.spoken} ${text}` : text;
  const entries = fieldEntries(session.template, combinedSpoken);
  const { added, unused } = resolveUtteranceValues(
    session.template,
    entries,
    session.values,
    text,
    combinedSpoken,
  );

  if (Object.keys(added).length > 0) {
    const values = { ...session.values, ...added };
    const result = recomputeFillResult(session.template, values, session.trailingProse, combinedSpoken);
    const next: TemplateFillSession = {
      ...session,
      values,
      result,
      unusedText: [session.unusedText, unused].filter(Boolean).join(' '),
      spoken: session.spoken ? `${session.spoken} ${text}` : text,
      lastValueAt: now,
    };
    return isFillComplete(result)
      ? { kind: 'complete', session: next }
      : { kind: 'collect', session: next };
  }

  const withUnused: TemplateFillSession = unused
    ? { ...session, unusedText: [session.unusedText, unused].filter(Boolean).join(' ') }
    : session;

  // Zusammenhängender Text ohne Ziffer → Themenwechsel.
  if (!/\d/.test(text) && text.split(/\s+/).filter(Boolean).length >= PROSE_WORD_THRESHOLD) {
    return { kind: 'leave', session: withUnused };
  }

  // Füllwort/Kurzkommentar ohne Beitrag – nicht übernehmen.
  return { kind: 'collect', session: withUnused };
}

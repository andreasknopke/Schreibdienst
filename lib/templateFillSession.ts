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
  applyOptionalUtterance,
  buildOptionalSentenceBlocks,
  insertOptionalSentenceBlocks,
  optionalSentenceInfos,
  type OptionalSentence,
  type OptionalSelectionMap,
} from '@/lib/templateOptionalSentences';
import {
  convertTemplateMarkdownBold,
  fillTemplateContent,
  parseTemplateOptionBrackets,
  parseTemplatePlaceholders,
  parseTemplateVoiceCommand,
  placeholderValueKey,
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

/**
 * Wörter, die allein gesprochen **keinen** Beitrag sind: Sie halten den
 * Füll-Modus offen, statt ihn zu beenden. Kurz gehalten und auf echte
 * Füllwörter/Flusen beschränkt – ein fälschlich als Diktat gewertetes „ähm“
 * wäre harmlos, ein dadurch beendeter Füll-Modus dagegen teuer.
 */
const FILLER_WORDS = new Set([
  'ähm', 'äh', 'öhm', 'hm', 'hmm', 'mmm',
  'ja', 'jawohl', 'nein', 'ok', 'okay', 'gut', 'genau', 'korrekt', 'richtig',
  'ach', 'achso', 'so', 'also', 'halt', 'eben', 'na', 'naja', 'quasi',
  'und', 'oder', 'beziehungsweise', 'bzw',
]);

/**
 * Höchstens so viele Wörter, damit eine Äußerung als **reiner** Befehl gilt.
 * „fertig“ und „ja fertig“ beenden den Modus, „die Therapie ist fertig geplant“
 * nicht – sonst würde ein Wort im Fließtext die Sitzung abräumen und die
 * Äußerung verloren gehen.
 */
const COMMAND_MAX_WORDS = 3;

/** Ansagen, die den Füll-Modus sofort verwerfen (Baustein wird trotzdem gesetzt). */
const ABORT_PATTERN = /\b(?:abbrechen|abbruch|vergiss\s+die\s+vorlage|stop)\b/i;

/**
 * Ansagen, die den Füll-Modus sofort abschließen.
 *
 * Bewusst **Unicode-Grenzen** statt `\b`: `\b` prüft ASCII-Wortzeichen, und
 * „übernehmen“ beginnt mit „ü“ – dort gibt es nach einem Leerzeichen keine
 * ASCII-Wortgrenze, das Wort wurde also nie erkannt.
 */
const FINISH_PATTERN = /(?<![\p{L}\p{N}])(?:fertig|einfügen|einfuegen|passt|übernehmen|uebernehmen)(?![\p{L}\p{N}])/iu;

/** Zerlegt eine Äußerung in kleingeschriebene Wörter ohne Satzzeichen. */
function spokenWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** `true`, wenn die Äußerung ausschließlich aus Füllwörtern besteht. */
function isFillerOnly(text: string): boolean {
  const list = spokenWords(text);
  return list.length > 0 && list.every((word) => FILLER_WORDS.has(word));
}

/**
 * `true`, wenn die Äußerung den Befehl nennt **und nur ihn** (kurz genug).
 * Damit zählt das Wort im Fließtext nicht als Befehl.
 */
function isStandaloneCommand(text: string, pattern: RegExp): boolean {
  if (!pattern.test(text)) return false;
  return spokenWords(text).length <= COMMAND_MAX_WORDS;
}

/**
 * `true`, wenn der Text ein eigenständiger Abschluss- oder Abbruch-Befehl ist.
 *
 * Wird der Auswertung der optionalen Sätze übergeben, damit „Trauma fertig“
 * das Wort „fertig“ **nicht** zu einer Zusatzangabe am Traumasatz macht
 * („… Trauma. (fertig)“), sondern als Befehl erkannt wird.
 */
function isFillCommand(text: string): boolean {
  return isStandaloneCommand(text, FINISH_PATTERN) || isStandaloneCommand(text, ABORT_PATTERN);
}

/**
 * Erkennt einen **eigenständigen** Abschluss- oder Abbruch-Befehl.
 *
 * Wird gebraucht, damit der Arzt einen Baustein auch dann sauber verlassen kann,
 * wenn gerade **kein** Füll-Modus läuft (typisch: Baustein per Klick geöffnet
 * oder Füll-Modus schon durch Aufnahme-Stopp beendet). Ohne das landete „fertig“
 * als Fließtext im Befund und die Vorschau blieb stehen.
 *
 * Bewusst dieselben Regeln wie im Füll-Modus (`isStandaloneCommand`): Nur eine
 * kurze Äußerung, die **ausschließlich** aus dem Befehl besteht, zählt. „Die
 * Therapie ist fertig geplant“ bleibt Diktat.
 */
export function parseBausteinCloseCommand(text: string): 'finish' | 'abort' | null {
  if (isStandaloneCommand(text, ABORT_PATTERN)) return 'abort';
  if (isStandaloneCommand(text, FINISH_PATTERN)) return 'finish';
  return null;
}

/**
 * Wörter, die zum Befehl selbst gehören (oder ihn begleiten), aber keinen
 * Inhalt tragen. Alles andere macht aus „fertig“ ein Diktat („Trauma fertig“).
 */
const CLOSE_COMMAND_WORDS = new Set([
  'fertig', 'einfügen', 'einfuegen', 'passt', 'übernehmen', 'uebernehmen',
  'abbrechen', 'abbruch', 'stop',
  'vergiss', 'die', 'der', 'das', 'den', 'vorlage', 'vorlagen',
  'bitte', 'jetzt', 'so', 'dann', 'nun',
]);

/**
 * `true`, wenn die Äußerung **nur** ein Abschluss-/Abbruchbefehl ist.
 *
 * Unterschied zu `parseBausteinCloseCommand`: Dieses erlaubt bis zu drei Wörter,
 * damit „ja fertig“ zählt — dadurch zählt aber auch „Trauma fertig“, und das ist
 * in einem Baustein mit optionalen Sätzen eine **Auswahl plus Befehl**. Wo die
 * Auswahl zählt, darf der Befehl nicht vorweg genommen werden.
 *
 * Deshalb hier strenger: Nach Abzug der Befehlswörter und Füllwörter darf nichts
 * übrig bleiben.
 */
export function isOnlyBausteinCloseCommand(text: string): boolean {
  if (!parseBausteinCloseCommand(text)) return false;
  return spokenWords(text).every(
    (word) => CLOSE_COMMAND_WORDS.has(word) || FILLER_WORDS.has(word),
  );
}

/**
 * Setzt Ergebnis und Anzeige-Sicht einer Sitzung neu zusammen, nachdem sich die
 * Auswahl der optionalen Sätze geändert hat.
 *
 * `prose` ersetzt den Fließtext nur, wenn er übergeben wird — ohne Angabe bleibt
 * der bisherige bestehen (sonst würde eine weitere Ansage ihn löschen).
 */
function withSelections(
  session: TemplateFillSession,
  selections: OptionalSelectionMap,
  prose?: string,
): TemplateFillSession {
  const trailingProse = prose ?? session.trailingProse;
  return {
    ...session,
    selectedOptionals: selections,
    trailingProse,
    result: recomputeFillResult(session.template, session.values, trailingProse, selections),
  };
}

export interface TemplateFillSession {
  template: VoiceTemplate;
  /** Zugeordnete Werte (Schlüssel wie in `values`: `name`, `name#2`, …). */
  values: Record<string, string>;
  /**
   * Optionale Sätze der Vorlage (aus `template.optionalSentences`), in
   * Listenreihenfolge. Leer, wenn die Vorlage keine definiert.
   */
  optionalSentences: OptionalSentence[];
  /**
   * Ausgewählte optionale Sätze: Index in `optionalSentences` → Auswahl. Fehlt
   * ein Index, ist der Punkt offen. Eine neue Ansage zum selben Punkt
   * **überschreibt** die Auswahl – der Arzt kann sich so korrigieren („Trauma“
   * … „kein Trauma“ wandert von ✓ nach ✗).
   */
  selectedOptionals: OptionalSelectionMap;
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
  /**
   * `true`, wenn die **Startäußerung** schon alles enthielt: Schlagwörter und
   * einen Abschluss-Befehl („Vorlage Anamnese Trauma fertig“) oder Fließtext,
   * der den Modus beendet. Der Aufrufer setzt den Baustein dann sofort ein,
   * statt auf ein weiteres „fertig“ zu warten.
   */
  finished: boolean;
}

export type TemplateFillOutcome =
  /** Äußerung übernommen (oder verworfen) – Füll-Modus läuft weiter. */
  | { kind: 'collect'; session: TemplateFillSession }
  /** Alle Felder versorgt – Baustein kann eingesetzt werden. */
  | { kind: 'complete'; session: TemplateFillSession }
  /**
   * Fließtext im selben Atemzug wie die Schlagwörter: Der Baustein wird mit der
   * neuen Auswahl **und** dem übrigen Text als Fließtext eingesetzt.
   */
  | { kind: 'absorb'; session: TemplateFillSession }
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

/** Alle Feld-Vorkommen einer Vorlage in Reihenfolge (inkl. Mehrfachfelder). */
function fieldEntries(template: VoiceTemplate): FieldEntry[] {
  const markdown = convertTemplateMarkdownBold(template.content).text;
  return parseTemplatePlaceholders(markdown, { duplicates: true }).map(toFieldEntry);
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
): { template: VoiceTemplate; openEntries: FieldEntry[] } {
  const markdown = convertTemplateMarkdownBold(template.content).text;

  let content = markdown;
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
  selectedOptionals: OptionalSelectionMap = {},
): TemplateVoiceCommandResult {
  const optionalItems = template.optionalSentences ?? [];
  const markdown = convertTemplateMarkdownBold(template.content, template.formatRanges ?? []);
  const placeholders = parseTemplatePlaceholders(markdown.text, { duplicates: true });
  // Nur horizontale Ränder trimmen, damit bewusst definierte leere Zeilen am
  // Vorlagenanfang beim Einsetzen erhalten bleiben.
  const baseContent = trimHorizontalWhitespace(fillTemplateContent(markdown.text, values));
  // Die gewählten optionalen Sätze werden ans Vorlagenende gehängt. Das
  // verschiebt keine Format-Bereiche.
  const filledContent = insertOptionalSentenceBlocks(
    baseContent,
    buildOptionalSentenceBlocks(optionalItems, selectedOptionals),
  );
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
    optionalSentences: optionalSentenceInfos(optionalItems, selectedOptionals),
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

  const { template: reduced, openEntries } = buildReducedTemplate(template, entries, values);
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
  const entries = fieldEntries(template);
  const optionalItems = template.optionalSentences ?? [];
  // Auch eine Vorlage mit **nur** optionalen Sätzen startet den Füll-Modus: Der
  // Arzt soll die Schlagwörter ansagen können (Checkliste) und mit „fertig“
  // abschließen. Pflichtfelder sind optional.
  if (entries.length === 0 && optionalItems.length === 0) return null;

  const text = rawValueText.trim();
  const values: Record<string, string> = {};
  let unusedText = '';
  let trailingProse = '';
  let finished = false;
  const selectedOptionals: OptionalSelectionMap = {};

  if (text) {
    const resolved = entries.length > 0
      ? resolveUtteranceValues(template, entries, {}, text)
      : { added: {} as Record<string, string>, unused: '' };
    Object.assign(values, resolved.added);
    unusedText = resolved.unused;

    // **Alle** Schlagwörter der Startäußerung übernehmen: Schnell gesprochen kann
    // sie mehrere enthalten („Vorlage Anamnese Trauma, keine Allergien“). Zuvor
    // wurde nur der spezifischste Treffer gesehen – der Rest verschwand.
    const applied = applyOptionalUtterance(optionalItems, selectedOptionals, text, {
      isCommand: isFillCommand,
    });
    Object.assign(selectedOptionals, applied.selections);

    // Was **nach** den Schlagwörtern übrig bleibt, entscheidet über den Rest:
    // Abschluss-Befehl → sofort einsetzen; Fließtext → hinter den Baustein.
    const rest = applied.matches.length > 0 ? applied.remainder : text;
    if (rest && isStandaloneCommand(rest, FINISH_PATTERN)) {
      finished = true;
    } else if (applied.matches.length > 0 && applied.remainder && !isFillerOnly(applied.remainder)) {
      // Schlagwörter **und** Diktat in einem Atemzug: Der Text gehört in den Befund.
      trailingProse = applied.remainder;
      finished = true;
    } else if (
      Object.keys(resolved.added).length === 0 &&
      !resolved.unused &&
      applied.matches.length === 0 &&
      !isFillerOnly(rest)
    ) {
      // Fließtext im selben Atemzug wie der Name („Vorlage Wirbelsäule, und der
      // Patient ist stabil“) gehört hinter den Baustein – sonst ginge er verloren.
      trailingProse = rest;
    }
  }

  return {
    template,
    values,
    optionalSentences: optionalItems,
    selectedOptionals,
    result: recomputeFillResult(template, values, trailingProse, selectedOptionals),
    unusedText,
    trailingProse,
    spoken: text,
    lastValueAt: now,
    startedAt: now,
    finished,
  };
}

/**
 * Wendet eine Äußerung auf eine laufende Füll-Sitzung an.
 *
 * Die Einordnung ist eine Prioritätsleiter:
 *
 * 1. **Schlagwörter** optionaler Sätze → Auswahl. Schnell gesprochen kann eine
 *    Äußerung **mehrere** enthalten; alle werden übernommen. Was danach übrig
 *    bleibt, entscheidet über den Rest:
 *    - ein Abschluss-/Abbruch-Befehl („fertig“) → `complete`/`abort`
 *    - nichts oder nur Füllwörter → `collect`, die Sitzung bleibt offen
 *    - echter Text → `absorb`: Baustein einsetzen, der Text geht als Fließtext mit
 * 2. **Reiner Befehl** (kurz, nur der Befehl): `abbrechen` → `abort`,
 *    `fertig` → `complete`.
 * 3. **Feldwert** → Zuordnung (ggf. `complete`, wenn alles versorgt ist).
 * 4. **Füllwort** („ähm“, „ja“) → verworfen, Sitzung bleibt offen.
 * 5. **Alles Übrige** → `leave`: Diktat. Der Baustein wird mit dem bisherigen
 *    Stand eingesetzt, die Äußerung läuft normal weiter.
 *
 * Punkt 5 ist der **Default**: Der Normalfall Diktat wird nicht mehr aus der
 * Form der Äußerung erraten (früher: „mindestens drei Wörter und keine
 * Ziffer“), sondern ist das, was übrig bleibt.
 *
 * **Warum die Schlagwörter vor den Befehlen stehen:** Sonst gälte schon ein
 * kurzes „Trauma fertig“ (zwei Wörter) als reiner Abschluss-Befehl und die
 * Auswahl „Trauma“ ginge verloren. Geprüft wird der Befehl deshalb auf dem
 * **Rest**, nachdem die Schlagwörter herausgenommen sind.
 */
export function applyFillUtterance(
  session: TemplateFillSession,
  utterance: string,
  now: number,
): TemplateFillOutcome {
  const text = utterance.trim();
  if (!text) return { kind: 'collect', session };

  // Schlagwörter zuerst: Eine Äußerung kann mehrere enthalten (schnell gesprochen
  // ohne Pausen). Alle Treffer sowie der übrige Text kommen aus einer Quelle.
  const applied = applyOptionalUtterance(session.optionalSentences, session.selectedOptionals, text, {
    isCommand: isFillCommand,
  });
  if (applied.matches.length > 0) {
    const next = (prose?: string): TemplateFillSession => ({
      ...withSelections(session, applied.selections, prose),
      spoken: session.spoken ? `${session.spoken} ${text}` : text,
      lastValueAt: now,
    });
    const remainder = applied.remainder;

    if (remainder && isStandaloneCommand(remainder, ABORT_PATTERN)) {
      return { kind: 'abort', session: next() };
    }
    if (remainder && isStandaloneCommand(remainder, FINISH_PATTERN)) {
      return { kind: 'complete', session: next() };
    }
    // Nur Schlagwörter (oder Füllwörter daneben): Sitzung bleibt offen – für
    // optionale Sätze gibt es kein „alles versorgt“, das sie beenden würde.
    if (!remainder || isFillerOnly(remainder)) {
      return { kind: 'collect', session: next() };
    }
    // Schlagwörter **und** Diktat in einem Atemzug: der Rest wird Fließtext.
    return { kind: 'absorb', session: next(remainder) };
  }

  if (isStandaloneCommand(text, ABORT_PATTERN)) return { kind: 'abort', session };
  if (isStandaloneCommand(text, FINISH_PATTERN)) return { kind: 'complete', session };

  const entries = fieldEntries(session.template);
  const { added, unused } = resolveUtteranceValues(
    session.template,
    entries,
    session.values,
    text,
  );

  if (Object.keys(added).length > 0) {
    const values = { ...session.values, ...added };
    const result = recomputeFillResult(
      session.template,
      values,
      session.trailingProse,
      session.selectedOptionals,
    );
    const next: TemplateFillSession = {
      ...session,
      values,
      result,
      unusedText: [session.unusedText, unused].filter(Boolean).join(' '),
      spoken: session.spoken ? `${session.spoken} ${text}` : text,
      lastValueAt: now,
    };
    // Mit optionalen Sätzen endet die Sitzung nie von selbst: Der Arzt arbeitet
    // die Checkliste durch und schließt mit „fertig“/Leerlauf/Stopp ab.
    return session.optionalSentences.length === 0 && isFillComplete(result)
      ? { kind: 'complete', session: next }
      : { kind: 'collect', session: next };
  }

  const withUnused: TemplateFillSession = unused
    ? { ...session, unusedText: [session.unusedText, unused].filter(Boolean).join(' ') }
    : session;

  // Alles, was kein Befehl, kein Schlagwort und kein Feldwert war, ist **Diktat**
  // – es sei denn, es besteht nur aus Füllwörtern.
  //
  // Vorher war es umgekehrt: Diktat musste sich über „mindestens drei Wörter
  // und keine Ziffer“ aus der Verschluckung befreien. Dadurch gingen kurze
  // („Reizlos“) und ziffernhaltige Sätze („Der Patient hat 3 Kinder“) still
  // verloren. Diktat ist der Normalfall und darf nicht der Ausnahmezweig sein.
  if (isFillerOnly(text)) return { kind: 'collect', session: withUnused };
  return { kind: 'leave', session: withUnused };
}

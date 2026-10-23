/**
 * Sprachbefehl zum Einfügen von Bausteinen/Vorlagen während des Diktats.
 *
 * Der Nutzer ruft eine Vorlage wie eine Funktion mit Werten auf:
 *
 *     "Vorlage Blutdruck 120 zu 80"
 *     "Vorlage Blutdruck systolisch 120 diastolisch 80"
 *     "Vorlage Puls 72"
 *
 * Die Erkennung ist **vollständig deterministisch** (kein LLM): Zuerst wird ein
 * Triggerwort gesucht, danach der **längste** passende Vorlagenname. Nur wenn
 * ein bekannter Bausteinname folgt, gilt die Äußerung als Befehl – sonst wird
 * der Text unverändert an die normale Diktatverarbeitung durchgereicht. Das
 * hält Fehlauslösungen klein („in der Vorlage steht …“ bleibt normaler Text).
 *
 * Die Vorlage definiert ihre Eingabefelder mit eckigen Klammern:
 *
 *     "RR [systolisch]/[diastolisch] mmHg"
 *     "Puls [puls=72]/min"            → Standardwert 72, wenn nichts gesagt wird
 *
 * **Runde Klammern zählen als Eingabefeld, wenn sie die eigene Term-
 * Beschriftung wiederholen** – eine in Befunden verbreitete Ausfüll-Schreibweise:
 *
 *     "Schober: (Schober) cm"        Ansage „… schober 5, ott 10“
 *     "Ott: (Ott) cm"                → Schober: 5 cm · Ott: 10 cm
 *
 * Normale Klammern im Fließtext („(unauffällig)“) bleiben unberührt, weil dort
 * die Beschriftung eine andere ist. Dadurch braucht diese Vorlage **kein LLM**,
 * und ein verhörtes Beschriftungswort („Schuber“, „Ort“) kann gar nicht erst in
 * den Text rutschen.
 *
 * **Abgrenzung zur Optionensyntax** (siehe `prompts/templates/adapt-base.ts`):
 *
 * | Schreibweise | Bedeutung |
 * |---|---|
 * | `[[a/b/c]]` | Mehrfachauswahl (mehrere Optionen möglich) |
 * | `[a/b]` (mit `/` oder `|`) | Einfachauswahl (genau eine Option) |
 * | `[name]` / `[name=Standard]` | **Eingabefeld** für angesagte Werte |
 * | `Schober: (Schober)` | **Eingabefeld** (runde Klammer mit eigener Beschriftung) |
 *
 * Damit gibt es EIN Klammer-System: `[…]` ist immer „hier wird eingesetzt“,
 * die Frage ist nur woher (Diktat-Option vs. freier Wert). `{…}` wird nicht mehr
 * verwendet (der frühere Wiederholungs-Absatzmarker ist abgeschafft).
 *
 * **Zwei Wege (Hybrid):**
 *
 * 1. Hat die Vorlage Eingabefelder, werden die Werte **deterministisch**
 *    eingesetzt (`needsIntegration === false`) – kein LLM, exakt vorhersagbar.
 * 2. Hat sie keine Felder, wird der rohe Vorlagentext eingefügt und die Werte
 *    werden vom Aufrufer **per LLM** in die passenden Stellen eingebaut
 *    (`needsIntegration === true`, `valueText` enthält die Angaben).
 *
 * Werte werden – wenn möglich – **benannt** zugeordnet (`systolisch 120`), sonst
 * **der Reihe nach** an die Felder verteilt (`120 zu 80`). Die Namenssuche ist
 * dabei **tolerant**: Ein verhörtes Wort („Schuber“ statt „Schober“) ordnet den
 * Wert trotzdem dem richtigen Feld zu und wird **nicht** in den Text geschrieben
 * – dafür sorgt `lib/wordSimilarity.ts`. Reste, die wie ein Wert aussehen (Zahl
 * enthalten), werden **nicht** angehängt, sondern in `unused` gemeldet (Anzeige
 * „Nicht eingebaut“). Übriger Fließtext bleibt im Textfluss (`after`).
 */

import { remapRichTextRangesByContent, type RichTextFormatRange } from '@/lib/richTextFormatting';
import { trimHorizontalWhitespace } from '@/lib/textStructure';
import { isSimilarWord, normalizeWord } from '@/lib/wordSimilarity';
import {
  optionalSentenceInfos,
  type OptionalSentence,
  type TemplateOptionalInfo,
} from '@/lib/templateOptionalSentences';

export type { OptionalSentence, TemplateOptionalInfo };

/** Vorlage, wie sie für die Erkennung benötigt wird (Teilmenge von `Template`). */
export interface VoiceTemplate {
  id: number;
  name: string;
  content: string;
  /** Fett/Kursiv/Unterstrichen-Bereiche des Bausteins (relativ zu `content`). */
  formatRanges?: RichTextFormatRange[];
  /**
   * Optionale Sätze mit Schlagwörtern (siehe `lib/templateOptionalSentences`).
   * Wird die Vorlage nur mit Namen aufgerufen, beginnt der Füll-Modus und zeigt
   * die Schlagwörter als Checkliste; gewählte Sätze kommen ans Ende ihres
   * Abschnitts (ohne Abschnitt ans Vorlagenende).
   */
  optionalSentences?: OptionalSentence[];
}

export interface TemplatePlaceholder {
  /** Normalisierter Schlüssel (klein, einfache Leerzeichen). */
  name: string;
  /** Ursprünglicher Name, wie in der Vorlage geschrieben. */
  rawName: string;
  /** Standardwert aus `[name=Standard]`. */
  defaultValue?: string;
  /**
   * 1-basiertes Vorkommen dieses Namens in der Vorlage. Mehrfach verwendete
   * Felder („Bei Aufnahme [Wert], vor Entlassung [Wert]“) bekommen ihre Werte
   * der Reihe nach: `wert`, `wert#2`, `wert#3` …
   */
  occurrence: number;
  /** Startindex von `[` im Vorlageninhalt. */
  start: number;
  /** Endindex direkt hinter `]`. */
  end: number;
}

/** Ein erwartetes Eingabefeld der Vorlage (für Vorschau/Anzeige). */
export interface TemplateVoiceFieldInfo {
  /** Werte-Schlüssel, wie er in `values` steht (`name` bzw. `name#2`). */
  key: string;
  /** Anzeigename aus der Vorlage (bei Mehrfachfeldern mit Vorkommens-Hinweis). */
  label: string;
  /** `true`, wenn ein Wert eingesetzt wurde. */
  filled: boolean;
  /** Der eingesetzte Wert, falls vorhanden. */
  value?: string;
  /**
   * Standardwert aus `[name=Standard]`. Ein Feld mit Standardwert ist auch ohne
   * Ansage versorgt – es darf deshalb keinen Füll-Modus auslösen.
   */
  defaultValue?: string;
  /**
   * Startindex im Vorlageninhalt (nach Markdown-Umwandlung). Damit kann die
   * Anzeige Felder und Optionsklammern in der Reihenfolge der Vorlage
   * darstellen, statt alle Felder vor allen Optionen zu zeigen.
   */
  position: number;
}

/** Eine Optionsklammer der Vorlage (für Vorschau/Anzeige). */
export interface TemplateVoiceOptionGroupInfo {
  /** Optionen in Reihenfolge, wie in der Vorlage geschrieben. */
  options: string[];
  /** `true` = `[[…]]` (mehrere Optionen möglich), `false` = `[…]` (genau eine). */
  multiple: boolean;
  /** `true`, wenn die Klammer nach dem Einsetzen noch offen im Text steht. */
  open: boolean;
  /**
   * Beschriftung vor der Klammer (z. B. „Mennell-Zeichen“) – Kontext für die
   * Optionen in der Anzeige. `undefined`, wenn die Vorlage keine nennt.
   */
  label?: string;
  /** Startindex der Klammer im Vorlageninhalt (für die Anzeige-Reihenfolge). */
  position: number;
}

export interface TemplateVoiceCommandResult {
  templateId: number;
  templateName: string;
  /**
   * Text der Vorlage. Bei `needsIntegration` ist das der **rohe** Vorlagentext
   * (ohne eingesetzte Werte), sonst mit eingesetzten Werten.
   */
  filledContent: string;
  /** Text vor dem Befehl (bleibt unverändert erhalten). */
  before: string;
  /** Nicht zuordenbarer **Fließtext** (wird angehängt). */
  after: string;
  /**
   * Angesagte, aber nicht zuordenbare **Werte** (Zahl-haltig). Werden bewusst
   * NICHT angehängt, sondern im Feld „Nicht eingebaut“ angezeigt.
   */
  unused: string;
  /**
   * `true`, wenn die Vorlage keine Eingabefelder hat und die Angaben daher per
   * LLM eingebaut werden müssen.
   */
  needsIntegration: boolean;
  /** Die angesagten Werte im Original (Eingabe für die LLM-Integration). */
  valueText: string;
  /**
   * Der Wertetext direkt nach dem Vorlagennamen, **unverändert** und vollständig
   * (inkl. bereits verbrauchter Werte). Grundlage für den Füll-Modus, der den
   * Text über mehrere Äußerungen hinweg erneut parst – siehe
   * `lib/templateFillSession.ts`.
   */
  rawValueText: string;
  /**
   * Formate des Bausteins, relativ zu `filledContent`. Beim Einfügen müssen sie
   * um die Position des Bausteins im Feld verschoben werden.
   */
  formatRanges: RichTextFormatRange[];
  /** Feld-Schlüssel → eingesetzter Wert. */
  values: Record<string, string>;
  /** Erwartete Felder in Reihenfolge der Vorlage, inkl. Füllstatus (Anzeige). */
  fields: TemplateVoiceFieldInfo[];
  /** Optionsklammern der Vorlage, inkl. Auflösungsstatus (Anzeige). */
  optionGroups: TemplateVoiceOptionGroupInfo[];
  /**
   * Optionale Sätze der Vorlage inkl. Auswahlstatus (Anzeige). Leer, wenn die
   * Vorlage keine definiert.
   */
  optionalSentences: TemplateOptionalInfo[];
}

/**
 * Anzeige-Daten eines geöffneten Bausteins: welche Felder und Optionsklammern
 * erwartet wurden und was davon gefüllt ist, plus optionale Sätze und der
 * Vorschau-Text. Bewusst nur die Anzeige-relevanten Teile – die Vorschau soll
 * den Diktattext nicht anfassen können.
 *
 * Ursprünglich in `components/TemplateRecognitionCard.tsx` definiert und dorthin
 * exportiert; hier liegt er, damit auch `buildTemplateRecognition` (lib) ihn
 * liefern kann, ohne eine Komponente zu importieren.
 */
export interface TemplateRecognition {
  name: string;
  fields: TemplateVoiceFieldInfo[];
  optionGroups: TemplateVoiceOptionGroupInfo[];
  /** Optionale Sätze als Checkliste (leer, wenn die Vorlage keine definiert). */
  optionalSentences?: TemplateOptionalInfo[];
  unused: string;
  needsIntegration: boolean;
  /** Der Baustein mit den eingesetzten Werten; offene Felder stehen sichtbar als `[Name]`. */
  content: string;
  /** `true`, solange der Füll-Modus läuft (Werte werden noch eingesammelt). */
  fillMode?: boolean;
}

/**
 * Baut die Anzeige-Sicht eines Bausteins **ohne angesagte Werte** – alle Felder
 * und Optionsklammern offen, Standardwerte sichtbar. Das ist der Klick-Pfad:
 * Ein Baustein aus der Palette hat noch keine Werte, zeigt in der Vorschau aber
 * dieselbe Feld-/Options-Checkliste wie ein per Sprachbefehl erkannter.
 *
 * Der Sprach-Pfad erzeugt seine (gefüllte) Sicht weiterhin direkt in
 * `parseTemplateVoiceCommand`, weil dort Werte und Optionsauflösung einfließen.
 */
export function buildTemplateRecognition(
  template: Pick<VoiceTemplate, 'name' | 'content' | 'formatRanges' | 'optionalSentences'>,
  content: string = template.content,
): TemplateRecognition {
  const markdown = convertTemplateMarkdownBold(template.content, template.formatRanges ?? []);

  const occurrences = parseTemplatePlaceholders(markdown.text, { duplicates: true });
  const fields: TemplateVoiceFieldInfo[] = occurrences.map((occurrence) => ({
    key: placeholderValueKey(occurrence),
    label: occurrence.occurrence > 1
      ? `${occurrence.rawName} (${occurrence.occurrence}. Vorkommen)`
      : occurrence.rawName,
    filled: false,
    value: undefined,
    defaultValue: occurrence.defaultValue?.trim() ? occurrence.defaultValue.trim() : undefined,
    position: occurrence.start,
  }));

  const optionGroups: TemplateVoiceOptionGroupInfo[] = parseTemplateOptionBrackets(markdown.text)
    .map((bracket) => ({
      options: bracket.options.map((option) => option.raw),
      multiple: bracket.multiple,
      open: true,
      label: bracket.label,
      position: bracket.start,
    }));

  return {
    name: template.name,
    fields,
    optionGroups,
    optionalSentences: optionalSentenceInfos(template.optionalSentences ?? []),
    unused: '',
    needsIntegration: false,
    content,
  };
}

/**
 * Inhalt eines Eingabefelds in eckigen Klammern: `[name]`, `[name=Standard]`.
 *
 * Ausgeschlossen sind:
 * - `/` und `|` → Optionssyntax (`[links/rechts]`, `[a|b]`)
 * - `[` / `]` → Doppelklammern (`[[a/b]]`) und Verschachtelung
 * - Zeilenumbrüche
 *
 * Ein vorangestelltes `[` wird per Lookbehind ausgeschlossen, damit
 * `[[ab]]` nicht als Feld `[ab]` missverstanden wird.
 */
const PLACEHOLDER_SOURCE = '(?<!\\[)\\[([^\\[\\]\\n/|]+?)\\]';

/**
 * Runde Klammern als Feld-Kandidat: `(Schober)`, `(Kinn-Jugulum)`.
 *
 * Bewusst eng gefasst (kurzer Inhalt, keine Zeilenumbrüche, keine runden
 * Klammern im Inhalt, kein `(`/`|`/Buchstabe direkt davor), weil `(…)` im
 * Fließtext normaler Klammerinhalt ist. Erst die Prüfung auf die **eigene
 * Term-Beschriftung** (siehe `findParenLabelFields`) macht daraus ein Feld.
 */
const PAREN_LABEL_FIELD_SOURCE = '(?<![\\p{L}\\p{N}(])\\(([^()\\n|/]{1,60})\\)';

/** Ein Eingabefeld-Bereich im Vorlageninhalt (eckige oder runde Klammern). */
interface FieldSpan {
  start: number;
  end: number;
  /** Inhalt ohne Klammern, getrimmt. */
  inner: string;
}

/**
 * Liest die Beschriftung direkt vor einer runden Klammer.
 *
 *     "Schober: (Schober) cm"        → "Schober"   (Wort vor dem Doppelpunkt)
 *     "Schober (Schober) cm"         → "Schober"   (kein Doppelpunkt)
 *     "a, Ott: (Ott) cm"             → "Ott"
 *     "Befund:\n(Schober) cm"        → "Befund"    (Doppelpunkt der Vorzeile)
 */
function labelBeforeParenthesis(content: string, parenStart: number): string | null {
  const before = content.slice(0, parenStart);
  const colon = before.lastIndexOf(':');
  const end = colon >= 0 ? colon : parenStart;
  const slice = content.slice(0, end);

  let lastSeparator = -1;
  for (const separator of ['\n', '\r', ',', ';', ':', '(', ')', '.', '·']) {
    const index = slice.lastIndexOf(separator);
    if (index > lastSeparator) lastSeparator = index;
  }

  const label = slice.slice(lastSeparator + 1).trim();
  return label || null;
}

/**
 * Findet runde Klammern, die als Eingabefeld gelten: Ihr Inhalt ist (normalisiert)
 * identisch mit der Beschriftung ihres Terms (`Schober: (Schober) cm`).
 *
 * Damit wird die Ausfüll-Schreibweise deterministisch gefüllt und normale
 * Klammerzusätze im Befundtext bleiben unangetastet.
 */
function findParenLabelFields(content: string): FieldSpan[] {
  const result: FieldSpan[] = [];

  for (const match of content.matchAll(new RegExp(PAREN_LABEL_FIELD_SOURCE, 'gu'))) {
    const start = match.index ?? 0;
    const inner = match[1].trim();
    if (!inner) continue;

    const label = labelBeforeParenthesis(content, start);
    if (!label) continue;

    const normalizedLabel = normalizeWord(label);
    if (normalizedLabel.length < 3) continue;
    if (normalizedLabel !== normalizeWord(inner)) continue;

    result.push({ start, end: start + match[0].length, inner });
  }

  return result;
}

/**
 * Sammelt alle Feld-Bereiche einer Vorlage: `[name]` (eckige Klammern) und
 * beschriftungs-wiederholende `(Name)` (runde Klammern), nach Position sortiert.
 */
function collectFieldSpans(content: string): FieldSpan[] {
  const spans: FieldSpan[] = [];

  for (const match of content.matchAll(new RegExp(PLACEHOLDER_SOURCE, 'g'))) {
    const start = match.index ?? 0;
    const inner = match[1].trim();
    if (!inner) continue;
    spans.push({ start, end: start + match[0].length, inner });
  }

  spans.push(...findParenLabelFields(content));
  spans.sort((a, b) => a.start - b.start);

  // Überlappungen verwerfen (z. B. Feld innerhalb einer Optionsklammer).
  const nonOverlapping: FieldSpan[] = [];
  for (const span of spans) {
    const previous = nonOverlapping[nonOverlapping.length - 1];
    if (previous && span.start < previous.end) continue;
    nonOverlapping.push(span);
  }

  return nonOverlapping;
}

/**
 * Triggerwörter, die einen Baustein-Aufruf einleiten.
 *
 * „Briefvorlage“ ist das Aufrufwort für eine Vorlage mit **Abschnitten**
 * (`GLOSSARY.md`); im Erkennungsmuster ein Alias. Die Unterscheidung hat hier
 * bewusst keine Wirkung: Ein Aufruf soll nicht davon abhängen, ob der Autor die
 * Abschnitte schon gepflegt hat.
 *
 * Die Reihenfolge in der Alternation ist **egal** (gegengeprüft): In
 * „Briefvorlage“ liegt vor „vorlage“ keine Wortgrenze, das kürzere Muster kann
 * dort also nicht greifen — und der Ausdruck probiert an jeder Position alle
 * Alternativen durch.
 */
const TRIGGER_SOURCE = '\\b(?:briefvorlage|vorlage|textbaustein|baustein)\\b';

/** Wörter, die zwei Werte trennen ("120 zu 80", "10 bis 20"). */
const CONNECTOR_WORD_SOURCE = '\\b(?:zu|und|bis|durch|auf|plus|sowie|gegen)\\b';

/** Füllwörter zwischen Feldname und Wert ("systolisch ist 120"). */
const NAMED_FILLER_SOURCE = '^(?:ist|sind|beträgt|betragen|gleich|liegt|lag|von|mit|auf|:|=)\\s+';

/** Normalisiert einen Namen für den Vergleich: klein, nur Buchstaben/Ziffern, einfache Leerzeichen. */
function normalizeName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9äöüß]+/gi, ' ')
    .trim();
}

/** Zerlegt einen Namen in Vergleichs-Tokens. */
function nameTokens(value: string): string[] {
  return normalizeName(value).split(' ').filter(Boolean);
}

/**
 * Liest alle `[name]` / `[name=Standard]`-Felder aus einem Vorlageninhalt.
 * Optionsklammern (`[a/b]`, `[[a/b]]`) werden übersprungen.
 *
 * @param options.duplicates Ohne diese Option wird ein mehrfach verwendeter Name
 *   (z. B. `[Wert]` an zwei Stellen) nur einmal geliefert – ausreichend für die
 *   Namenszuordnung. Für das **der Reihe nach** Füllen aller Vorkommen werden
 *   alle gebraucht.
 */
export function parseTemplatePlaceholders(
  content: string,
  options: { duplicates?: boolean } = {},
): TemplatePlaceholder[] {
  const result: TemplatePlaceholder[] = [];
  if (!content) return result;

  const seen = new Set<string>();
  const occurrenceBy = new Map<string, number>();

  for (const span of collectFieldSpans(content)) {
    const eq = span.inner.indexOf('=');
    const rawName = (eq >= 0 ? span.inner.slice(0, eq) : span.inner).trim();
    if (!rawName) continue;

    const name = normalizeName(rawName);
    if (!name) continue;

    const occurrence = (occurrenceBy.get(name) ?? 0) + 1;
    occurrenceBy.set(name, occurrence);

    if (!options.duplicates && seen.has(name)) continue;
    seen.add(name);

    result.push({
      name,
      rawName,
      defaultValue: eq >= 0 ? span.inner.slice(eq + 1).trim() : undefined,
      occurrence,
      start: span.start,
      end: span.end,
    });
  }

  return result;
}

/**
 * Schlüssel für ein Vorkommen: das erste Vorkommen nutzt den nackten Namen,
 * weitere werden mit `#2`, `#3` … unterschieden.
 */
export function placeholderValueKey(placeholder: Pick<TemplatePlaceholder, 'name' | 'occurrence'>): string {
  return placeholder.occurrence > 1 ? `${placeholder.name}#${placeholder.occurrence}` : placeholder.name;
}

/** true, wenn der Vorlageninhalt mindestens ein Eingabefeld enthält. */
export function hasTemplatePlaceholders(content: string): boolean {
  return parseTemplatePlaceholders(content).length > 0;
}

/** Eine Optionsklammer `[a/b]` bzw. `[[a/b/c]]` im Vorlageninhalt. */
export interface TemplateOptionBracket {
  /** Startindex der Klammer. */
  start: number;
  /** Endindex direkt hinter der Klammer. */
  end: number;
  /** Optionen in Reihenfolge der Nennung. */
  options: { raw: string; name: string }[];
  /** `true` = `[[…]]` (mehrere Optionen möglich), `false` = `[…]`. */
  multiple: boolean;
  /**
   * Beschriftung vor der Klammer (z. B. „Mennell-Zeichen“ vor
   * `[positiv/negativ]`). Nur für die Anzeige – sie hilft dem Arzt, die
   * Optionen einzuordnen. `undefined`, wenn kein Doppelpunkt sie trennt.
   */
  label?: string;
}

/** Inhalt einer doppelten Klammer (Mehrfachauswahl). */
const MULTI_OPTION_SOURCE = '\\[\\[([^\\[\\]\\n]+?)\\]\\]';

/** Optionstrenner innerhalb einer Klammer. */
const OPTION_SEPARATOR = /[/|]/;

/**
 * Beschriftung direkt vor einer Optionsklammer („Mennell-Zeichen:“).
 *
 * Gesucht wird der letzte Doppelpunkt vor der Klammer auf derselben Zeile.
 * Steht die Klammer allein am Zeilenanfang, gilt eine mit Doppelpunkt endende
 * Vorzeile als Beschriftung. Ohne Doppelpunkt gibt es keine Beschriftung –
 * normaler Fließtext vor einer Klammer ist kein Kontext.
 */
function optionLabelBefore(content: string, bracketStart: number): string | undefined {
  const lineStart = content.lastIndexOf('\n', bracketStart - 1) + 1;
  const before = content.slice(lineStart, bracketStart);
  const colon = before.lastIndexOf(':');
  if (colon >= 0) {
    const label = before.slice(0, colon).trim();
    if (label) return label;
  }

  if (before.trim() === '' && lineStart > 0) {
    const previousLineStart = content.lastIndexOf('\n', lineStart - 2) + 1;
    const previousLine = content.slice(previousLineStart, lineStart - 1).trim();
    if (previousLine.endsWith(':')) {
      const label = previousLine.slice(0, -1).trim();
      if (label) return label;
    }
  }

  return undefined;
}

/**
 * Liest alle Optionsklammern aus einem Vorlageninhalt.
 *
 * - `[[a/b]]` → Mehrfachauswahl (`multiple: true`)
 * - `[a/b]`, `[a|b]` → Einfachauswahl (`multiple: false`)
 * - `[name]` ohne Trenner ist ein **Eingabefeld** (siehe
 *   `parseTemplatePlaceholders`) und wird hier NICHT geliefert.
 */
export function parseTemplateOptionBrackets(content: string): TemplateOptionBracket[] {
  const result: TemplateOptionBracket[] = [];
  if (!content) return result;

  const toOptions = (inner: string) =>
    inner
      .split(OPTION_SEPARATOR)
      .map((part) => part.trim())
      .filter(Boolean)
      .map((raw) => ({ raw, name: normalizeName(raw) }))
      .filter((option) => option.name.length > 0);

  const build = (
    start: number,
    end: number,
    options: TemplateOptionBracket['options'],
    multiple: boolean,
  ): TemplateOptionBracket => {
    const bracket: TemplateOptionBracket = { start, end, options, multiple };
    const label = optionLabelBefore(content, start);
    if (label) bracket.label = label;
    return bracket;
  };

  const collect = (regex: RegExp, multiple: boolean) => {
    for (const match of content.matchAll(regex)) {
      const options = toOptions(match[1]);
      if (options.length < 2) continue; // kein Trenner → Eingabefeld
      const start = match.index ?? 0;
      result.push(build(start, start + match[0].length, options, multiple));
    }
  };

  // Doppelte Klammern zuerst und deren Inhalt beim einfachen Muster ausblenden,
  // damit `[[a/b]]` nicht zusätzlich als `[a/b]` erscheint (Lookbehind greift nur
  // am Anfang, nicht für das innere Paar).
  const multiSpans: { start: number; end: number }[] = [];
  for (const match of content.matchAll(new RegExp(MULTI_OPTION_SOURCE, 'g'))) {
    const start = match.index ?? 0;
    const options = toOptions(match[1]);
    if (options.length < 2) continue;
    multiSpans.push({ start, end: start + match[0].length });
    result.push(build(start, start + match[0].length, options, true));
  }

  const insideMulti = (index: number) => multiSpans.some((span) => index > span.start && index < span.end);
  for (const match of content.matchAll(new RegExp('(?<!\\[)\\[([^\\[\\]\\n]+?)\\]', 'g'))) {
    const start = match.index ?? 0;
    if (insideMulti(start)) continue;
    const options = toOptions(match[1]);
    if (options.length < 2) continue; // kein Trenner → Eingabefeld
    result.push(build(start, start + match[0].length, options, false));
  }

  return result.sort((a, b) => a.start - b.start);
}

/** Beschriftung vor einer Optionsklammer (z. B. „Mennell-Zeichen:“). */
export interface TemplateOptionLabel {
  /** Normalisierter Name. */
  name: string;
  /** Ursprüngliche Schreibweise. */
  rawName: string;
}

/**
 * Liest die Beschriftungen vor Optionsklammern (z. B. „Mennell-Zeichen:“ vor
 * `[positiv/negativ]`).
 *
 * Sie bekommen beim Einarbeiten keinen Wert, dienen aber als **Endmarke** für
 * benannte Werte: Ohne sie würde „Kinn-Jugulum 12, Mennell-Zeichen positiv“ den
 * ganzen Rest als Wert von `[Kinn-Jugulum]` auffassen.
 */
export function parseOptionLabels(content: string): TemplateOptionLabel[] {
  const labels: TemplateOptionLabel[] = [];
  if (!content) return labels;

  for (const bracket of parseTemplateOptionBrackets(content)) {
    const lineStart = content.lastIndexOf('\n', bracket.start - 1) + 1;
    const before = content.slice(lineStart, bracket.start);
    const colon = before.lastIndexOf(':');
    const raw = (colon >= 0 ? before.slice(0, colon) : before).trim();
    const name = normalizeName(raw);
    if (name.length >= 3) labels.push({ name, rawName: raw });
  }

  return labels;
}

/**
 * Prüft, ob ein angesagter Wert eine Option enthält, und liefert den Rest.
 *
 * Der Wertesplitter hält Zahlengruppen zusammen, deshalb ist „links 5 cm“ EIN
 * Wert („links“ hat keine Ziffer, die 5 wird angehängt). Für die Optionszuordnung
 * muss der Optionsname als Wortfolge abgetrennt werden – der Rest („5 cm“) steht
 * danach wieder für Eingabefelder zur Verfügung.
 *
 * Die Optionswörter dürfen an **jeder** Stelle stehen, nicht nur am Anfang:
 * „rechts 15“ und „15 rechts“ sind gleichwertig (der Arzt kann die Zahl vor oder
 * nach der Auswahl nennen). Verglichen wird wortweise, damit „rechtsseitig“
 * nicht als Option „rechts“ gilt.
 *
 * @returns Rest-String (ggf. leer) bei Treffer, sonst `null`.
 */
function stripOptionPrefix(optionName: string, value: string): string | null {
  const optionTokens = optionName.split(' ').filter(Boolean);
  if (optionTokens.length === 0) return null;

  const words = value.trim().split(/\s+/).filter(Boolean);
  if (words.length < optionTokens.length) return null;

  for (let start = 0; start + optionTokens.length <= words.length; start += 1) {
    let matches = true;
    for (let offset = 0; offset < optionTokens.length; offset += 1) {
      if (normalizeName(words[start + offset]) !== optionTokens[offset]) {
        matches = false;
        break;
      }
    }
    if (!matches) continue;

    return [...words.slice(0, start), ...words.slice(start + optionTokens.length)].join(' ').trim();
  }

  return null;
}

/**
 * Löst Optionsklammern mit den angesagten Werten auf – deterministisch und
 * nach denselben Regeln wie der Options-Modus der Baustein-Anpassung:
 *
 * - `[a/b]` (Einfachauswahl): nur wenn **genau eine** Option exakt passt, sonst
 *   bleibt die Klammer unverändert.
 * - `[[a/b/c]]` (Mehrfachauswahl): alle passenden Optionen, verbunden mit „ und “.
 *
 * Passende Werte werden aus dem Pool entfernt, damit sie nicht zusätzlich in ein
 * Eingabefeld `[name]` rutschen.
 *
 * @param content Vorlageninhalt
 * @param values  angesagte Wertgruppen (z. B. `["links", "5 cm"]`)
 */
export function resolveTemplateOptions(
  content: string,
  values: string[],
): { content: string; remaining: string[] } {
  const pool = [...values];
  let currentPool = pool;
  let result = content;

  // Nach jeder Ersetzung verschieben sich die Indizes → neu einlesen.
  for (;;) {
    let replaced = false;

    for (const bracket of parseTemplateOptionBrackets(result)) {
      const matches: { index: number; option: string }[] = [];
      for (const option of bracket.options) {
        const index = currentPool.findIndex((value) => stripOptionPrefix(option.name, value) !== null);
        if (index >= 0) matches.push({ index, option: option.name });
      }
      if (matches.length === 0) continue;
      // Einfachauswahl: nur bei exakt einem Treffer auflösen (wie im Prompt).
      if (!bracket.multiple && matches.length > 1) continue;

      // Verbrauchte Werte entfernen; ein abgetrennter Rest bleibt im Pool.
      const consumed = new Map<number, string>();
      for (const { index, option } of matches) {
        consumed.set(index, stripOptionPrefix(option, currentPool[index]) ?? '');
      }
      currentPool = currentPool.flatMap((value, index) => {
        if (!consumed.has(index)) return [value];
        const rest = consumed.get(index)!;
        return rest ? [rest] : [];
      });

      const replacement = matches.map((entry) => entry.option).join(' und ');
      result = result.slice(0, bracket.start) + replacement + result.slice(bracket.end);
      replaced = true;
      break;
    }

    if (!replaced) break;
  }

  return { content: result, remaining: currentPool };
}

/**
 * Wandelt Markdown-Fett (`**Text**`) im Vorlageninhalt in echte Formate um und
 * entfernt die Sternchen. Viele Bausteine wurden als Markdown gepflegt; ohne
 * diese Umwandlung erschienen die `**` beim Diktieren wörtlich im Text.
 *
 * Vorhandene Format-Bereiche bleiben erhalten (inhaltsbasiertes Remap).
 */
export function convertTemplateMarkdownBold(
  content: string,
  ranges: RichTextFormatRange[] = [],
): { text: string; ranges: RichTextFormatRange[] } {
  if (!content || !content.includes('**')) {
    return { text: content, ranges };
  }

  const boldSpans: { start: number; end: number }[] = [];
  let text = '';
  let lastIndex = 0;
  let consumed = false;

  for (const match of content.matchAll(/\*\*([^*\n]+?)\*\*/g)) {
    const matchIndex = match.index ?? 0;
    text += content.slice(lastIndex, matchIndex);
    const start = text.length;
    text += match[1];
    boldSpans.push({ start, end: text.length });
    lastIndex = matchIndex + match[0].length;
    consumed = true;
  }

  if (!consumed) return { text: content, ranges };

  text += content.slice(lastIndex);

  const remapped = remapRichTextRangesByContent(content, text, ranges);
  const boldRanges: RichTextFormatRange[] = boldSpans.map((span) => ({
    start: span.start,
    end: span.end,
    bold: true,
    italic: false,
    underline: false,
  }));

  return { text, ranges: [...remapped, ...boldRanges] };
}

/**
 * Setzt die Werte in eine Vorlage ein.
 *
 * - Wert aus `values` hat Vorrang; für mehrfach verwendete Namen wird zuerst der
 *   vorkommensspezifische Schlüssel (`name#2`) probiert, sonst der einfache.
 * - Sonst greift der Standardwert `[name=Standard]`.
 * - Ist beides nicht vorhanden, bleibt das Feld `[name]` stehen, damit
 *   die Lücke sichtbar ist und manuell gefüllt werden kann.
 */
export function fillTemplateContent(content: string, values: Record<string, string>): string {
  if (!content) return content;

  const replacements: { start: number; end: number; text: string }[] = [];
  const occurrenceBy = new Map<string, number>();

  for (const span of collectFieldSpans(content)) {
    const eq = span.inner.indexOf('=');
    const rawName = (eq >= 0 ? span.inner.slice(0, eq) : span.inner).trim();
    if (!rawName) continue;

    const key = normalizeName(rawName);
    if (!key) continue;

    const occurrence = (occurrenceBy.get(key) ?? 0) + 1;
    occurrenceBy.set(key, occurrence);

    const provided = values[occurrence > 1 ? `${key}#${occurrence}` : key] ?? values[key];
    if (provided !== undefined && provided.trim() !== '') {
      replacements.push({ start: span.start, end: span.end, text: provided.trim() });
      continue;
    }

    const defaultValue = eq >= 0 ? span.inner.slice(eq + 1).trim() : undefined;
    if (defaultValue !== undefined && defaultValue !== '') {
      replacements.push({ start: span.start, end: span.end, text: defaultValue });
    }
  }

  // Von hinten ersetzen, damit die Indizes der übrigen Felder gültig bleiben.
  let result = content;
  for (let i = replacements.length - 1; i >= 0; i--) {
    const replacement = replacements[i];
    result = result.slice(0, replacement.start) + replacement.text + result.slice(replacement.end);
  }

  return result;
}

/**
 * Entfernt ein vorangestelltes Beschriftungswort aus einem Wert.
 *
 * Beim Füllen **der Reihe nach** steht das gesprochene Beschriftungswort noch im
 * Wert („schober 5“ → Wert „5“). Wird der Name verhört („schuber 5“), gehört er
 * trotzdem nur zur Zuordnung – in den Befund kommt ausschließlich die Angabe.
 * Deshalb werden führende Wörter, die dem Feldnamen entsprechen oder sehr
 * ähneln, verworfen.
 *
 * Bleibt nichts übrig („nur der Name gesagt“), liefert die Funktion einen leeren
 * String – das Feld bleibt dann sichtbar offen.
 */
function stripLeadingFieldLabel(chunk: string, rawName: string): string {
  const labelTokens = nameTokens(rawName);
  const parts = chunk.trim().split(/\s+/).filter(Boolean);
  if (labelTokens.length === 0 || parts.length === 0) return chunk.trim();

  let index = 0;
  while (
    index < parts.length &&
    index < labelTokens.length &&
    isSimilarWord(parts[index], labelTokens[index])
  ) {
    index += 1;
  }

  if (index > 0) return parts.slice(index).join(' ').trim();

  // Kein ähnlich klingendes Beschriftungswort erkannt. Steht trotzdem ein
  // Wort ohne Ziffer vor einer Ziffer („Schrauber 5“ statt „Schober 5“), ist das
  // fast immer ein zu stark verhörter Name – der beim Reihe-nach-Füllen sonst
  // wörtlich im Befund landen würde.
  if (!/\d/.test(parts[0]) && parts.slice(1).some((part) => /\d/.test(part))) {
    let skip = 0;
    while (skip < parts.length && !/\d/.test(parts[skip])) skip += 1;
    return parts.slice(skip).join(' ').trim();
  }

  return chunk.trim();
}

/** Bereinigt einen erkannten Wert (Füllwörter und Rand-Satzzeichen entfernen). */
function cleanValue(raw: string): string {
  if (!raw) return '';
  let value = raw.replace(/^[\s:=\-–—]+/, '');
  // Füllwort nur einmal am Anfang entfernen.
  value = value.replace(new RegExp(NAMED_FILLER_SOURCE, 'i'), '');
  value = value.replace(/[\s:;,.\/\\\-–—]+$/, '');
  return value.trim();
}

/** Zerlegt einen Wert-Abschnitt in einzelne Wertgruppen ("120 80" → ["120","80"]). */
function splitNumberGroups(segment: string): string[] {
  const tokens = segment.split(/\s+/).filter(Boolean);
  const groups: string[] = [];
  let current: string | null = null;
  let currentHasNumber = false;

  for (const token of tokens) {
    const isNumber = /\d/.test(token);
    // Eine weitere Zahl beginnt einen neuen Wert, wenn der aktuelle schon eine Zahl hat
    // („120 80“), aber nicht, wenn sie dessen Einheit ist („500 mg“).
    if (isNumber && current !== null && currentHasNumber) {
      groups.push(current);
      current = token;
      currentHasNumber = true;
      continue;
    }
    current = current === null ? token : `${current} ${token}`;
    if (isNumber) currentHasNumber = true;
  }

  if (current !== null) groups.push(current);
  return groups;
}

/** Zerlegt den Wert-Ausdruck in einzelne Werte (Trenner: „zu“, „/“, „,“, Zahlen-Grenzen …). */
export function splitTemplateValues(valueText: string): string[] {
  if (!valueText.trim()) return [];

  const connectorRegex = new RegExp(CONNECTOR_WORD_SOURCE, 'gi');
  const withBreaks = valueText
    .replace(connectorRegex, '\u0000')
    .replace(/[/,;]+/g, '\u0000');

  const chunks: string[] = [];
  for (const segment of withBreaks.split('\u0000')) {
    const trimmed = segment.trim();
    if (!trimmed) continue;
    chunks.push(...splitNumberGroups(trimmed));
  }

  return chunks.map((chunk) => cleanValue(chunk)).filter(Boolean);
}

/**
 * Grenze zwischen zwei Listenangaben: Komma/Semikolon + Leerzeichen + Buchstabe
 * („... 5, Ott 7“). Ein Dezimal-Komma steht dagegen ohne Leerzeichen („5,5 cm“)
 * und trennt hier deshalb nicht.
 */
const LIST_BOUNDARY = /[,;]\s+(?=\p{L})/u;

/**
 * Ordnet benannte Werte zu ("systolisch 120 diastolisch 80") und gibt den
 * übrig gebliebenen Text zurück (alles vor dem ersten benannten Feld sowie die
 * Abschnitte hinter einer Beschriftung).
 *
 * `anchors` sind Beschriftungen vor Optionsklammern (z. B. „Mennell-Zeichen“ vor
 * `[positiv/negativ]`). Sie bekommen **keinen** Wert, wirken aber als Endmarke –
 * sonst würde der Wert des vorherigen Feldes die nächste Zeile mitfressen. Der
 * Text hinter einer Beschriftung bleibt für die Optionsauflösung übrig.
 *
 * **Listengrenze:** Der Wert eines erkannten Feldes läuft nur bis zur nächsten
 * `LIST_BOUNDARY`, nicht bis zum nächsten erkannten Namen (oder gar Textende).
 * Wird ein folgender Name verhört und deshalb nicht erkannt („Kinnjugulumabstand“
 * statt „Kinn-Jugulum-Abstand“), landet er sonst komplett im Wert des zuvor
 * erkannten Feldes. Der abgetrennte Rest bleibt in `remaining` erhalten, damit
 * Schritt 3 (der Reihe nach) ihn den übrigen offenen Feldern zuordnen kann.
 */
function extractNamedValues(
  valueText: string,
  placeholders: TemplatePlaceholder[],
  anchors: TemplateOptionLabel[] = [],
): { values: Record<string, string>; remaining: string } {
  const values: Record<string, string> = {};
  const matches: { index: number; start: number; length: number; isAnchor: boolean }[] = [];
  const claimed = new Set<string>();

  for (let i = 0; i < placeholders.length; i++) {
    const placeholder = placeholders[i];
    if (claimed.has(placeholder.name)) continue;
    const found = findNameInText(placeholder.rawName, valueText);
    if (!found) continue;

    matches.push({ index: i, start: found.start, length: found.length, isAnchor: false });
    claimed.add(placeholder.name);
  }

  for (const anchor of anchors) {
    const found = findNameInText(anchor.rawName, valueText);
    if (!found) continue;
    matches.push({ index: -1, start: found.start, length: found.length, isAnchor: true });
  }

  if (matches.length === 0) return { values, remaining: valueText };

  matches.sort((a, b) => a.start - b.start);

  // Text vor dem ersten Treffer bleibt immer erhalten.
  let remaining = valueText.slice(0, matches[0].start);

  for (let m = 0; m < matches.length; m++) {
    const match = matches[m];
    const nextStart = m + 1 < matches.length ? matches[m + 1].start : valueText.length;
    const segment = valueText.slice(match.start + match.length, nextStart);
    const boundary = LIST_BOUNDARY.exec(segment);
    const ownSegment = boundary ? segment.slice(0, boundary.index) : segment;
    const leftoverSegment = boundary ? segment.slice(boundary.index + boundary[0].length) : '';
    const cleaned = cleanValue(ownSegment);

    if (match.isAnchor) {
      // Beschriftung: kein Wert, aber der Rest bleibt für die Optionen übrig.
      if (cleaned) remaining = `${remaining} ${cleaned}`;
    } else if (cleaned) {
      values[placeholders[match.index].name] = cleaned;
    }

    // Hinter der Listengrenze: nicht zugeordnet, aber nicht verloren – geht an
    // die übrigen offenen Felder (Schritt 3) bzw. die Optionsauflösung.
    if (leftoverSegment.trim()) remaining = `${remaining} ${leftoverSegment.trim()}`;
  }

  return { values, remaining: remaining.trim() };
}

/**
 * Sucht einen Feld-/Beschriftungsnamen im diktierten Text. Bindestriche und
 * Unterstriche werden dabei zu beliebigen Trennzeichen: `[Kinn-Jugulum]` findet
 * „kinn jugulum“ und „Kinn-Jugulum“.
 *
 * Passt der Name exakt nicht, wird er **tolerant** gesucht
 * (`findFuzzyNameInText`): Ein verhörtes Wort wie „Schuber“ wird dann dem Feld
 * „Schober“ zugeordnet – der Verhörer dient nur der Zuordnung und landet nicht
 * als Inhalt im Text.
 */
function findNameInText(rawName: string, text: string): { start: number; length: number } | null {
  return findExactNameInText(rawName, text) ?? findFuzzyNameInText(rawName, text);
}

/** Exakte Namenssuche (Groß-/Kleinschreibung egal, Trennzeichen tolerant). */
function findExactNameInText(rawName: string, text: string): { start: number; length: number } | null {
  const escaped = rawName
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('[^\\p{L}\\p{N}]+');
  if (!escaped) return null;

  const regex = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${escaped})(?![\\p{L}\\p{N}])`, 'iu');
  const found = regex.exec(text);
  if (!found || found.index === undefined) return null;

  return { start: found.index + found[0].indexOf(found[1]), length: found[1].length };
}

/**
 * Tolerante Namenssuche für **verhörte** Wörter: Ein einteiliger Feldname wird
 * auch dann gefunden, wenn das Wort um höchstens eine Editier-Operation
 * abweicht („Schuber“ → `Schober`, „Ort“ → `Ott`).
 *
 * Mehrteilige Namen (`[Kinn-Jugulum]`) werden bewusst **nicht** tolerant
 * gesucht – dort wären Fehltreffer zu wahrscheinlich.
 */
function findFuzzyNameInText(rawName: string, text: string): { start: number; length: number } | null {
  const parts = rawName.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (parts.length !== 1) return null;

  const target = parts[0];
  for (const match of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\-]*/gu)) {
    if (!isSimilarWord(match[0], target)) continue;
    const start = match.index ?? 0;
    return { start, length: match[0].length };
  }

  return null;
}

/** Höchstens so viele gesprochene Wörter werden zu einem Namens-Token zusammengezogen. */
const MAX_JOIN_WORDS = 4;

/** Ein Wort der Äußerung mit seiner Fundstelle im Originaltext. */
interface SpokenWord {
  word: string;
  start: number;
  end: number;
}

/**
 * Zerlegt die Äußerung in Vergleichs-Wörter.
 *
 * Getrennt wird an **allem**, was kein Buchstabe und keine Ziffer ist — nicht nur
 * an Leerzeichen. Grund: `normalizeName("MEM-Test")` ergibt `"mem test"`, also
 * *ein* Wort mit Leerzeichen darin. Verglichen mit dem Namens-Token `"mem"`
 * passte das nie, und der Arzt konnte eine Vorlage mit Bindestrich im Namen nicht
 * aufrufen (gemeldet 23.10.2026).
 */
function spokenWordsOf(text: string): SpokenWord[] {
  const words: SpokenWord[] = [];
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = normalizeName(match[0]);
    if (!word) continue;
    const start = match.index ?? 0;
    words.push({ word, start, end: start + match[0].length });
  }
  return words;
}

/**
 * Versucht, ab `start` die Namens-Tokens in den gesprochenen Wörtern zu finden.
 *
 * Drei Schreibweisen zählen, und zwar in **beiden** Richtungen:
 *
 * - **Getrennt:** „MEM Test“ → `mem` + `test`.
 * - **Name zusammengezogen:** Vorlage „MEMtest“, gesprochen „MEM Test“.
 * - **Gesprochen zusammengezogen:** „Memtest“, obwohl der Name zwei Tokens hat.
 *
 * Bewusst **exakt**: Ein Vorlagenname entscheidet, welcher Text eingesetzt wird.
 * Ein Fehltreffer (eine Editier-Operation daneben) würde die falsche Vorlage
 * einfügen — schlimmer als „nicht erkannt“.
 */
function matchNameTokens(
  words: SpokenWord[],
  start: number,
  nameTokens: string[],
): { next: number; last: SpokenWord } | null {
  let spoken = start;
  let index = 0;
  let last: SpokenWord | null = null;

  while (index < nameTokens.length) {
    if (spoken >= words.length) return null;
    const word = words[spoken].word;

    if (word === nameTokens[index]) {
      last = words[spoken];
      spoken += 1;
      index += 1;
      continue;
    }

    // Fall 1: Mehrere Namens-Tokens stecken in EINEM gesprochenen Wort
    // („Memtest“ bei Name „MEM-Test“).
    let joinedName = '';
    let nameSplit = -1;
    for (let k = index; k < nameTokens.length; k += 1) {
      joinedName += nameTokens[k];
      if (joinedName.length > word.length) break;
      if (joinedName === word) {
        nameSplit = k + 1;
        break;
      }
    }
    if (nameSplit > 0) {
      last = words[spoken];
      spoken += 1;
      index = nameSplit;
      continue;
    }

    // Fall 2: EIN Namens-Token steckt in mehreren gesprochenen Wörtern
    // („MEM Test“ bei Name „MEMtest“). Höchstens `MAX_JOIN_WORDS` Wörter
    // zusammenziehen, damit kein langer Satz versehentlich als Name gilt.
    let joinedSpoken = '';
    let spokenSplit = -1;
    for (let k = spoken; k < Math.min(words.length, spoken + MAX_JOIN_WORDS); k += 1) {
      joinedSpoken += words[k].word;
      if (joinedSpoken.length > nameTokens[index].length) break;
      if (joinedSpoken === nameTokens[index]) {
        spokenSplit = k;
        break;
      }
    }
    if (spokenSplit >= 0) {
      last = words[spokenSplit];
      spoken = spokenSplit + 1;
      index += 1;
      continue;
    }

    return null;
  }

  return last ? { next: spoken, last } : null;
}

/** Findet den längsten Vorlagennamen, der am Anfang von `text` steht. */
function matchTemplateByPrefix(
  text: string,
  templates: VoiceTemplate[],
): { template: VoiceTemplate; tokenCount: number; valueStart: number } | null {
  const words = spokenWordsOf(text);

  let best: { template: VoiceTemplate; tokenCount: number; valueStart: number } | null = null;

  for (const template of templates) {
    const tokens = nameTokens(template.name);
    if (tokens.length === 0) continue;

    const match = matchNameTokens(words, 0, tokens);
    if (!match) continue;

    // Mehr Tokens = spezifischerer Name („MEM Test Kurzform“ schlägt „MEM“).
    if (!best || tokens.length > best.tokenCount) {
      best = { template, tokenCount: tokens.length, valueStart: match.last.end };
    }
  }

  return best;
}

/**
 * Erkennt einen Vorlagen-Sprachbefehl in einer Diktat-Äußerung.
 *
 * Gibt `null` zurück, wenn kein Triggerwort vorkommt oder kein **bekannter**
 * Vorlagenname direkt auf das Triggerwort folgt – dann ist die Äußerung
 * normaler Diktattext und bleibt unverändert.
 */
export function parseTemplateVoiceCommand(
  utterance: string,
  templates: VoiceTemplate[],
): TemplateVoiceCommandResult | null {
  if (!utterance || !utterance.trim() || !templates || templates.length === 0) return null;

  const triggerRegex = new RegExp(TRIGGER_SOURCE, 'i');
  const trigger = triggerRegex.exec(utterance);
  if (!trigger || trigger.index === undefined) return null;

  const before = utterance.slice(0, trigger.index);
  const afterTrigger = utterance
    .slice(trigger.index + trigger[0].length)
    .replace(/^[\s,:.\-–—]+/, '');

  if (!afterTrigger) return null;

  const match = matchTemplateByPrefix(afterTrigger, templates);
  if (!match) return null;

  const templateText = afterTrigger.slice(match.valueStart).trim();

  // Schritt 0: Markdown-Fett des Bausteins in echte Formate umwandeln
  // (`**Beschreibung:**` → fett, ohne Sternchen im Text).
  const markdown = convertTemplateMarkdownBold(
    match.template.content,
    match.template.formatRanges ?? [],
  );
  const valueText = templateText;

  // Schritt 1: benannte Werte („systolisch 120“) zuordnen – noch am Rohtext,
  // weil dafür Namen und Werte zusammen betrachtet werden müssen. Beschriftungen
  // vor Optionsklammern beenden den Wert der vorherigen Zeile und halten ihren
  // eigenen Text für die Optionsauflösung frei.
  const initialPlaceholders = parseTemplatePlaceholders(markdown.text);
  const optionLabels = parseOptionLabels(markdown.text);
  const values: Record<string, string> = {};
  let leftoverText = valueText;

  if (initialPlaceholders.length > 0 && valueText) {
    const named = extractNamedValues(valueText, initialPlaceholders, optionLabels);
    Object.assign(values, named.values);
    leftoverText = named.remaining;
  } else if (optionLabels.length > 0 && valueText) {
    // Keine Felder, nur Optionen: Beschriftungen trotzdem als Endmarken nutzen,
    // damit nur der Text hinter der Beschriftung in die Option fließt.
    const named = extractNamedValues(valueText, [], optionLabels);
    leftoverText = named.remaining;
  }

  // Schritt 2: Optionsklammern auflösen (`[links/rechts]` → „links“). Passende
  // Werte werden dabei verbraucht, damit sie nicht zusätzlich in ein Feld rutschen.
  let pool = splitTemplateValues(leftoverText);
  const initialPoolSize = pool.length;
  const optionResolved = resolveTemplateOptions(markdown.text, pool);
  let workingContent = optionResolved.content;
  pool = optionResolved.remaining;
  const workingRanges = remapRichTextRangesByContent(markdown.text, workingContent, markdown.ranges);

  // Positionen der Felder im **Original**-Inhalt: `workingContent` verschiebt die
  // Indizes durch die Optionsauflösung, die Anzeige soll aber mit den
  // Optionspositionen (beide in `markdown.text`) sortierbar sein.
  const sourceOccurrences = parseTemplatePlaceholders(markdown.text, { duplicates: true });

  // Schritt 3: verbleibende Werte der Reihe nach in die Eingabefelder `[name]`.
  // Mehrfach vorkommende Namen („Bei Aufnahme [Wert], vor Entlassung [Wert]“)
  // werden der Reihe nach gefüllt: `wert`, `wert#2`, `wert#3` …
  const occurrences = parseTemplatePlaceholders(workingContent, { duplicates: true });
  const placeholders = parseTemplatePlaceholders(workingContent);
  for (const occurrence of occurrences) {
    const key = placeholderValueKey(occurrence);
    if (values[key] !== undefined) continue;
    const chunk = pool.shift();
    if (!chunk) continue;
    // Ein vorangestelltes (ggf. verhörtes) Beschriftungswort gehört nicht in den
    // Text: „schuber 5“ → „5“. Bleibt nichts übrig, bleibt das Feld offen.
    const value = stripLeadingFieldLabel(chunk, occurrence.rawName);
    if (value) values[key] = value;
  }

  // Reste trennen: Wertartige Angaben (mit Ziffer) werden NICHT angehängt,
  // sondern gemeldet – für sie ist eine Zahl im Fließtext nicht brauchbar.
  // Übriger Fließtext bleibt im Textfluss erhalten.
  const isValueChunk = (chunk: string) => /\d/.test(chunk);

  const hasPlaceholders = placeholders.length > 0;
  // Nur horizontale Ränder trimmen: leere Zeilen am Anfang der Vorlage sind
  // Absicht ("Baustein soll mit einem Absatz beginnen") und müssen beim
  // Einsetzen erhalten bleiben.
  const filledContent = trimHorizontalWhitespace(fillTemplateContent(workingContent, values));
  // Formate des Bausteins auf den gefüllten Text übertragen (inhaltsbasiert,
  // damit Einschübe durch Werte die Bereiche nicht verschieben).
  const formatRanges = workingRanges.length > 0
    ? remapRichTextRangesByContent(workingContent, filledContent, workingRanges)
    : [];

  // Für die KI-Integration zählen nur die noch nicht verbrauchten Angaben.
  // Wurde nichts verbraucht, bleibt der Originalwortlaut erhalten („120 zu 80“
  // statt „120 80“) – das ist für das Modell die bessere Eingabe.
  const remainingValues = (pool.length === initialPoolSize ? leftoverText : pool.join(' ')).trim();
  const needsIntegration = !hasPlaceholders && remainingValues.length > 0;

  // Was die KI noch einbaut, ist NICHT „nicht eingebaut“.
  const unusedChunks = needsIntegration ? [] : pool.filter(isValueChunk);
  const proseChunks = pool.filter((chunk) => !isValueChunk(chunk));

  // Anzeige-Sicht auf das Ergebnis: welche Felder die Vorlage erwartet und was
  // davon gefüllt wurde, sowie der Auflösungsstatus der Optionsklammern.
  // Bewusst hier und nicht in der UI berechnet – so kann die Anzeige nicht von
  // dem abweichen, was tatsächlich eingesetzt wurde.
  const fields: TemplateVoiceFieldInfo[] = occurrences.map((occurrence, index) => {
    const key = placeholderValueKey(occurrence);
    const value = values[key];
    const filled = value !== undefined && value.trim() !== '';
    const defaultValue = occurrence.defaultValue?.trim() ? occurrence.defaultValue.trim() : undefined;
    return {
      key,
      label: occurrence.occurrence > 1
        ? `${occurrence.rawName} (${occurrence.occurrence}. Vorkommen)`
        : occurrence.rawName,
      filled,
      value: filled ? value : undefined,
      defaultValue,
      position: sourceOccurrences[index]?.start ?? occurrence.start,
    };
  });

  const optionKey = (bracket: TemplateOptionBracket) =>
    bracket.options.map((option) => option.name).join('|');

  // Eine aufgelöste Klammer verschwindet aus dem Text. Was danach noch als
  // Klammer in `filledContent` steht, wurde nicht aufgelöst (bleibt offen).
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
    templateId: match.template.id,
    templateName: match.template.name,
    filledContent,
    before: before.trim(),
    // Ohne Felder wird der gesamte Rest-Text zur LLM-Integration übergeben,
    // nicht als Fließtext angehängt.
    after: hasPlaceholders ? proseChunks.join(' ') : '',
    unused: unusedChunks.join(' '),
    needsIntegration,
    valueText: remainingValues,
    rawValueText: valueText,
    formatRanges,
    values,
    fields,
    optionGroups,
    // Beim reinen Aufruf („Vorlage Anamnese“) ist noch kein Satz gewählt – die
    // Auswahl passiert im Füll-Modus.
    optionalSentences: optionalSentenceInfos(match.template.optionalSentences ?? []),
  };
}

/**
 * Baut den beim Einsetzen anzuhängenden Text eines Vorlagen-Befehls: Fließtext
 * vor dem Befehl, gefüllter Baustein und Fließtext danach – in dieser
 * Reihenfolge. Zwischen zwei Teilen steht kein Trenner, wenn der bisherige Text
 * schon mit Leerraum endet oder der neue Teil mit Leerraum beginnt.
 */
export function templateVoiceBlockText(command: TemplateVoiceCommandResult): string {
  const parts = [command.before, command.filledContent, command.after]
    .map((part) => trimHorizontalWhitespace(part))
    .filter((part) => part !== '');
  return parts.reduce((acc, part) => {
    const separator = !acc || /[\s]$/.test(acc) || /^\s/.test(part) ? '' : ' ';
    return `${acc}${separator}${part}`;
  }, '');
}

/**
 * `true`, wenn genau dieser Bausteinblock **irgendwo** in `existing` steht.
 *
 * Der Dopplungs-Schutz: Nennt der Arzt denselben Baustein erneut, nachdem er
 * schon eingesetzt wurde (z. B. um eine offene Optionsklammer nachzutragen),
 * darf die ganze Vorlage nicht ein zweites Mal im Text landen.
 *
 * „Auffindbar“ statt „am Ende“: Bei einer **Briefvorlage** stehen die gewählten
 * Sätze an ihren Abschnitten, also mitten im Text — ein „am Ende“-Vergleich
 * träfe dort nie zu (siehe `docs/adr/0003-saetze-ans-abschnittsende.md`). Die
 * frühere Regel `isTemplateBlockAtTail` ist darin enthalten und entfallen.
 *
 * Gesucht wird der Block als Ganzes. Findet ihn das nicht (etwa weil der Text
 * inzwischen normalisiert wurde), greift in `app/page.tsx`
 * `findInsertedTemplateBlock` mit wortweisem Vergleich.
 */
export function isTemplateBlockPresent(existing: string, block: string): boolean {
  if (!existing || !block.trim()) return false;
  return existing.includes(block.trim());
}

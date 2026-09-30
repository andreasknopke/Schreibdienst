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
 * **Abgrenzung zur Optionensyntax** (siehe `prompts/templates/adapt-base.ts`):
 *
 * | Schreibweise | Bedeutung |
 * |---|---|
 * | `[[a/b/c]]` | Mehrfachauswahl (mehrere Optionen möglich) |
 * | `[a/b]` (mit `/` oder `|`) | Einfachauswahl (genau eine Option) |
 * | `[name]` / `[name=Standard]` | **Eingabefeld** für angesagte Werte |
 *
 * Damit gibt es EIN Klammer-System: `[…]` ist immer „hier wird eingesetzt“,
 * die Frage ist nur woher (Diktat-Option vs. freier Wert). `{…}` wird nicht mehr
 * verwendet (der frühere Wiederholungs-Absatzmarker ist abgeschafft).
 *
 * **Zwei Wege (Hybrid):**
 *
 * 1. Hat die Vorlage `[…]`-Felder, werden die Werte **deterministisch**
 *    eingesetzt (`needsIntegration === false`) – kein LLM, exakt vorhersagbar.
 * 2. Hat sie keine Felder, wird der rohe Vorlagentext eingefügt und die Werte
 *    werden vom Aufrufer **per LLM** in die passenden Stellen eingebaut
 *    (`needsIntegration === true`, `valueText` enthält die Angaben).
 *
 * Werte werden – wenn möglich – **benannt** zugeordnet (`systolisch 120`), sonst
 * **der Reihe nach** an die Felder verteilt (`120 zu 80`). Reste, die wie
 * ein Wert aussehen (Zahl enthalten), werden **nicht** angehängt, sondern in
 * `unused` gemeldet (Anzeige „Nicht eingebaut“). Übriger Fließtext bleibt im
 * Textfluss (`after`).
 */

import { remapRichTextRangesByContent, type RichTextFormatRange } from '@/lib/richTextFormatting';

/** Vorlage, wie sie für die Erkennung benötigt wird (Teilmenge von `Template`). */
export interface VoiceTemplate {
  id: number;
  name: string;
  content: string;
  /** Fett/Kursiv/Unterstrichen-Bereiche des Bausteins (relativ zu `content`). */
  formatRanges?: RichTextFormatRange[];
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
   * `true`, wenn die Vorlage keine `[…]`-Felder hat und die Angaben daher per
   * LLM eingebaut werden müssen.
   */
  needsIntegration: boolean;
  /** Die angesagten Werte im Original (Eingabe für die LLM-Integration). */
  valueText: string;
  /**
   * Formate des Bausteins, relativ zu `filledContent`. Beim Einfügen müssen sie
   * um die Position des Bausteins im Feld verschoben werden.
   */
  formatRanges: RichTextFormatRange[];
  /** Feld-Schlüssel → eingesetzter Wert. */
  values: Record<string, string>;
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

/** Triggerwörter, die einen Vorlagen-Aufruf einleiten. */
const TRIGGER_SOURCE = '\\b(?:vorlage|textbaustein|baustein)\\b';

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
  const regex = new RegExp(PLACEHOLDER_SOURCE, 'g');
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    const inner = match[1].trim();
    if (!inner) continue;

    const eq = inner.indexOf('=');
    const rawName = (eq >= 0 ? inner.slice(0, eq) : inner).trim();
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
      defaultValue: eq >= 0 ? inner.slice(eq + 1).trim() : undefined,
      occurrence,
      start: match.index,
      end: match.index + match[0].length,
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

/** true, wenn der Vorlageninhalt mindestens ein Eingabefeld `[…]` enthält. */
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
}

/** Inhalt einer doppelten Klammer (Mehrfachauswahl). */
const MULTI_OPTION_SOURCE = '\\[\\[([^\\[\\]\\n]+?)\\]\\]';

/** Optionstrenner innerhalb einer Klammer. */
const OPTION_SEPARATOR = /[/|]/;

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

  const collect = (regex: RegExp, multiple: boolean) => {
    for (const match of content.matchAll(regex)) {
      const options = toOptions(match[1]);
      if (options.length < 2) continue; // kein Trenner → Eingabefeld
      const start = match.index ?? 0;
      result.push({ start, end: start + match[0].length, options, multiple });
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
    result.push({ start, end: start + match[0].length, options, multiple: true });
  }

  const insideMulti = (index: number) => multiSpans.some((span) => index > span.start && index < span.end);
  for (const match of content.matchAll(new RegExp('(?<!\\[)\\[([^\\[\\]\\n]+?)\\]', 'g'))) {
    const start = match.index ?? 0;
    if (insideMulti(start)) continue;
    const options = toOptions(match[1]);
    if (options.length < 2) continue; // kein Trenner → Eingabefeld
    result.push({ start, end: start + match[0].length, options, multiple: false });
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
 * Prüft, ob ein angesagter Wert mit einer Option beginnt, und liefert den Rest.
 *
 * Der Wertesplitter hält Zahlengruppen zusammen, deshalb ist „links 5 cm“ EIN
 * Wert („links“ hat keine Ziffer, die 5 wird angehängt). Für die Optionszuordnung
 * muss der Optionsname als Wort-Präfix abgetrennt werden – der Rest („5 cm“)
 * steht danach wieder für Eingabefelder zur Verfügung.
 *
 * @returns Rest-String (ggf. leer) bei Treffer, sonst `null`.
 */
function stripOptionPrefix(optionName: string, value: string): string | null {
  const words = value.trim().split(/\s+/).filter(Boolean);
  let accumulated = '';

  for (let index = 0; index < words.length; index += 1) {
    accumulated = accumulated
      ? `${accumulated} ${normalizeName(words[index])}`
      : normalizeName(words[index]);

    if (accumulated === optionName) {
      return words.slice(index + 1).join(' ');
    }
    if (!optionName.startsWith(`${accumulated} `)) {
      return null;
    }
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

  const regex = new RegExp(PLACEHOLDER_SOURCE, 'g');
  const occurrenceBy = new Map<string, number>();

  return content.replace(regex, (full, innerRaw: string) => {
    const inner = String(innerRaw).trim();
    if (!inner) return full;

    const eq = inner.indexOf('=');
    const rawName = (eq >= 0 ? inner.slice(0, eq) : inner).trim();
    if (!rawName) return full;

    const key = normalizeName(rawName);
    const occurrence = (occurrenceBy.get(key) ?? 0) + 1;
    occurrenceBy.set(key, occurrence);

    const provided = values[occurrence > 1 ? `${key}#${occurrence}` : key] ?? values[key];
    if (provided !== undefined && provided.trim() !== '') return provided.trim();

    const defaultValue = eq >= 0 ? inner.slice(eq + 1).trim() : undefined;
    if (defaultValue !== undefined && defaultValue !== '') return defaultValue;

    return full;
  });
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
 * Ordnet benannte Werte zu ("systolisch 120 diastolisch 80") und gibt den
 * übrig gebliebenen Text zurück (alles vor dem ersten benannten Feld sowie die
 * Abschnitte hinter einer Beschriftung).
 *
 * `anchors` sind Beschriftungen vor Optionsklammern (z. B. „Mennell-Zeichen“ vor
 * `[positiv/negativ]`). Sie bekommen **keinen** Wert, wirken aber als Endmarke –
 * sonst würde der Wert des vorherigen Feldes die nächste Zeile mitfressen. Der
 * Text hinter einer Beschriftung bleibt für die Optionsauflösung übrig.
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
    const cleaned = cleanValue(valueText.slice(match.start + match.length, nextStart));
    if (!cleaned) continue;

    if (match.isAnchor) {
      // Beschriftung: kein Wert, aber der Rest bleibt für die Optionen übrig.
      remaining = `${remaining} ${cleaned}`;
      continue;
    }

    values[placeholders[match.index].name] = cleaned;
  }

  return { values, remaining: remaining.trim() };
}

/**
 * Sucht einen Feld-/Beschriftungsnamen im diktierten Text. Bindestriche und
 * Unterstriche werden dabei zu beliebigen Trennzeichen: `[Kinn-Jugulum]` findet
 * „kinn jugulum“ und „Kinn-Jugulum“.
 */
function findNameInText(rawName: string, text: string): { start: number; length: number } | null {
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

/** Findet den längsten Vorlagennamen, der am Anfang von `text` steht. */
function matchTemplateByPrefix(
  text: string,
  templates: VoiceTemplate[],
): { template: VoiceTemplate; tokenCount: number; valueStart: number } | null {
  const words = [...text.matchAll(/\S+/g)].map((m) => ({
    word: normalizeName(m[0]),
    start: m.index ?? 0,
    end: (m.index ?? 0) + m[0].length,
  }));

  let best: { template: VoiceTemplate; tokenCount: number; valueStart: number } | null = null;

  for (const template of templates) {
    const tokens = nameTokens(template.name);
    if (tokens.length === 0 || tokens.length > words.length) continue;

    let matchesAll = true;
    for (let i = 0; i < tokens.length; i++) {
      if (words[i].word !== tokens[i]) {
        matchesAll = false;
        break;
      }
    }
    if (!matchesAll) continue;

    if (!best || tokens.length > best.tokenCount) {
      best = { template, tokenCount: tokens.length, valueStart: words[tokens.length - 1].end };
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

  // Schritt 3: verbleibende Werte der Reihe nach in die Eingabefelder `[name]`.
  // Mehrfach vorkommende Namen („Bei Aufnahme [Wert], vor Entlassung [Wert]“)
  // werden der Reihe nach gefüllt: `wert`, `wert#2`, `wert#3` …
  const occurrences = parseTemplatePlaceholders(workingContent, { duplicates: true });
  const placeholders = parseTemplatePlaceholders(workingContent);
  for (const occurrence of occurrences) {
    const key = placeholderValueKey(occurrence);
    if (values[key] !== undefined) continue;
    const chunk = pool.shift();
    if (chunk) values[key] = chunk;
  }

  // Reste trennen: Wertartige Angaben (mit Ziffer) werden NICHT angehängt,
  // sondern gemeldet – für sie ist eine Zahl im Fließtext nicht brauchbar.
  // Übriger Fließtext bleibt im Textfluss erhalten.
  const isValueChunk = (chunk: string) => /\d/.test(chunk);

  const hasPlaceholders = placeholders.length > 0;
  const filledContent = fillTemplateContent(workingContent, values).trim();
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
    formatRanges,
    values,
  };
}

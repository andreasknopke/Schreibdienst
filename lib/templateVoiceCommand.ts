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
 * Die Vorlage definiert ihre Eingabefelder mit geschweiften Klammern:
 *
 *     "RR {systolisch}/{diastolisch} mmHg"
 *     "Puls {puls=72}/min"            → Standardwert 72, wenn nichts gesagt wird
 *
 * Werte werden – wenn möglich – **benannt** zugeordnet (`systolisch 120`), sonst
 * **der Reihe nach** an die Platzhalter verteilt (`120 zu 80`). Überschüssige
 * Angaben werden hinten wieder angehängt, damit nichts verloren geht.
 */

/** Vorlage, wie sie für die Erkennung benötigt wird (Teilmenge von `Template`). */
export interface VoiceTemplate {
  id: number;
  name: string;
  content: string;
}

export interface TemplatePlaceholder {
  /** Normalisierter Schlüssel (klein, einfache Leerzeichen). */
  name: string;
  /** Ursprünglicher Name, wie in der Vorlage geschrieben. */
  rawName: string;
  /** Standardwert aus `{name=Standard}`. */
  defaultValue?: string;
  /** Startindex von `{` im Vorlageninhalt. */
  start: number;
  /** Endindex direkt hinter `}`. */
  end: number;
}

export interface TemplateVoiceCommandResult {
  templateId: number;
  templateName: string;
  /** Text der Vorlage mit eingesetzten Werten. */
  filledContent: string;
  /** Text vor dem Befehl (bleibt unverändert erhalten). */
  before: string;
  /** Nicht zuordenbare Rest-Angaben (werden hinten angehängt). */
  after: string;
  /** Platzhalter-Schlüssel → eingesetzter Wert. */
  values: Record<string, string>;
}

/** Inhalt einer geschweiften Klammer: kein `{`, `}`, `[`, `]` und kein Zeilenumbruch. */
const PLACEHOLDER_SOURCE = '\\{([^{}\\[\\]\\n]+?)\\}';

/** Triggerwörter, die einen Vorlagen-Aufruf einleiten. */
const TRIGGER_SOURCE = '\\b(?:vorlage|textbaustein|baustein)\\b';

/** Wörter, die zwei Werte trennen ("120 zu 80", "10 bis 20"). */
const CONNECTOR_WORD_SOURCE = '\\b(?:zu|und|bis|durch|auf|plus|sowie|gegen)\\b';

/** Füllwörter zwischen Platzhaltername und Wert ("systolisch ist 120"). */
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
 * Liest alle `{name}` / `{name=Standard}`-Platzhalter aus einem Vorlageninhalt.
 * Doppelte Namen werden nur einmal geliefert (der erste Treffer bestimmt Position
 * und Standardwert).
 */
export function parseTemplatePlaceholders(content: string): TemplatePlaceholder[] {
  const result: TemplatePlaceholder[] = [];
  if (!content) return result;

  const seen = new Set<string>();
  const regex = new RegExp(PLACEHOLDER_SOURCE, 'g');
  let match: RegExpExecArray | null;

  while ((match = regex.exec(content)) !== null) {
    const inner = match[1].trim();
    if (!inner) continue;

    const eq = inner.indexOf('=');
    const rawName = (eq >= 0 ? inner.slice(0, eq) : inner).trim();
    if (!rawName) continue;

    const name = normalizeName(rawName);
    if (!name || seen.has(name)) continue;
    seen.add(name);

    result.push({
      name,
      rawName,
      defaultValue: eq >= 0 ? inner.slice(eq + 1).trim() : undefined,
      start: match.index,
      end: match.index + match[0].length,
    });
  }

  return result;
}

/** true, wenn der Vorlageninhalt mindestens ein Eingabefeld `{…}` enthält. */
export function hasTemplatePlaceholders(content: string): boolean {
  return parseTemplatePlaceholders(content).length > 0;
}

/**
 * Setzt die Werte in eine Vorlage ein.
 *
 * - Wert aus `values` hat Vorrang.
 * - Sonst greift der Standardwert `{name=Standard}`.
 * - Ist beides nicht vorhanden, bleibt der Platzhalter `{name}` stehen, damit
 *   die Lücke sichtbar ist und manuell gefüllt werden kann.
 */
export function fillTemplateContent(content: string, values: Record<string, string>): string {
  if (!content) return content;

  const regex = new RegExp(PLACEHOLDER_SOURCE, 'g');
  return content.replace(regex, (full, innerRaw: string) => {
    const inner = String(innerRaw).trim();
    if (!inner) return full;

    const eq = inner.indexOf('=');
    const rawName = (eq >= 0 ? inner.slice(0, eq) : inner).trim();
    if (!rawName) return full;

    const key = normalizeName(rawName);
    const provided = values[key];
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
 * übrig gebliebenen Text zurück (alles vor dem ersten benannten Platzhalter).
 */
function extractNamedValues(
  valueText: string,
  placeholders: TemplatePlaceholder[],
): { values: Record<string, string>; remaining: string } {
  const values: Record<string, string> = {};
  const matches: { index: number; start: number; length: number }[] = [];
  const claimed = new Set<string>();

  for (let i = 0; i < placeholders.length; i++) {
    const placeholder = placeholders[i];
    if (claimed.has(placeholder.name)) continue;
    const escaped = placeholder.rawName
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s+');
    if (!escaped) continue;

    const regex = new RegExp(`(?:^|[^\\p{L}\\p{N}])(${escaped})(?![\\p{L}\\p{N}])`, 'iu');
    const found = regex.exec(valueText);
    if (!found || found.index === undefined) continue;

    const nameStart = found.index + found[0].indexOf(found[1]);
    matches.push({ index: i, start: nameStart, length: found[1].length });
    claimed.add(placeholder.name);
  }

  if (matches.length === 0) return { values, remaining: valueText };

  matches.sort((a, b) => a.start - b.start);

  const firstStart = matches[0].start;
  for (let m = 0; m < matches.length; m++) {
    const match = matches[m];
    const nextStart = m + 1 < matches.length ? matches[m + 1].start : valueText.length;
    const raw = valueText.slice(match.start + match.length, nextStart);
    const cleaned = cleanValue(raw);
    if (!cleaned) continue;
    values[placeholders[match.index].name] = cleaned;
  }

  return { values, remaining: valueText.slice(0, firstStart) };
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

  const valueText = afterTrigger.slice(match.valueStart).trim();
  const placeholders = parseTemplatePlaceholders(match.template.content);

  const values: Record<string, string> = {};
  let remainingValueText = valueText;

  if (placeholders.length > 0 && valueText) {
    const named = extractNamedValues(valueText, placeholders);
    Object.assign(values, named.values);
    remainingValueText = named.remaining;
  }

  const leftoverChunks = placeholders.length > 0 ? splitTemplateValues(remainingValueText) : [];
  for (const placeholder of placeholders) {
    if (values[placeholder.name] !== undefined) continue;
    const chunk = leftoverChunks.shift();
    if (chunk) values[placeholder.name] = chunk;
  }

  // Ohne Platzhalter ist der gesamte Rest-Text freier Anhang.
  const after = placeholders.length > 0 ? leftoverChunks.join(' ') : valueText;

  return {
    templateId: match.template.id,
    templateName: match.template.name,
    filledContent: fillTemplateContent(match.template.content, values).trim(),
    before: before.trim(),
    after,
    values,
  };
}

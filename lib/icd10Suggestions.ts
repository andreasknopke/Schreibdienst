/**
 * ICD-10-Vorschläge — Typen und robustes Parsen der LLM-Antwort.
 *
 * Die Route `app/api/icd10-suggestions` bittet das Modell um eine JSON-Liste.
 * Modelle liefern aber nicht immer reines JSON: Codeblöcke, Einleitungen oder
 * ein Array ohne Objekt-Wrapper kommen vor. `parseIcd10Suggestions` kapselt
 * diese Eigenheiten an einer Stelle, damit die Route dünn bleibt und das
 * Verhalten ohne LLM testbar ist.
 *
 * Ein Vorschlag ist bewusst klein: Code + offizielle Bezeichnung + optionaler
 * Beleg aus dem Text. Eine Auswahl im UI ist vorerst wirkungslos.
 */

export interface Icd10Suggestion {
  /** ICD-10-GM-Code, z. B. `I10` oder `E11.9`. */
  code: string;
  /** Offizielle deutsche Bezeichnung (kurz). Leer, wenn das Modell keine liefert. */
  label: string;
  /** Knapper Beleg aus dem Dokumenttext, warum der Code passt. */
  reason?: string;
}

/** Höchstens so viele Vorschläge werden behalten (Modell-Ausreißer begrenzen). */
const MAX_SUGGESTIONS = 20;

/** Großbuchstabe + zwei Ziffern, optional Punkt + ein bis zwei Stellen. */
const CODE_PATTERN = /^[A-Z]\d{2}(?:\.[0-9A-Z]{1,2})?$/;

/** Entfernt Markdown-Codeblock-Fences und trimmt. */
function stripFences(raw: string): string {
  return raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
}

/** Liefert den ersten nicht-leeren String unter den angegebenen Schlüsseln. */
function pickString(obj: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/** Normiert einen einzelnen Modell-Eintrag; `null` = unbrauchbar. */
function toSuggestion(entry: unknown): Icd10Suggestion | null {
  if (typeof entry === 'string') {
    // Fallback-Form: "I10 - Essentielle Hypertonie"
    const match = entry.trim().match(/^([A-Za-z]\d{2}(?:\.[0-9A-Za-z]{1,2})?)\s*[-–—:|]?\s*(.*)$/);
    if (!match) return null;
    const code = match[1].toUpperCase();
    if (!CODE_PATTERN.test(code)) return null;
    return { code, label: match[2].trim() };
  }

  if (entry && typeof entry === 'object') {
    const obj = entry as Record<string, unknown>;
    const rawCode = pickString(obj, ['code', 'icd10', 'icd', 'icdCode']);
    const code = rawCode.toUpperCase().replace(/\s+/g, '');
    if (!CODE_PATTERN.test(code)) return null;

    const label = pickString(obj, ['label', 'bezeichnung', 'title', 'text', 'name']);
    const reason = pickString(obj, ['reason', 'begruendung', 'begründung', 'hint', 'rationale']);
    return reason ? { code, label, reason } : { code, label };
  }

  return null;
}

/** Entfernt doppelte Codes (erster Treffer gewinnt) und begrenzt die Anzahl. */
function dedupe(entries: Icd10Suggestion[]): Icd10Suggestion[] {
  const seen = new Set<string>();
  const result: Icd10Suggestion[] = [];
  for (const entry of entries) {
    if (seen.has(entry.code)) continue;
    seen.add(entry.code);
    result.push(entry);
  }
  return result.slice(0, MAX_SUGGESTIONS);
}

/** Normiert eine bereits geparste Liste (exportiert für Tests). */
export function normalizeIcd10Suggestions(entries: unknown[]): Icd10Suggestion[] {
  const result: Icd10Suggestion[] = [];
  for (const entry of entries) {
    const suggestion = toSuggestion(entry);
    if (suggestion) result.push(suggestion);
  }
  return dedupe(result);
}

/** Versucht, reinen JSON-Text zu lesen (Objekt mit Liste oder nacktes Array). */
function tryParseJson(text: string): Icd10Suggestion[] {
  try {
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed)
      ? parsed
      : parsed?.suggestions ?? parsed?.codes ?? parsed?.icd10 ?? parsed?.vorschlaege;
    if (Array.isArray(list)) return normalizeIcd10Suggestions(list);
  } catch {
    /* weiter mit den Fallbacks */
  }
  return [];
}

/** Letzter Fallback: Zeilen wie "I10 – Essentielle Hypertonie". */
function parseLooseLines(text: string): Icd10Suggestion[] {
  const matches = text.matchAll(
    /^\s*(?:[-*•]\s*)?([A-Z]\d{2}(?:\.[0-9A-Z]{1,2})?)\b\s*[-–—:|]?\s*(.*)$/gim,
  );
  const entries: unknown[] = [];
  for (const match of matches) {
    entries.push({ code: match[1], label: match[2] });
  }
  return normalizeIcd10Suggestions(entries);
}

/**
 * Parst die rohe LLM-Antwort zu einer Liste von ICD-10-Vorschlägen.
 *
 * Reihenfolge der Versuche:
 *  1. reines JSON (Objekt mit `suggestions` oder nacktes Array)
 *  2. JSON-Objekt irgendwo im Text
 *  3. Array irgendwo im Text (auch einzelne `{…}`-Chunks)
 *  4. Zeilenweiser Fallback "CODE – Bezeichnung"
 */
export function parseIcd10Suggestions(raw: string): Icd10Suggestion[] {
  const text = stripFences(raw || '');
  if (!text) return [];

  const fromJson = tryParseJson(text);
  if (fromJson.length > 0) return fromJson;

  const objectStart = text.indexOf('{');
  const objectEnd = text.lastIndexOf('}');
  if (objectStart >= 0 && objectEnd > objectStart) {
    const fromObject = tryParseJson(text.slice(objectStart, objectEnd + 1));
    if (fromObject.length > 0) return fromObject;
  }

  const arrayStart = text.indexOf('[');
  const arrayEnd = text.lastIndexOf(']');
  if (arrayStart >= 0 && arrayEnd > arrayStart) {
    const chunk = text.slice(arrayStart, arrayEnd + 1);
    try {
      const parsed = JSON.parse(chunk);
      if (Array.isArray(parsed)) {
        const normalized = normalizeIcd10Suggestions(parsed);
        if (normalized.length > 0) return normalized;
      }
    } catch {
      /* weiter mit den einzelnen Objekten */
    }

    const objects = chunk.match(/\{[^{}]*\}/g) ?? [];
    const collected: unknown[] = [];
    for (const object of objects) {
      try {
        collected.push(JSON.parse(object));
      } catch {
        /* ignore */
      }
    }
    const normalized = normalizeIcd10Suggestions(collected);
    if (normalized.length > 0) return normalized;
  }

  return parseLooseLines(text);
}

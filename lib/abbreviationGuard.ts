/**
 * abbreviationGuard — deterministische Durchsetzung der Abkürzungen NACH dem LLM.
 *
 * Problem: Die Abkürzungen werden VOR dem LLM deterministisch angewendet
 * (`applyAbbreviations`). Das LLM schreibt sie danach aber je nach Modell wieder
 * aus ("li." → "links", "mg" → "Milligramm") oder kürzt deaktivierte Einträge
 * trotzdem ab ("Milligramm" → "mg"). Bisher wurde versucht, das über einen
 * langen Prompt-Zusatz zu steuern – das ist modellabhängig und unzuverlässig.
 *
 * Lösung: Dieser Guard erzwingt den Zustand rein deterministisch und
 * modellunabhängig, indem er sich am LLM-INPUT verankert:
 *
 *  - AKTIVE Abkürzung: Hat der Input das Kürzel (z.B. "li.", "mg"), darf der
 *    Output es nicht ausgeschrieben haben → Kürzel wiederherstellen.
 *  - DEAKTIVIERTE Abkürzung: Hat der Input die gesprochene Form (z.B.
 *    "links", "Milligramm"), darf der Output sie nicht abgekürzt haben →
 *    gesprochene Form wiederherstellen.
 *
 * Die Verankerung am Input ist entscheidend für die Sicherheit: Ein Kürzel wie
 * "m", "g" oder "s" wird NUR dann erzwungen, wenn es im Input tatsächlich als
 * Token vorkam. Damit greift der Guard nie in Text ein, den die Vorverarbeitung
 * nicht bewusst abgekürzt hat.
 *
 * Rein deterministisch, keine Dependencies, keine LLM-Aufrufe.
 */

import { ABBREVIATIONS, type AbbreviationEntry } from '@/formattings/abbreviations';

export interface AbbreviationGuardResult {
  text: string;
  /** Wie oft eine aktive Abkürzung wiederhergestellt wurde (LLM hatte ausgeschrieben). */
  restoredAbbreviations: number;
  /** Wie oft eine deaktivierte Abkürzung aufgelöst wurde (LLM hatte abgekürzt). */
  restoredSpokenForms: number;
}

/** Zeichen, die als Wortbestandteil gelten (Unicode-sicher für Umlaute/ß). */
const WORD_CHARS = 'A-Za-zÄÖÜäöüß0-9';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Enthält das Token nur Wortzeichen (dann sind Lookarounds sinnvoll)? */
function isWordLike(token: string): boolean {
  return new RegExp(`^[${WORD_CHARS}]+$`).test(token);
}

/**
 * Wortgrenzen-Muster für ein Token. Nutzt Unicode-sichere Lookarounds statt \b,
 * damit z.B. "l" nicht in "Liter" oder "µg" nicht in "µg/kg" falsch trifft.
 * Bei reinen Symbol-Kürzeln (z.B. "%", "°C") greifen Wortgrenzen nicht – dort
 * wird ohne Lookarounds gearbeitet.
 */
function tokenRegex(token: string, flags: string): RegExp {
  if (!isWordLike(token)) {
    return new RegExp(escapeRegExp(token), flags);
  }
  return new RegExp(`(?<![${WORD_CHARS}])${escapeRegExp(token)}(?![${WORD_CHARS}])`, flags);
}

/**
 * Gesprochene Formen eines Eintrags (Klammer-Kommentare entfernt, das Kürzel
 * selbst ausgeschlossen). Beispiel: ['li.', 'links (Seitenangabe)'] → ['links'].
 */
export function getSpokenForms(entry: Pick<AbbreviationEntry, 'commands' | 'replacement'>): string[] {
  return entry.commands
    .map((command) => command.replace(/\s*\([^)]*\)\s*$/, '').trim())
    .filter((command) => command && command !== entry.replacement);
}

/**
 * Erzwingt den Abkürzungszustand aus dem LLM-Input im LLM-Output.
 *
 * @param inputText  Der Text, der an das LLM gesendet wurde (bereits vorverarbeitet).
 * @param outputText Die Antwort des LLM.
 * @param disabledIds Deaktivierte Abkürzungs-IDs aus den Benutzereinstellungen.
 * @param customReplacements Optionale benutzerdefinierte Ersetzungen pro Eintrags-ID.
 */
export function enforceAbbreviations(
  inputText: string,
  outputText: string,
  disabledIds?: Set<string>,
  customReplacements?: Record<string, string>,
): AbbreviationGuardResult {
  if (!inputText || !outputText || inputText === outputText) {
    return { text: outputText, restoredAbbreviations: 0, restoredSpokenForms: 0 };
  }

  let text = outputText;
  let restoredAbbreviations = 0;
  let restoredSpokenForms = 0;

  for (const entry of ABBREVIATIONS) {
    const replacement = customReplacements?.[entry.id] ?? entry.replacement;
    if (!replacement) continue;

    if (disabledIds?.has(entry.id)) {
      // DEAKTIVIERT: Input enthält gesprochene Form → Output darf nicht abkürzen.
      // match() mit /g ist zustandslos (setzt lastIndex zurück).
      const inputMatches = inputText.match(entry.pattern);
      if (!inputMatches || inputMatches.length === 0) continue;

      const spoken = inputMatches[0];
      const replPattern = tokenRegex(replacement, 'g');
      const before = text;
      text = text.replace(replPattern, spoken);
      if (text !== before) restoredSpokenForms++;
    } else {
      // AKTIV: Input enthält das (effektive) Kürzel → Output darf es nicht
      // ausgeschrieben haben. Anker ist die benutzerdefinierte Form, falls
      // vorhanden (die erzeugt die Vorverarbeitung), sonst das Standard-Kürzel.
      // Zusätzlich wird das Standard-Kürzel als Anker akzeptiert, damit der Guard
      // auch bei Custom-Overrides greift, wenn der Input das Default-Kürzel enthält.
      const anchors = replacement === entry.replacement
        ? [entry.replacement]
        : [replacement, entry.replacement];
      if (!anchors.some((anchor) => tokenRegex(anchor, 'i').test(inputText))) continue;

      const before = text;
      // entry.pattern beschreibt die gesprochene Form → zurück zum effektiven Kürzel.
      // Negative Lookaheads (z.B. "rechts" ≠ "rechtes Auge") bleiben erhalten.
      text = text.replace(entry.pattern, replacement);
      if (text !== before) restoredAbbreviations++;
    }
  }

  return { text, restoredAbbreviations, restoredSpokenForms };
}

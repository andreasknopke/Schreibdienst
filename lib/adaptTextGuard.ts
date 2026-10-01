/**
 * Robustheit für das Ergebnis von `/api/templates/adapt`.
 *
 * Hintergrund: Liefert das LLM kein sauberes JSON (z. B. weil die Antwort am
 * Token-Limit abgeschnitten wurde), landete früher der *Rohtext* im Diktatfeld –
 * inklusive JSON-Hülle und Escape-Sequenzen (`\n` als zwei sichtbare Zeichen).
 * Von dort wanderte der Müll als „Änderung“ erneut zum LLM und der Fehler
 * pflanzte sich fort.
 *
 * Dieses Modul enthält die Prüfungen, die das verhindern:
 *  - `parseAdaptResult` – JSON lesen, bei kaputtem Input retten
 *  - `looksLikeRawJson` – sichtbare JSON-/Markdown-Reste erkennen
 *  - `stripCorruptedTemplateEchoes` – verhörte Wiederholungen von Wörtern der
 *    Vorlage entfernen (siehe unten)
 */

import { isWithinOneEdit, normalizeWord } from '@/lib/wordSimilarity';

export interface AdaptResult {
  adaptedText: string;
  unusedText: string;
}

/**
 * Löst eine JSON-Escape-Sequenz auf. `JSON.parse` wird zuerst versucht (korrekt
 * für Unicode); der manuelle Pfad ist die Rückfallebene für abgeschnittene
 * Strings (z. B. endend auf einen einzelnen Backslash).
 */
export function unescapeJsonString(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`);
  } catch {
    return raw.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_m, esc: string) => {
      if (esc[0] === 'u') return String.fromCharCode(parseInt(esc.slice(1), 16));
      switch (esc) {
        case 'n': return '\n';
        case 'r': return '\r';
        case 't': return '\t';
        case 'b': return '\b';
        case 'f': return '\f';
        case 'v': return '\v';
        case '"': return '"';
        case "'": return "'";
        case '/': return '/';
        case '\\': return '\\';
        default: return esc;
      }
    });
  }
}

/**
 * Letzter Rettungsversuch bei kaputtem/abgeschnittenem JSON: `adaptedText` per
 * Regex herausschneiden und die Escape-Sequenzen auflösen. So werden `\n` zu
 * echten Umbrüchen, statt als sichtbarer Text im Feld zu landen.
 */
export function salvageAdaptedText(text: string): string | null {
  // Bevorzugt: vollständiger String-Wert (schließendes Anführungszeichen da).
  const complete = text.match(/"adaptedText"\s*:\s*"((?:[^"\\]|\\.)*)"/s);
  if (complete) {
    return unescapeJsonString(complete[1]).trim() || null;
  }

  // Abgeschnittene Antwort: der Wert reicht bis zum Ende der Antwort.
  const open = text.match(/"adaptedText"\s*:\s*"([\s\S]*)$/);
  if (open) {
    return unescapeJsonString(open[1]).trim() || null;
  }

  return null;
}

/**
 * Liest die Antwort des Adapt-Endpoints. Liefert `null`, wenn kein verwertbarer
 * Text vorliegt – der Aufrufer muss das als Fehler behandeln und darf
 * keinesfalls den Rohtext weiterverwenden.
 */
export function parseAdaptResult(raw: string): AdaptResult | null {
  const trimmed = raw.trim();
  const withoutFence = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');

  for (const candidate of [trimmed, withoutFence]) {
    const parsed = tryParseJson(candidate);
    if (parsed) return parsed;
  }

  // JSON-Objekt aus umgebendem Text herausschneiden.
  const jsonStart = withoutFence.indexOf('{');
  const jsonEnd = withoutFence.lastIndexOf('}');
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    const parsed = tryParseJson(withoutFence.slice(jsonStart, jsonEnd + 1));
    if (parsed) return parsed;
  }

  // Letzter Rettungsversuch für abgeschnittene Antworten.
  const salvaged = salvageAdaptedText(withoutFence);
  if (salvaged !== null) {
    console.warn('[AdaptResult] JSON nicht parsebar – adaptedText per Regex gerettet.');
    return { adaptedText: salvaged, unusedText: '' };
  }

  return null;
}

function tryParseJson(candidate: string): AdaptResult | null {
  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed.adaptedText === 'string') {
      return {
        adaptedText: parsed.adaptedText,
        unusedText: typeof parsed.unusedText === 'string' ? parsed.unusedText : '',
      };
    }
  } catch {
    // nächster Versuch
  }
  return null;
}

/**
 * Erkennt sichtbaren JSON-/Markdown-Müll (JSON-Hülle oder Escape-Sequenzen als
 * Klartext). Dient als letzte Plausibilitätsprüfung, bevor Text ins Feld geht:
 * lieber ein sichtbarer Fehler als Müll im Befund.
 */
export function looksLikeRawJson(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  // Markdown-Codezaun
  if (t.startsWith('```')) return true;
  // JSON-Hülle am Anfang
  if (/^\{\s*"adaptedText"\s*:/.test(t)) return true;
  // Escape-Sequenzen als sichtbarer Text, aber nur wenn es klar nach JSON aussieht
  if (/\\n/.test(t) && (/"adaptedText"|"unusedText"/.test(t) || t.startsWith('{'))) return true;
  return false;
}

/** Wort-Token inklusive Position (Buchstaben/Ziffern, Bindestrich erlaubt). */
function wordTokens(text: string): { word: string; key: string; start: number; end: number }[] {
  return [...text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\-]*/gu)].map((match) => ({
    word: match[0],
    key: normalizeWord(match[0]),
    start: match.index ?? 0,
    end: (match.index ?? 0) + match[0].length,
  }));
}

/**
 * Entfernt **verhörte Wiederholungen** eines Vorlagenworts.
 *
 * Das LLM übernimmt bei einer Vorlage wie „Schober: (Schober) cm“ gelegentlich
 * das verhörte Diktatwort mit: „Schober:Schuber 5 cm“ oder „Ott: Ort 10 cm“.
 * Das richtige Wort der Vorlage und der Verhörer stehen dann **unmittelbar
 * nebeneinander** – das ist das verlässliche Erkennungsmerkmal.
 *
 * Entfernt wird nur ein Wort, das
 *  1. selbst **nicht** in der Vorlage vorkommt (also keine gewollte Ergänzung ist),
 *  2. einem Wort der Vorlage **fast gleich** ist (max. eine Editier-Operation) und
 *  3. direkt **neben** genau diesem Wort der Vorlage steht.
 *
 * Echte Ergänzungen („… mit Kontrastmittel“) stehen nie direkt neben ihrem
 * (anders geschriebenen) Doppelgänger und bleiben deshalb erhalten.
 */
export function stripCorruptedTemplateEchoes(template: string, adapted: string): string {
  if (!template || !adapted) return adapted;

  const templateTokens = wordTokens(template);
  if (templateTokens.length === 0) return adapted;

  const templateKeys = new Set(templateTokens.map((token) => token.key));
  const tokens = wordTokens(adapted);

  const removals: { start: number; end: number }[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.key.length < 3 || /\d/.test(token.key)) continue;
    if (templateKeys.has(token.key)) continue;

    const previous = tokens[i - 1];
    const next = tokens[i + 1];
    const neighbours = [previous, next].filter(Boolean) as typeof tokens;
    const duplication = neighbours.some(
      (neighbour) =>
        templateKeys.has(neighbour.key) &&
        neighbour.key.length >= 3 &&
        !/\d/.test(neighbour.key) &&
        isWithinOneEdit(token.key, neighbour.key),
    );
    if (!duplication) continue;

    removals.push({ start: token.start, end: token.end });
  }

  if (removals.length === 0) return adapted;

  let result = adapted;
  for (let i = removals.length - 1; i >= 0; i--) {
    result = result.slice(0, removals[i].start) + result.slice(removals[i].end);
  }

  // Beim Entfernen entstandene Doppel-Leerzeichen glätten (Umbrüche bleiben).
  return result.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+\n/g, '\n');
}

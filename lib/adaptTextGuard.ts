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
 *  - `parseAdaptResult`  – JSON lesen, bei kaputtem Input retten
 *  - `looksLikeRawJson`  – sichtbare JSON-/Markdown-Reste erkennen
 */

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

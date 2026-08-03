import { ABBREVIATIONS } from '../formattings/abbreviations';

/**
 * Bekannte medizinische Einheiten-Tokens, abgeleitet aus den Abkürzungen
 * (formattings/abbreviations.ts). Ein "/" zwischen zwei solcher Tokens ist
 * ein Einheiten-Slash (z. B. "mg/ml", "µg/kg/min") und KEIN Optionstrenner.
 *
 * Ableitungsregel:
 * - Kategorie 'Einheiten': alle Token (ohne Ziffern und Punkte)
 * - Andere Kategorien: nur Token aus Mehrteil-Einheiten (Replacement enthält "/"),
 *   ebenfalls ohne Ziffern und Punkte. Dadurch bleiben Labor-Kürzel wie "CRP",
 *   Applikationen wie "i.v." (Punkt) und Ziffern-Tokens außen vor.
 */
const UNIT_TOKENS: ReadonlySet<string> = (() => {
  const set = new Set<string>();
  for (const entry of ABBREVIATIONS) {
    const parts = entry.replacement.split('/');
    const isMultiPart = parts.length > 1;
    for (const part of parts) {
      const token = part.trim();
      if (!token || /\d/.test(token) || token.includes('.')) continue;
      if (isMultiPart || entry.category === 'Einheiten') set.add(token);
    }
  }
  return set;
})();

/**
 * Bekannte Mehrteil-Einheiten als Nachbar-Token-Paare, z. B.:
 * "1x/d" → (1x, d), "µg/kg/min" → (µg, kg), (kg, min), "mg/kgKG" → (mg, kgKG).
 * Damit bleiben auch Dosis-Angaben wie "1x/d/2x/d" korrekt als zwei Optionen
 * erhalten, obwohl "1x" kein reines Einheiten-Token ist.
 */
const UNIT_PAIRS: ReadonlySet<string> = (() => {
  const set = new Set<string>();
  for (const entry of ABBREVIATIONS) {
    const parts = entry.replacement.split('/').map((p) => p.trim()).filter(Boolean);
    if (parts.length < 2) continue;
    for (let i = 0; i < parts.length - 1; i++) {
      set.add(pairKey(parts[i], parts[i + 1]));
    }
  }
  return set;
})();

function pairKey(a: string, b: string): string {
  return `${a}\u0000${b}`;
}

export interface BracketOption {
  text: string;
  /** Start-Offset der Option innerhalb des Klammer-Inhalts (ohne äußere [ ]). */
  start: number;
}

/**
 * Beschreibt eine gefundene eckige Klammer – einfach `[a/b]` (Einzelauswahl)
 * oder doppelt `[[a/b/c]]` (Mehrfachauswahl: mehrere Optionen können gleichzeitig
 * zutreffen).
 */
export interface BracketParse {
  /** true bei `[[...]]` (Mehrfachauswahl), false bei `[...]` (Einzelauswahl) */
  isMulti: boolean;
  /** Start des Klammer-Inhalts (nach `[` bzw. `[[`) */
  innerStart: number;
  /** Ende des Klammer-Inhalts (vor `]` bzw. `]]`) */
  innerEnd: number;
  /** Position NACH der schließenden Klammer(n) */
  closeEnd: number;
}

/**
 * Findet an Position `openIdx` eine ausbalancierte eckige Klammer.
 * Erkennt doppelte Klammern `[[...]]` als Mehrfachauswahl.
 * Verschachtelte Klammern innerhalb werden korrekt balanciert.
 * Gibt `null` zurück, wenn keine gültige Klammer vorliegt.
 */
export function findBracketAt(text: string, openIdx: number): BracketParse | null {
  if (text[openIdx] !== '[') return null;

  const isMulti = text[openIdx + 1] === '[';
  const innerStart = openIdx + (isMulti ? 2 : 1);

  let depth = 0;
  let i = innerStart;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '[') {
      depth++;
    } else if (ch === ']') {
      if (depth === 0) {
        if (!isMulti) {
          return { isMulti, innerStart, innerEnd: i, closeEnd: i + 1 };
        }
        // Bei Mehrfachauswahl muss auf ] noch ein weiteres ] folgen
        if (text[i + 1] === ']') {
          return { isMulti, innerStart, innerEnd: i, closeEnd: i + 2 };
        }
        return null;
      }
      depth--;
    }
    i++;
  }
  return null;
}

/**
 * Teilt den Inhalt einer [Klammer] an Optionstrennern "/" auf, wobei
 * verschachtelte Klammern ignoriert werden.
 *
 * Ein "/" wird NICHT als Trenner behandelt, wenn links und rechts davon
 * bekannte Einheiten stehen – z. B. "10 mg/ml/20 mg/ml" ergibt zwei Optionen
 * ("10 mg/ml", "20 mg/ml") statt vier.
 *
 * Gibt die Optionen mit ihren Start-Offsets innerhalb von `inner` zurück.
 */
export function splitBracketOptions(inner: string): BracketOption[] {
  const result: BracketOption[] = [];
  let current = '';
  let currentStart = 0;
  let depth = 0;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '[') {
      depth++;
      current += ch;
    } else if (ch === ']') {
      depth--;
      current += ch;
    } else if (ch === '/' && depth === 0 && !isUnitSlash(inner, i)) {
      const trimmed = current.trim();
      if (trimmed) {
        result.push({ text: trimmed, start: currentStart + current.length - current.trimStart().length });
      }
      current = '';
      currentStart = i + 1;
    } else {
      current += ch;
    }
  }
  const trimmed = current.trim();
  if (trimmed) {
    result.push({ text: trimmed, start: currentStart + current.length - current.trimStart().length });
  }
  return result;
}

/** Prüft, ob der Slash an Position `i` Teil einer Einheit ist (z. B. "mg/ml"). */
function isUnitSlash(inner: string, i: number): boolean {
  const before = scanToken(inner, i - 1, -1);
  const after = scanToken(inner, i + 1, 1);
  if (UNIT_TOKENS.has(before) && UNIT_TOKENS.has(after)) return true;
  return UNIT_PAIRS.has(pairKey(before, after));
}

/** Liest das zusammenhängende Token links/rechts vom Slash (bis Leerzeichen/Slash/Klammer). */
function scanToken(text: string, from: number, dir: -1 | 1): string {
  let token = '';
  let i = from;
  while (i >= 0 && i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '/' || ch === '[' || ch === ']') break;
    token = dir === -1 ? ch + token : token + ch;
    i += dir;
  }
  return token;
}

/**
 * Bereinigt Endlosschleifen des STT-Modells auf Wort-/Fragmentebene.
 *
 * Neue STT-Modelle wiederholen gelegentlich ein Wort oder Wortfragment
 * unmittelbar hintereinander (z. B. „Verlaufsverlaufsverlaufs…system“).
 * Anders als bei Whisper-Halluzinationen ganzer Sätze steht die Wiederholung
 * hier oft innerhalb eines einzigen Tokens ohne Leerzeichen.
 */

const WORD_TOKEN_RE = /[A-Za-zÄÖÜäöüß]+/g;
const SIMPLE_SEPARATOR_RE = /^[\s,;]*$/;

function collapseTokenLoop(token: string): string {
  if (token.length < 9) return token;
  const lower = token.toLowerCase();
  let result = '';
  let i = 0;

  while (i < token.length) {
    let collapsed = false;

    // Kürzeste Wiederholungseinheit zuerst prüfen, damit z. B. „abcabcabc…“
    // zu „abc“ und nicht zu „abcabc“ zusammengezogen wird.
    const maxPeriod = Math.floor((token.length - i) / 3);
    for (let p = 3; p <= maxPeriod; p++) {
      let repetitions = 1;
      while (
        i + (repetitions + 1) * p <= token.length &&
        lower.slice(i + repetitions * p, i + (repetitions + 1) * p) ===
          lower.slice(i, i + p)
      ) {
        repetitions++;
      }
      if (repetitions >= 3) {
        result += token.slice(i, i + p);
        i += repetitions * p;
        collapsed = true;
        break;
      }
    }

    if (!collapsed) {
      result += token[i];
      i++;
    }
  }

  return result;
}

/**
 * Zieht mehrfach wiederholte Wörter/Fragmente auf ein Vorkommen zusammen.
 *
 * - Zeichenkette innerhalb eines Tokens: „Verlaufsverlaufsverlaufs“ → „Verlaufs“
 * - Leerzeichen-getrennte Wörter: „Verlauf Verlauf Verlauf“ → „Verlauf“
 * - Wiederholte Wortgruppen (2–4 Wörter): „zur Kontrolle zur Kontrolle zur Kontrolle“ → einmal
 *
 * Normale Wörter (auch mit Doppelbuchstaben) bleiben unverändert, weil eine
 * Einheit mindestens 3 Zeichen lang sein und mindestens 3-mal auftreten muss.
 */
export function collapseRepeatedWordLoops(text: string): string {
  if (!text) return text;

  // 1. Endlosschleifen innerhalb einzelner Tokens (ohne Leerzeichen).
  let cleaned = text.replace(WORD_TOKEN_RE, (token) => collapseTokenLoop(token));

  // 2. Wiederholte Wörter oder kurze Wortgruppen (mit Leerzeichen/Punkt-Komma).
  const parts = cleaned.split(/([A-Za-zÄÖÜäöüß]+)/);
  const wordPositions: number[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    if (parts[i]) wordPositions.push(i);
  }
  if (wordPositions.length < 3) return cleaned;

  const removed = new Set<number>();
  const normAt = (wordIdx: number) => parts[wordPositions[wordIdx]].toLowerCase();

  for (let n = 4; n >= 1; n--) {
    let i = 0;
    while (i + 3 * n <= wordPositions.length) {
      const indices = Array.from({ length: 3 * n }, (_, k) => i + k);
      if (indices.some((idx) => removed.has(idx))) {
        i++;
        continue;
      }

      // Trennzeichen zwischen allen beteiligten Wörtern müssen einfache
      // Trennzeichen sein (keine Satzgrenzen o. ä.).
      let separatorsOk = true;
      for (let w = i; w < i + 3 * n - 1; w++) {
        const sep = parts[wordPositions[w] + 1];
        if (!SIMPLE_SEPARATOR_RE.test(sep)) {
          separatorsOk = false;
          break;
        }
      }
      if (!separatorsOk) {
        i++;
        continue;
      }

      const phrase = Array.from({ length: n }, (_, k) => normAt(i + k)).join(' ');
      let repetitions = 1;
      while (i + (repetitions + 1) * n <= wordPositions.length) {
        const next = Array.from(
          { length: n },
          (_, k) => normAt(i + repetitions * n + k)
        ).join(' ');
        if (next !== phrase) break;
        repetitions++;
      }

      if (repetitions >= 3) {
        for (let r = 1; r < repetitions; r++) {
          for (let k = 0; k < n; k++) {
            const wordIdx = i + r * n + k;
            removed.add(wordIdx);
            const pos = wordPositions[wordIdx];
            parts[pos] = '';
            // Trennzeichen vor dem entfernten Wort mit entfernen.
            const sepPos = pos - 1;
            if (sepPos >= 0 && SIMPLE_SEPARATOR_RE.test(parts[sepPos])) {
              parts[sepPos] = '';
            }
          }
        }
        i += n;
      } else {
        i++;
      }
    }
  }

  return removed.size > 0 ? parts.join('') : cleaned;
}

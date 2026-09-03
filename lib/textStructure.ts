/**
 * lib/textStructure.ts — Chunking & Absatz-Erhaltung
 *
 * Ein tiefes Modul für den wiederkehrenden Vorgang: einen langen Diktattext in
 * LLM-taugliche Chunks teilen, jeden Chunk korrigieren lassen und die korrigierten
 * Chunks wieder so zusammenfügen, dass die Absatz-/Zeilenumbruch-Struktur (\n, \n\n)
 * des Originals erhalten bleibt.
 *
 * Das Interface ist ein einziger Aufruf: {@link correctInChunks}. Der eigentliche
 * LLM-Schritt wird als Callback injiziert (`correctChunk`), damit das Modul rein und
 * ohne Provider-Abhängigkeit testbar bleibt. Die Satz-Splitter, die Gruppierung, die
 * Absatz-Rekonstruktion ({@link restoreLineBreaks}) und das fugen-getreue Zusammenfügen
 * ({@link joinCorrectedChunks}) sind interne Seams.
 */

/** Max Zeichen pro Chunk für Cloud-LLMs (Mistral, OpenAI), um Timeouts zu vermeiden. */
export const CLOUD_LLM_MAX_CHARS = 40000;

/** Entfernt NUR horizontalen Whitespace an den Rändern und erhält Zeilenumbrüche (\n). */
export function trimHorizontalWhitespace(text: string): string {
  return text.replace(/^[^\S\n]+/, '').replace(/[^\S\n]+$/, '');
}

/**
 * Zerlegt Text in Satzeinheiten, ohne Datums (`18.09.2025`) oder gängige
 * Abkürzungen (`Dr.`, `z.B.`) fälschlich zu trennen. Kanonischer Splitter.
 */
function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  let currentSentence = '';
  let i = 0;

  while (i < text.length) {
    const char = text[i];
    currentSentence += char;

    if (char === '.' || char === '!' || char === '?') {
      const nextChar = text[i + 1] || '';
      const prevChars = currentSentence.slice(-4, -1);
      const isDate = /\d$/.test(prevChars) || /^\d/.test(nextChar);
      const isAbbreviation = /\b(Dr|Mr|Fr|Hr|Prof|bzw|z\.B|u\.a|d\.h|etc|ca|vs|Nr|Tel|Str|inkl|ggf|evtl|usw|etc)\.$/.test(currentSentence);

      if (!isDate && !isAbbreviation) {
        while (i + 1 < text.length && /[\s"')\]]/.test(text[i + 1])) {
          i++;
          currentSentence += text[i];
        }
        if (currentSentence.trim()) {
          sentences.push(currentSentence);
        }
        currentSentence = '';
      }
    }
    i++;
  }

  if (currentSentence.trim()) {
    sentences.push(currentSentence);
  }

  return sentences;
}

/** Teilt Text in Chunks mit höchstens `maxSentences` Sätzen. */
export function splitTextIntoChunks(text: string, maxSentences: number): string[] {
  if (!text || text.trim().length === 0) return [''];

  const sentences = splitSentences(text);
  if (sentences.length === 0) return [text];

  const chunks: string[] = [];
  for (let i = 0; i < sentences.length; i += maxSentences) {
    const chunk = sentences.slice(i, i + maxSentences).join('');
    if (chunk.trim()) {
      chunks.push(trimHorizontalWhitespace(chunk));
    }
  }

  return chunks.length > 0 ? chunks : [text];
}

/** Teilt Text in Chunks unterhalb eines Zeichen-Limits, an Satzgrenzen. */
export function splitTextIntoChunksByCharLimit(text: string, maxChars: number = CLOUD_LLM_MAX_CHARS): string[] {
  if (!text || text.trim().length === 0) return [''];
  if (text.length <= maxChars) return [text];

  const sentences = splitSentences(text);

  // Kein Satztrenner gefunden: harter Split am Zeichen-Limit auf Whitespace.
  if (sentences.length === 0) {
    const chunks: string[] = [];
    let pos = 0;
    while (pos < text.length) {
      if (pos + maxChars >= text.length) {
        chunks.push(trimHorizontalWhitespace(text.slice(pos)));
        break;
      }
      let splitAt = text.lastIndexOf(' ', pos + maxChars);
      if (splitAt <= pos) splitAt = pos + maxChars;
      chunks.push(trimHorizontalWhitespace(text.slice(pos, splitAt)));
      pos = splitAt;
    }
    return chunks.filter((c) => c.length > 0);
  }

  const chunks: string[] = [];
  let currentChunk = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (currentChunk.trim()) {
        chunks.push(trimHorizontalWhitespace(currentChunk));
        currentChunk = '';
      }
      chunks.push(trimHorizontalWhitespace(sentence));
      continue;
    }

    if (currentChunk.length + sentence.length > maxChars && currentChunk.trim()) {
      chunks.push(trimHorizontalWhitespace(currentChunk));
      currentChunk = '';
    }

    currentChunk += sentence;
  }

  if (currentChunk.trim()) {
    chunks.push(trimHorizontalWhitespace(currentChunk));
  }

  return chunks.length > 0 ? chunks : [text];
}

/**
 * Stellt die Zeilenumbruch-/Absatzstruktur des Originals im korrigierten Text wieder her.
 * Die KI-Korrektur darf nur einzelne Wörter ersetzen, aber nie die Reihenfolge oder die
 * Absatzstruktur verändern. Falls das LLM Absätze (\n\n) oder Zeilenumbrüche (\n) entfernt
 * hat, werden sie anhand der Wortfolge rekonstruiert.
 */
export function restoreLineBreaks(original: string, corrected: string): string {
  if (!original || !corrected || original === corrected) return corrected;

  const origWords = original.match(/\S+/g) ?? [];
  const corrWords = corrected.match(/\S+/g) ?? [];
  if (origWords.length === 0 || corrWords.length === 0) return corrected;

  // Umbruch, der im Original VOR jedem Wort steht ("" | "\n" | "\n\n")
  const origBreaks: string[] = [];
  let cursor = 0;
  for (const word of origWords) {
    const pos = original.indexOf(word, cursor);
    if (pos === -1) {
      origBreaks.push('');
      continue;
    }
    const gap = original.slice(cursor, pos);
    const br = gap.match(/\n+$/)?.[0] ?? '';
    origBreaks.push(br.length >= 2 ? '\n\n' : br.length === 1 ? '\n' : '');
    cursor = pos + word.length;
  }

  // Normalisierung für den Wortvergleich: Satzzeichen am Rand ignorieren
  const norm = (w: string): string =>
    w
      .toLowerCase()
      .replace(/[.,;:!?()"'„“«»]+$/g, '')
      .replace(/^[.,;:!?()"'„“«»]+/g, '');

  // Korrigierte Wörter den Original-Positionen zuordnen und die Umbrüche übernehmen
  const pieces: { br: string; word: string }[] = [];
  let o = 0;
  for (let c = 0; c < corrWords.length; c++) {
    let br = '';
    if (o < origWords.length) {
      if (norm(corrWords[c]) === norm(origWords[o])) {
        br = origBreaks[o];
        o++;
      } else {
        // Wort wurde ersetzt/korrigiert: nächste passende Original-Position suchen
        let found = -1;
        const maxLookahead = Math.min(origWords.length, o + 4);
        for (let j = o; j < maxLookahead; j++) {
          if (norm(corrWords[c]) === norm(origWords[j])) {
            found = j;
            break;
          }
        }
        if (found !== -1) {
          br = origBreaks[found];
          o = found + 1;
        } else {
          br = origBreaks[o];
          o = Math.min(o + 1, origWords.length);
        }
      }
    }
    pieces.push({ br, word: corrWords[c] });
  }

  // Text zusammensetzen – Umbrüche einfügen, Leerzeichen nur zwischen Wörtern
  let out = '';
  for (const { br, word } of pieces) {
    if (br) {
      out = out.replace(/[ \t]+$/, '');
      out += br + word;
    } else {
      out += (out ? ' ' : '') + word;
    }
  }

  // Führenden und abschließenden Umbruch des Originals wiederherstellen
  const origLeading = original.match(/^\n+/)?.[0] ?? '';
  if (origLeading && !out.startsWith('\n')) {
    out = (origLeading.length >= 2 ? '\n\n' : '\n') + out;
  }
  const origTrailing = original.match(/\n+$/)?.[0] ?? '';
  if (origTrailing && !out.endsWith('\n')) {
    out += origTrailing.length >= 2 ? '\n\n' : '\n';
  }

  return out;
}

/**
 * Verbindet korrigierte Chunks so, dass an den Fugen exakt der Umbruch steht, der im
 * Original zwischen den Chunks vorhanden war – statt immer einen Absatz einzufügen.
 */
export function joinCorrectedChunks(originalChunks: string[], correctedChunks: string[]): string {
  let result = correctedChunks[0] ?? '';
  for (let i = 1; i < correctedChunks.length; i++) {
    const prev = originalChunks[i - 1] ?? '';
    const gap = prev.match(/\n+$/)?.[0] ?? '';
    const separator = gap.length >= 2 ? '\n\n' : gap.length === 1 ? '\n' : ' ';
    result += separator + correctedChunks[i].replace(/^[ \t]+/, '');
  }
  return result;
}

function normalizeSentenceForDedup(sentence: string): string {
  return sentence
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/g, '')
    .trim()
    .toLowerCase();
}

/** Entfernt direkt aufeinanderfolgende doppelte Sätze (entstehen an Chunk-Grenzen). */
export function removeAdjacentDuplicateSentences(text: string): string {
  const sentences = splitSentences(text);
  if (sentences.length < 2) {
    return text;
  }

  const deduped: string[] = [];
  let previousNormalized = '';

  for (const sentence of sentences) {
    const normalized = normalizeSentenceForDedup(sentence);
    if (!normalized) {
      deduped.push(sentence);
      previousNormalized = '';
      continue;
    }

    if (normalized === previousNormalized) {
      continue;
    }

    deduped.push(sentence);
    previousNormalized = normalized;
  }

  return deduped.join('');
}

/**
 * Korrigiert einen langen Text chunkweise, indem der LLM-Schritt als Callback injiziert wird.
 *
 * - Strategie aus Parametern abgeleitet: `maxSentences` → satz-basiert (kleine Modelle),
 *   `maxChars` → Zeichen-Limit (Cloud).
 * - Pro Chunk wird die Absatzstruktur wiederhergestellt ({@link restoreLineBreaks}).
 * - Fehlerpfad: liefert `correctChunk` `null` oder wirft, ersetzt das Modul den Chunk durch
 *   dessen Original-Ausschnitt und macht weiter („ein Chunk fällt aus, Rest wird korrigiert").
 * - Fugen-getreues Zusammenfügen + Normalisierung (max. ein Leerabsatz, horizontale Whitespace
 *   kollabiert, führender/abschließender Umbruch erhalten).
 *
 * @param text           Der zu korrigierende Ausgangstext.
 * @param opts.maxSentences  Satz-basiertes Chunking (kleine Modelle).
 * @param opts.maxChars      Zeichen-Limit-Chunking (Cloud).
 * @param opts.correctChunk  Der injizierte LLM-Schritt; `null`/Wurf ⇒ Original-Chunk.
 * @param opts.dedupeAdjacentSentences  Zusätzliche Dedup-Passage (Chunk-Grenz-Duplikate).
 */
export async function correctInChunks(
  text: string,
  opts: {
    maxSentences?: number;
    maxChars?: number;
    correctChunk: (chunk: string) => Promise<string | null>;
    dedupeAdjacentSentences?: boolean;
  },
): Promise<string> {
  const { maxSentences, maxChars, correctChunk, dedupeAdjacentSentences } = opts;

  const chunks =
    maxSentences != null
      ? splitTextIntoChunks(text, maxSentences)
      : splitTextIntoChunksByCharLimit(text, maxChars ?? CLOUD_LLM_MAX_CHARS);

  const correctedChunks: string[] = [];
  for (const chunk of chunks) {
    let corrected: string | null;
    try {
      corrected = await correctChunk(chunk);
    } catch {
      corrected = null;
    }
    if (corrected === null || !corrected.trim()) {
      corrected = chunk;
    }
    correctedChunks.push(restoreLineBreaks(chunk, corrected));
  }

  let joined = joinCorrectedChunks(chunks, correctedChunks)
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[^\S\n]+/g, ' ');

  if (dedupeAdjacentSentences) {
    joined = removeAdjacentDuplicateSentences(joined);
  }

  return trimHorizontalWhitespace(joined);
}

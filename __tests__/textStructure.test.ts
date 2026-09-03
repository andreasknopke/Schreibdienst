/**
 * Tests für textStructure — Chunking & Absatz-Erhaltung.
 *
 * Die Tests treffen das Interface correctInChunks mit einer Fake-correctChunk
 * (rein, table-driven): Input-Text + Fake → \n\n-Positionen bleiben erhalten.
 */
import {
  correctInChunks,
  restoreLineBreaks,
  splitTextIntoChunks,
  splitTextIntoChunksByCharLimit,
  trimHorizontalWhitespace,
} from '@/lib/textStructure';

describe('trimHorizontalWhitespace', () => {
  it('entfernt horizontale Ränder, erhält aber führende/abschließende Umbrüche', () => {
    expect(trimHorizontalWhitespace('   hallo   ')).toBe('hallo');
    expect(trimHorizontalWhitespace('\n\nhallo\n\n')).toBe('\n\nhallo\n\n');
    expect(trimHorizontalWhitespace('  \nhallo\n  ')).toBe('\nhallo\n');
  });
});

describe('splitTextIntoChunks', () => {
  it('trennt nicht an Datums oder Abkürzungen', () => {
    const text = 'Untersuchung am 18.09.2025. Der Patient Dr. Meier klagt. Es ist gut.';
    const chunks = splitTextIntoChunks(text, 1);
    // "18.09.2025." und "Dr." dürfen nicht als Satztrenner gewirkt haben.
    expect(chunks.some((c) => c.includes('18.09.2025.'))).toBe(true);
    expect(chunks.some((c) => c.includes('Dr. Meier'))).toBe(true);
  });

  it('gruppiert Sätze zu Chunks mit maxSentences', () => {
    const text = 'Eins. Zwei. Drei. Vier.';
    const chunks = splitTextIntoChunks(text, 2);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain('Eins');
    expect(chunks[0]).toContain('Zwei');
    expect(chunks[0]).not.toContain('Drei');
  });
});

describe('splitTextIntoChunksByCharLimit', () => {
  it('gibt Text unter dem Limit unverändert zurück', () => {
    expect(splitTextIntoChunksByCharLimit('kurz. text.', 1000)).toEqual(['kurz. text.']);
  });

  it('teilt an Satzgrenzen unter dem Zeichen-Limit', () => {
    const text = 'AAAAAA. BBBBBB. CCCCCC.';
    const chunks = splitTextIntoChunksByCharLimit(text, 10);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(10);
    }
  });
});

describe('restoreLineBreaks', () => {
  it('rekonstruiert Absätze, die das LLM entfernt hat', () => {
    const original = 'Erster Absatz.\n\nZweiter Absatz.';
    const corrected = 'Erster Absatz korrigiert. Zweiter Absatz.';
    const result = restoreLineBreaks(original, corrected);
    expect(result).toContain('\n\n');
    expect(result).toMatch(/Erster.*\n\n.*Zweiter/);
  });

  it('erhält einfache Zeilenumbrüche', () => {
    const original = 'Zeile eins.\nZeile zwei.';
    const corrected = 'Zeile eins. Zeile zwei.';
    const result = restoreLineBreaks(original, corrected);
    expect(result).toContain('\n');
    expect(result).not.toContain('\n\n');
  });
});

describe('correctInChunks', () => {
  it('erhält \n\n-Absatzpositionen über die Chunk-Fugen hinweg', async () => {
    const text = 'Erster Satz. Zweiter Satz.\n\nDritter Satz. Vierter Satz.';
    // Fake: korrigiert nur, indem es ein Wort ersetzt, Struktur aber zerstört.
    const fakeCorrect = async (chunk: string) => chunk.replace(/\n+/g, ' ');
    const result = await correctInChunks(text, { maxSentences: 2, correctChunk: fakeCorrect });
    expect(result).toContain('\n\n');
  });

  it('nutzt den Original-Chunk, wenn correctChunk null liefert', async () => {
    const text = 'Erster Satz. Zweiter Satz.\n\nDritter Satz. Vierter Satz.';
    const calls: string[] = [];
    const result = await correctInChunks(text, {
      maxSentences: 2,
      correctChunk: async (chunk) => {
        calls.push(chunk);
        return null; // LLM-Ausfall für jeden Chunk
      },
    });
    // Jeder Chunk fällt aus → Original wird verwendet, Struktur bleibt erhalten.
    expect(calls.length).toBeGreaterThan(1);
    expect(result).toContain('Erster Satz.');
    expect(result).toContain('Dritter Satz.');
    expect(result).toContain('\n\n');
  });

  it('nutzt den Original-Chunk, wenn correctChunk wirft', async () => {
    const text = 'Erster Satz. Zweiter Satz.\n\nDritter Satz. Vierter Satz.';
    const result = await correctInChunks(text, {
      maxSentences: 2,
      correctChunk: async () => {
        throw new Error('LLM down');
      },
    });
    expect(result).toContain('Erster Satz.');
    expect(result).toContain('\n\n');
  });

  it('nutzt maxChars-Strategie und erhält Absätze', async () => {
    const text = 'Ein langer erster Satz mit vielen Zeichen.\n\nEin zweiter Absatz hier.';
    const result = await correctInChunks(text, {
      maxChars: 20,
      correctChunk: async (chunk) => chunk.replace(/\n+/g, ' '),
    });
    expect(result).toContain('\n\n');
  });

  it('gibt kurzen Text (ein Chunk) korrekt zurück', async () => {
    const text = 'Nur ein Satz.';
    const result = await correctInChunks(text, {
      maxSentences: 8,
      correctChunk: async (chunk) => chunk.toUpperCase(),
    });
    expect(result).toBe('NUR EIN SATZ.');
  });
});

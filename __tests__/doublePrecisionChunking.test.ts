/**
 * Tests für den Double-Precision-Merge-Helper (lib/doublePrecisionMerge.ts).
 *
 * Prüft die Token-Limit-Robustheit: voller Versuch → bei Token-Limit
 * chunkweiser Merge → bei erneutem Token-Limit Chunk halbieren.
 * Der LLM-Call ist über deps.chat injizierbar (Tests ohne Netzwerk).
 */
import { runDoublePrecisionMerge } from '@/lib/doublePrecisionMerge';
import { splitMergeTextMarkerSafe, joinMergeParts } from '@/lib/doublePrecision';
import { LlmTokenLimitError } from '@/lib/llmClient';
import type { MergedResult } from '@/lib/doublePrecision';
import type { NextRequest } from 'next/server';

// configDb wird nur von resolveConfig genutzt; hier mocken.
jest.mock('@/lib/configDb', () => ({
  getRuntimeConfigWithRequest: jest.fn(async () => ({
    llmProvider: 'openai',
    openaiModel: 'gpt-4o-mini',
  })),
}));

const req = {} as NextRequest;

function makeMerged(segments: string[]): MergedResult {
  return {
    mergedTextWithMarkers: segments.join(''),
    text1: 'Text A',
    text2: 'Text B',
    provider1: 'whisper',
    provider2: 'voxtral',
    hasDifferences: true,
    autoResolvedDifferences: 0,
    segments,
  };
}

describe('runDoublePrecisionMerge', () => {
  it('gibt den Text bei erfolgreichem vollem Versuch zurück', async () => {
    const merged = makeMerged(['<<<A: foo | B: bar>>>']);
    const fakeChat = jest.fn(async () => ({ content: 'foo' }));

    const result = await runDoublePrecisionMerge({
      request: req,
      merged,
      deps: { chat: fakeChat as any },
    });

    expect(result.text).toBe('foo');
    expect(result.chunked).toBe(false);
    expect(result.calls).toBe(1);
    expect(fakeChat).toHaveBeenCalledTimes(1);
  });

  it('weicht bei Token-Limit auf chunkweisen Merge aus', async () => {
    // Zwei Segmente, die zusammen über dem Chunk-Limit liegen.
    const longSegment = 'A'.repeat(6000);
    const merged = makeMerged([longSegment, 'B'.repeat(6000)]);

    let callCount = 0;
    const fakeChat = jest.fn(async (config: any, messages: any[], opts: any) => {
      callCount++;
      const userContent = messages.find((m: any) => m.role === 'user')?.content || '';
      const systemContent = messages.find((m: any) => m.role === 'system')?.content || '';

      // Voller Versuch: Prompt enthält beide Volltexte → zu lang.
      if (systemContent.includes('TRANSKRIPTION A')) {
        throw new LlmTokenLimitError('Token-Limit im vollen Merge');
      }

      // Chunkweiser Versuch: nur der markierte Abschnitt.
      if (callCount <= 2) {
        return { content: 'chunk-ok' };
      }
      return { content: 'fallback' };
    });

    const result = await runDoublePrecisionMerge({
      request: req,
      merged,
      deps: { chat: fakeChat as any },
    });

    expect(result.chunked).toBe(true);
    expect(result.calls).toBeGreaterThan(1);
    expect(result.text).toContain('chunk-ok');
  });

  it('propagiert den Fehler, wenn auch der chunkweise Merge am Token-Limit scheitert', async () => {
    const merged = makeMerged(['A'.repeat(10000)]);

    const fakeChat = jest.fn(async () => {
      throw new LlmTokenLimitError('Token-Limit immer');
    });

    await expect(
      runDoublePrecisionMerge({
        request: req,
        merged,
        deps: { chat: fakeChat as any },
      })
    ).rejects.toThrow('Token-Limit immer');
  });

  it('propagiert nicht-Token-Limit-Fehler sofort', async () => {
    const merged = makeMerged(['<<<A: foo | B: bar>>>']);

    const fakeChat = jest.fn(async () => {
      throw new Error('Connection refused');
    });

    await expect(
      runDoublePrecisionMerge({
        request: req,
        merged,
        deps: { chat: fakeChat as any },
      })
    ).rejects.toThrow('Connection refused');
  });

  it('sendet jedem Chunk nur seinen eigenen Ausschnitt und setzt das Ergebnis genau einmal zusammen', async () => {
    const seg1 = 'ERSTERABSCHNITT ' + 'A'.repeat(4000);
    const seg2 = 'ZWEITERABSCHNITT ' + 'B'.repeat(4000);
    const merged = makeMerged([seg1, seg2]);

    const prompts: string[] = [];
    const fakeChat = jest.fn(async (_config: any, messages: any[]) => {
      const system = messages.find((m: any) => m.role === 'system')?.content as string;
      // Voller Prompt (mit Volltexten A/B) läuft ins Token-Limit.
      if (system.includes('TRANSKRIPTION A')) {
        throw new LlmTokenLimitError('voller Prompt zu groß');
      }
      prompts.push(system);
      // Chunk-Text aus dem Prompt extrahieren und unverändert zurückgeben.
      const start = system.indexOf('diesen Ausschnitt):\n') + 'diesen Ausschnitt):\n'.length;
      const end = system.indexOf('\n\nGib ausschließlich diesen Ausschnitt');
      return { content: system.slice(start, end) };
    });

    const result = await runDoublePrecisionMerge({
      request: req,
      merged,
      deps: { chat: fakeChat as any },
    });

    expect(result.chunked).toBe(true);
    expect(prompts).toHaveLength(2);

    // Jeder Chunk-Prompt enthält ausschließlich seinen eigenen Ausschnitt.
    expect(prompts[0]).toContain('ERSTERABSCHNITT');
    expect(prompts[0]).not.toContain('ZWEITERABSCHNITT');
    expect(prompts[1]).toContain('ZWEITERABSCHNITT');
    expect(prompts[1]).not.toContain('ERSTERABSCHNITT');

    // Kein Inhalt wird vervielfacht: jeder Ausschnitt genau einmal im Ergebnis.
    expect(result.text.match(/ERSTERABSCHNITT/g)).toHaveLength(1);
    expect(result.text.match(/ZWEITERABSCHNITT/g)).toHaveLength(1);
    expect(result.text).toBe(`${seg1.trim()}${seg2.trim()}`);
  });

  it('halbierte Chunks werden rekursiv verkleinert, bis sie durchgehen', async () => {
    const merged = makeMerged(['X'.repeat(9000)]);

    const sizes: number[] = [];
    const fakeChat = jest.fn(async (_config: any, messages: any[]) => {
      const system = messages.find((m: any) => m.role === 'system')?.content as string;
      if (system.includes('TRANSKRIPTION A')) {
        throw new LlmTokenLimitError('voller Prompt zu groß');
      }
      const start = system.indexOf('diesen Ausschnitt):\n') + 'diesen Ausschnitt):\n'.length;
      const end = system.indexOf('\n\nGib ausschließlich diesen Ausschnitt');
      const chunk = system.slice(start, end);
      sizes.push(chunk.length);
      // Absichtlich sehr kleines "Modell": nur bis 3000 Zeichen.
      if (chunk.length > 3000) throw new LlmTokenLimitError('Chunk zu groß');
      return { content: chunk };
    });

    const result = await runDoublePrecisionMerge({
      request: req,
      merged,
      deps: { chat: fakeChat as any },
    });

    expect(result.chunked).toBe(true);
    expect(sizes.some((s) => s > 3000)).toBe(true);
    expect(Math.max(...sizes.filter((s) => s <= 3000))).toBeLessThanOrEqual(3000);
    // Text bleibt vollständig erhalten (keine Verluste/Vervielfachung).
    expect(result.text.replace(/\s+/g, '')).toBe('X'.repeat(9000));
  });
});

describe('splitMergeTextMarkerSafe', () => {
  it('gibt kurzen Text unverändert zurück', () => {
    expect(splitMergeTextMarkerSafe('kurz', 100)).toEqual(['kurz']);
  });

  it('zerschneidet <<<A: … | B: …>>>-Marker nicht', () => {
    const text = 'x'.repeat(50) + '<<<A: foo | B: bar>>>' + 'y'.repeat(50);
    const parts = splitMergeTextMarkerSafe(text, 60);

    expect(parts.length).toBeGreaterThan(1);
    // Exakte Rekonstruktion möglich.
    expect(parts.join('')).toBe(text);
    // Marker bleibt in genau einem Teil vollständig enthalten.
    const withMarker = parts.filter((p) => p.includes('<<<A:'));
    expect(withMarker).toHaveLength(1);
    expect(withMarker[0]).toContain('<<<A: foo | B: bar>>>');
    // Keine Teil-Marker in anderen Teilen.
    for (const p of parts) {
      if (p.includes('<<<A:')) continue;
      expect(p).not.toContain('>>>');
      expect(p).not.toContain('| B:');
    }
  });
});

describe('joinMergeParts', () => {
  it('stellt Absatzumbrüche aus den Originalteilen wieder her', () => {
    const parts = ['Erster Absatz.\n\n', 'Zweiter Absatz.'];
    expect(joinMergeParts(parts, ['Erster Absatz.', 'Zweiter Absatz.'])).toBe(
      'Erster Absatz.\n\nZweiter Absatz.',
    );
  });

  it('klebt harte Schnitte ohne Whitespace direkt aneinander', () => {
    expect(joinMergeParts(['AAAA', 'BBBB'], ['AAAA', 'BBBB'])).toBe('AAAABBBB');
  });
});

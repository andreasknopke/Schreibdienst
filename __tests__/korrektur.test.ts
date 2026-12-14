/**
 * Tests für das tiefe Korrektur-Modul lib/korrektur.ts.
 *
 * Die Kette wird über die öffentliche Schnittstelle `correctDictation` mit einem
 * injizierten Fake-fetch gefahren — echtes Chunking, echte Bereinigung, echte
 * Guards; nur der Provider ist ein Fake. Damit ist das interface die Testfläche.
 */
import { correctDictation, cleanLLMOutput, extractDoctorName } from '@/lib/korrektur';
import type { NextRequest } from 'next/server';

// DB-abhängige Module mocken, damit kein DB-Import läuft.
const mockRuntime: { value: Record<string, unknown> } = { value: { llmProvider: 'openai' } };
jest.mock('@/lib/configDb', () => ({
  getRuntimeConfigWithRequest: jest.fn(async () => mockRuntime.value),
}));
jest.mock('@/lib/groupDictionaryDb', () => ({
  getPromptInsertsForUserGroupsWithRequest: jest.fn(async () => []),
  formatGroupPromptInsertSection: jest.fn(() => ''),
}));
const mockEffectivePrompt = jest.fn(
  async (_req: unknown, _key: string, base: string): Promise<{ text: string }> => ({ text: base }),
);
jest.mock('@/lib/promptOverrides', () => ({
  getEffectivePrompt: (...args: unknown[]) => (mockEffectivePrompt as (...a: unknown[]) => Promise<{ text: string }>)(...args),
}));
jest.mock('@/lib/llmPromptLog', () => ({
  addLlmPromptLog: jest.fn(() => 1),
  updateLlmPromptLog: jest.fn(),
}));

type Captured = { url: string; body: any };

function makeFetch(content: string | ((body: any) => string), captured: Captured[]): typeof fetch {
  return (async (_url: any, init: any) => {
    const body = JSON.parse(String(init.body));
    captured.push({ url: String(_url), body });
    const text = typeof content === 'function' ? content(body) : content;
    return {
      ok: true,
      status: 200,
      async json() {
        return { choices: [{ message: { content: text }, finish_reason: 'stop' }] };
      },
      async text() {
        return '';
      },
    } as unknown as Response;
  }) as typeof fetch;
}

const req = {} as NextRequest;

beforeEach(() => {
  process.env.OPENAI_API_KEY = 'sk-test';
  process.env.MISTRAL_API_KEY = 'mk-test';
  mockRuntime.value = { llmProvider: 'openai' };
  mockEffectivePrompt.mockClear();
});

describe('cleanLLMOutput', () => {
  it('entfernt Marker-Tags und Meta-Sätze', () => {
    const out = cleanLLMOutput('<<<DIKTAT_START>>>Der Patient ist stabil.<<<DIKTAT_ENDE>>> Der Text enthält keine Fehler.');
    expect(out).toBe('Der Patient ist stabil.');
  });

  it('liefert null bei Beispiel-Text aus dem Prompt (LLM-Fehlfunktion)', () => {
    expect(cleanLLMOutput('Der Patient äh klagt über Kopfschmerzen Punkt')).toBeNull();
  });

  it('bewahrt legitimes "Ergebnis:", wenn es im Original stand (safeReplace)', () => {
    const out = cleanLLMOutput('Ergebnis: negativ', 'Ergebnis: negativ');
    expect(out).toBe('Ergebnis: negativ');
  });

  it('entfernt "Ergebnis:"-Präfix, wenn er NICHT im Original stand', () => {
    const out = cleanLLMOutput('Ergebnis: Der Befund ist unauffällig.', 'Der Befund ist unauffällig.');
    expect(out).toBe('Der Befund ist unauffällig.');
  });

  it('entfernt umgebende Anführungszeichen', () => {
    expect(cleanLLMOutput('"Der Befund ist unauffällig."')).toBe('Der Befund ist unauffällig.');
  });

  it('entfernt Füllwörter aus der LLM-Ausgabe', () => {
    expect(cleanLLMOutput('Der Patient ähm klagt über Kopfschmerzen.')).toBe(
      'Der Patient klagt über Kopfschmerzen.',
    );
    expect(cleanLLMOutput('Ähm, der Befund ist hmm unauffällig.')).toBe(
      'Der Befund ist unauffällig.',
    );
  });
});

describe('extractDoctorName', () => {
  it('entfernt führende Ziffern', () => {
    expect(extractDoctorName('Mueller2')).toBe('Mueller');
    expect(extractDoctorName('DrMeier')).toBe('DrMeier');
  });
});

describe('correctDictation', () => {
  it('Einzel-Call: gibt bereinigten, geschützten Text zurück', async () => {
    const cap: Captured[] = [];
    const result = await correctDictation(req, 'Der Patient klagt ueber Kopfweh.', {
      username: 'Mueller2',
      basePrompt: 'BASIS',
      deps: { fetch: makeFetch('Der Patient klagt über Kopfweh.', cap) },
    });
    expect(cap.length).toBe(1);
    expect(result).toContain('Der Patient klagt über Kopfweh.');
  });

  it('baut den DIKTAT-KONTEXT mit Arzt und phonetischem Hinweis (worker-Modus)', async () => {
    const cap: Captured[] = [];
    await correctDictation(req, 'Text.', {
      username: 'Mueller2',
      patientName: 'Max Mustermann',
      basePrompt: 'BASIS',
      phoneticNameHint: true,
      deps: { fetch: makeFetch('Text.', cap) },
    });
    const system = cap[0].body.messages.find((m: any) => m.role === 'system').content;
    expect(system).toContain('DIKTAT-KONTEXT');
    expect(system).toContain('Patient: Max Mustermann');
    expect(system).toContain('Arzt: Dr. Mueller');
    expect(system).toContain('Korrigiere phonetisch ähnliche Namen');
  });

  it('ohne phoneticNameHint: kein phonetischer Hinweis (recorrect-Modus)', async () => {
    const cap: Captured[] = [];
    await correctDictation(req, 'Text.', {
      username: 'Mueller2',
      basePrompt: 'BASIS',
      phoneticNameHint: false,
      deps: { fetch: makeFetch('Text.', cap) },
    });
    const system = cap[0].body.messages.find((m: any) => m.role === 'system').content;
    expect(system).not.toContain('Korrigiere phonetisch ähnliche Namen');
  });

  it('nutzt getEffectivePrompt bei gesetztem overrideKey', async () => {
    const cap: Captured[] = [];
    await correctDictation(req, 'Text.', {
      username: 'u',
      basePrompt: 'BASIS',
      overrideKey: 'offline/recorrect-system-prompt',
      deps: { fetch: makeFetch('Text.', cap) },
    });
    expect(mockEffectivePrompt).toHaveBeenCalledWith(req, 'offline/recorrect-system-prompt', 'BASIS');
  });

  it('leere LLM-Antwort im Einzel-Call → Guards laufen auf leerem Ergebnis', async () => {
    const cap: Captured[] = [];
    const result = await correctDictation(req, 'Unveränderlicher Originaltext.', {
      username: 'u',
      basePrompt: 'BASIS',
      deps: { fetch: makeFetch('   ', cap) },
    });
    // Entspricht dem Verhalten vor dem Refactor: leere Antwort → leeres Ergebnis.
    expect(result).toBe('');
  });

  it('Prompt-Leak im Chunk → Chunk bleibt im Original erhalten', async () => {
    mockRuntime.value = { llmProvider: 'lmstudio', lmStudioUseApiMode: false };
    const cap: Captured[] = [];
    // Zwei Sätze → zwei Chunks; der LLM liefert den Prompt-Beispieltext (Fehlfunktion).
    const text = 'Erster Satz. Zweiter Satz.';
    const result = await correctDictation(req, text, {
      username: 'u',
      basePrompt: 'BASIS',
      maxSentences: 1,
      deps: { fetch: makeFetch('Der Patient äh klagt über Kopfschmerzen Punkt', cap) },
    });
    // cleanLLMOutput → null → correctInChunks ersetzt durch Original-Ausschnitt.
    expect(result).toContain('Erster Satz.');
    expect(result).toContain('Zweiter Satz.');
  });

  it('Cloud-Chunking: langer Text → mehrere LLM-Calls', async () => {
    const cap: Captured[] = [];
    const long = Array.from({ length: 2000 }, (_, i) => `Satz Nummer ${i} ist lang genug.`).join(' ');
    expect(long.length).toBeGreaterThan(40000);
    const result = await correctDictation(req, long, {
      username: 'u',
      basePrompt: 'BASIS',
      deps: { fetch: makeFetch((body) => body.messages.find((m: any) => m.role === 'user').content, cap) },
    });
    expect(cap.length).toBeGreaterThan(1);
    expect(typeof result).toBe('string');
  });

  it('LM-Studio-Satz-Chunking mit maxSentences und dedupe', async () => {
    mockRuntime.value = { llmProvider: 'lmstudio', lmStudioUseApiMode: false };
    const cap: Captured[] = [];
    const text = Array.from({ length: 60 }, (_, i) => `Das ist Satz Nummer ${i} mit etwas mehr Text.`).join(' ');
    await correctDictation(req, text, {
      username: 'u',
      basePrompt: 'BASIS',
      chunkPrompt: 'CHUNK',
      maxSentences: 25,
      dedupeAdjacentSentences: true,
      deps: { fetch: makeFetch((body) => body.messages.find((m: any) => m.role === 'user').content, cap) },
    });
    expect(cap.length).toBeGreaterThan(1);
    // Chunk-Calls nutzen das separate Chunk-Prompt.
    const systems = new Set(cap.map((c) => c.body.messages.find((m: any) => m.role === 'system').content));
    expect([...systems].some((s) => s.startsWith('CHUNK'))).toBe(true);
  });

  it('LM-Studio ohne maxSentences → Einzel-Call (recorrect-Verhalten)', async () => {
    mockRuntime.value = { llmProvider: 'lmstudio', lmStudioUseApiMode: false };
    const cap: Captured[] = [];
    await correctDictation(req, 'Nur ein kurzer Satz.', {
      username: 'u',
      basePrompt: 'BASIS',
      deps: { fetch: makeFetch('Nur ein kurzer Satz.', cap) },
    });
    expect(cap.length).toBe(1);
  });

  it('sendet <<<DIKTAT_START>>>/<<<DIKTAT_ENDE>>> um den User-Input', async () => {
    const cap: Captured[] = [];
    await correctDictation(req, 'Zu korrigierender Text.', {
      username: 'u',
      basePrompt: 'BASIS',
      deps: { fetch: makeFetch('Zu korrigierender Text.', cap) },
    });
    const user = cap[0].body.messages.find((m: any) => m.role === 'user').content;
    expect(user).toContain('<<<DIKTAT_START>>>');
    expect(user).toContain('<<<DIKTAT_ENDE>>>');
  });

  it('Single-Call am Token-Limit → chunkweiser Retry, Text bleibt erhalten', async () => {
    const cap: Captured[] = [];
    let calls = 0;
    // Erster Call: Abschnitt am Token-Limit (finish_reason=length).
    // Danach: jeder Chunk wird unverändert zurückgegeben.
    const fetchImpl = (async (_url: any, init: any) => {
      const body = JSON.parse(String(init.body));
      cap.push({ url: String(_url), body });
      calls++;
      const user = body.messages.find((m: any) => m.role === 'user').content as string;
      if (calls === 1) {
        return {
          ok: true,
          status: 200,
          async json() {
            return { choices: [{ message: { content: '' }, finish_reason: 'length' }] };
          },
          async text() {
            return '';
          },
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { choices: [{ message: { content: user }, finish_reason: 'stop' }] };
        },
        async text() {
          return '';
        },
      } as unknown as Response;
    }) as typeof fetch;

    const text = 'Der Patient klagt ueber Kopfweh und Fieber.';
    const result = await correctDictation(req, text, {
      username: 'u',
      basePrompt: 'BASIS',
      deps: { fetch: fetchImpl },
    });

    expect(cap.length).toBeGreaterThan(1);
    // Der Retry stellt kleinere Anfragen als der Original-Call.
    const userLens = cap.map((c) => (c.body.messages.find((m: any) => m.role === 'user').content as string).length);
    expect(Math.max(...userLens.slice(1))).toBeLessThan(userLens[0]);
    expect(result).toContain('Kopfweh');
    expect(result).toContain('Fieber');
  });

  it('permanentes Token-Limit → Fehler wird propagiert (kein stilles Weiterlaufen)', async () => {
    const fetchImpl = (async (_url: any, init: any) => {
      JSON.parse(String(init.body));
      return {
        ok: true,
        status: 200,
        async json() {
          return { choices: [{ message: { content: '' }, finish_reason: 'length' }] };
        },
        async text() {
          return '';
        },
      } as unknown as Response;
    }) as typeof fetch;

    await expect(
      correctDictation(req, 'Der Patient klagt ueber Kopfweh. Der Befund ist unauffaellig.', {
        username: 'u',
        basePrompt: 'BASIS',
        deps: { fetch: fetchImpl },
      }),
    ).rejects.toThrow(/Token-Limit|abgeschnitten/);
  });
});

/**
 * Tests für llmClient.chat über ein injiziertes Fake-fetch.
 * Prüft die Provider-Eigenheiten, die vorher über vier Stellen verstreut waren:
 *  - max_tokens: nur bei lmstudio, außer opts.maxTokens ist gesetzt
 *  - response_format json_object: nur bei openai + jsonMode
 *  - Authorization-Header: nur bei openai/mistral
 *  - API-Key-Validierung für Cloud-Provider
 *  - transform + trim des Antwort-Inhalts
 *  - Token-Limit-Fehler (HTTP 400 + finish_reason=length)
 */
import { chat, isLlmTokenLimitError, isTokenLimitErrorMessage, type LLMConfig } from '@/lib/llmClient';

// configDb wird nur von resolveConfig genutzt; hier mocken, damit kein DB-Import läuft.
jest.mock('@/lib/configDb', () => ({ getRuntimeConfigWithRequest: jest.fn() }));
// Prompt-Logging mocken, damit die In-Memory-Logik nicht im Test läuft.
const addLog = jest.fn(() => 1);
const updateLog = jest.fn();
jest.mock('@/lib/llmPromptLog', () => ({
  addLlmPromptLog: (...args: unknown[]) => addLog(...(args as [])),
  updateLlmPromptLog: (...args: unknown[]) => updateLog(...(args as [])),
}));

type Captured = { url: string; init: RequestInit };

function fakeFetch(responseBody: unknown, captured: Captured[]): typeof fetch {
  return (async (url: any, init: any) => {
    captured.push({ url: String(url), init });
    return {
      ok: true,
      status: 200,
      async json() {
        return responseBody;
      },
      async text() {
        return '';
      },
    } as unknown as Response;
  }) as typeof fetch;
}

const okResponse = {
  choices: [{ message: { content: '  Ergebnis  ' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 10, completion_tokens: 5 },
};

const openai: LLMConfig = { provider: 'openai', baseUrl: 'https://api.openai.com', apiKey: 'sk-test', model: 'gpt-4o-mini' };
const mistral: LLMConfig = { provider: 'mistral', baseUrl: 'https://api.mistral.ai', apiKey: 'mk-test', model: 'mistral-large-latest' };
const lmstudio: LLMConfig = { provider: 'lmstudio', baseUrl: 'http://localhost:1234', apiKey: 'lm-studio', model: 'local-model' };

const msgs = [{ role: 'user', content: 'hallo' }];

beforeEach(() => {
  addLog.mockClear();
  updateLog.mockClear();
});

function bodyOf(captured: Captured[]) {
  return JSON.parse(String(captured[0].init.body));
}

describe('llmClient.chat', () => {
  it('sendet max_tokens nur bei lmstudio (ohne opts.maxTokens)', async () => {
    const cap: Captured[] = [];
    await chat(lmstudio, msgs, {}, { fetch: fakeFetch(okResponse, cap) });
    expect(bodyOf(cap).max_tokens).toBeDefined();

    const cap2: Captured[] = [];
    await chat(openai, msgs, {}, { fetch: fakeFetch(okResponse, cap2) });
    expect(bodyOf(cap2).max_tokens).toBeUndefined();
  });

  it('sendet max_tokens an alle Provider, wenn opts.maxTokens gesetzt', async () => {
    const cap: Captured[] = [];
    await chat(openai, msgs, { maxTokens: 1200 }, { fetch: fakeFetch(okResponse, cap) });
    expect(bodyOf(cap).max_tokens).toBe(1200);
  });

  it('setzt response_format json_object nur bei openai + jsonMode', async () => {
    const capOai: Captured[] = [];
    await chat(openai, msgs, { jsonMode: true }, { fetch: fakeFetch(okResponse, capOai) });
    expect(bodyOf(capOai).response_format).toEqual({ type: 'json_object' });

    const capMis: Captured[] = [];
    await chat(mistral, msgs, { jsonMode: true }, { fetch: fakeFetch(okResponse, capMis) });
    expect(bodyOf(capMis).response_format).toBeUndefined();
  });

  it('setzt Authorization nur bei openai/mistral, nicht bei lmstudio', async () => {
    const capOai: Captured[] = [];
    await chat(openai, msgs, {}, { fetch: fakeFetch(okResponse, capOai) });
    expect((capOai[0].init.headers as any).Authorization).toBe('Bearer sk-test');

    const capLm: Captured[] = [];
    await chat(lmstudio, msgs, {}, { fetch: fakeFetch(okResponse, capLm) });
    expect((capLm[0].init.headers as any).Authorization).toBeUndefined();
  });

  it('wirft bei openai ohne nutzbaren API-Key', async () => {
    const cap: Captured[] = [];
    const noKey: LLMConfig = { ...openai, apiKey: 'not set' };
    await expect(chat(noKey, msgs, {}, { fetch: fakeFetch(okResponse, cap) })).rejects.toThrow(/API-Key/);
    expect(cap.length).toBe(0);
  });

  it('wendet transform an und trimmt den Inhalt', async () => {
    const cap: Captured[] = [];
    const res = await chat(openai, msgs, { transform: (c) => c.replace(/e/g, 'ä') }, { fetch: fakeFetch(okResponse, cap) });
    // '  Ergebnis  ' -> transform -> '  Ergäbnis  ' -> trim -> 'Ergäbnis'
    expect(res.content).toBe('Ergäbnis');
    expect(res.tokens).toEqual({ input: 10, output: 5 });
  });

  it('protokolliert nur bei gesetztem meta', async () => {
    const cap: Captured[] = [];
    await chat(openai, msgs, {}, { fetch: fakeFetch(okResponse, cap) });
    expect(addLog).not.toHaveBeenCalled();

    await chat(openai, msgs, { meta: { endpoint: 'test', username: 'u' } }, { fetch: fakeFetch(okResponse, cap) });
    expect(addLog).toHaveBeenCalledTimes(1);
    expect(updateLog).toHaveBeenCalledTimes(1);
  });

  // ── Token-Limit-Fehler ──────────────────────────────────────────────

  it('wirft LlmTokenLimitError bei HTTP 400 mit context_length_exceeded', async () => {
    const cap: Captured[] = [];
    const errorBody = {
      error: {
        message: 'This model\'s maximum context length is 4097 tokens. However, your messages resulted in 5000 tokens.',
        type: 'invalid_request_error',
        code: 'context_length_exceeded',
      },
    };
    const errorFetch = (async (url: any, init: any) => {
      cap.push({ url: String(url), init });
      return {
        ok: false,
        status: 400,
        async json() { return errorBody; },
        async text() { return JSON.stringify(errorBody); },
      } as unknown as Response;
    }) as typeof fetch;

    await expect(chat(openai, msgs, {}, { fetch: errorFetch })).rejects.toThrow(/context_length_exceeded|maximum context length/);
  });

  it('wirft LlmTokenLimitError bei finish_reason=length mit failOnTruncation', async () => {
    const cap: Captured[] = [];
    const truncatedResponse = {
      choices: [{ message: { content: 'Abgeschnittener Text...' }, finish_reason: 'length' }],
    };
    const truncatedFetch = (async (url: any, init: any) => {
      cap.push({ url: String(url), init });
      return {
        ok: true,
        status: 200,
        async json() { return truncatedResponse; },
        async text() { return ''; },
      } as unknown as Response;
    }) as typeof fetch;

    await expect(
      chat(openai, msgs, { failOnTruncation: true }, { fetch: truncatedFetch })
    ).rejects.toThrow(/Token-Limit|abgeschnitten/);
  });

  it('gibt finish_reason=length ohne failOnTruncation normal zurück', async () => {
    const cap: Captured[] = [];
    const truncatedResponse = {
      choices: [{ message: { content: 'Abgeschnittener Text...' }, finish_reason: 'length' }],
    };
    const truncatedFetch = (async (url: any, init: any) => {
      cap.push({ url: String(url), init });
      return {
        ok: true,
        status: 200,
        async json() { return truncatedResponse; },
        async text() { return ''; },
      } as unknown as Response;
    }) as typeof fetch;

    const result = await chat(openai, msgs, {}, { fetch: truncatedFetch });
    expect(result.content).toBe('Abgeschnittener Text...');
    expect(result.finishReason).toBe('length');
  });

  it('isTokenLimitErrorMessage erkennt typische Provider-Fehler', () => {
    expect(isTokenLimitErrorMessage('context_length_exceeded')).toBe(true);
    expect(isTokenLimitErrorMessage('maximum context length is 4097')).toBe(true);
    expect(isTokenLimitErrorMessage('This model\'s maximum context length')).toBe(true);
    expect(isTokenLimitErrorMessage('too many tokens')).toBe(true);
    expect(isTokenLimitErrorMessage('prompt is too long')).toBe(true);
    expect(isTokenLimitErrorMessage('n_ctx exceeded')).toBe(true);
    expect(isTokenLimitErrorMessage('max_tokens limit reached')).toBe(true);
    expect(isTokenLimitErrorMessage('connection refused')).toBe(false);
    expect(isTokenLimitErrorMessage('internal server error')).toBe(false);
  });
});

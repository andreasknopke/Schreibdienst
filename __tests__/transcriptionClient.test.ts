/**
 * Tests für lib/transcriptionClient über die injizierte fetch-Naht
 * (deps.fetch). Prüft FormData-Aufbau, Fehlerbehandlung und die
 * Retry-Logik von transcribeUtteranceWithRetry.
 */
import {
  transcribeOnce,
  transcribeUtteranceWithRetry,
  type TranscribeRequestOptions,
  type TranscribeClientDeps,
} from '@/lib/transcriptionClient';

jest.mock('@/lib/fetchWithDbToken', () => ({
  fetchWithDbToken: jest.fn(),
}));

type Captured = { url: string; options: RequestInit };

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textRes(text: string, status = 200): Response {
  return new Response(text, { status });
}

function fakeFetch(responses: Response[], captured: Captured[]): TranscribeClientDeps['fetch'] {
  let i = 0;
  return (async (url: any, options: any) => {
    captured.push({ url: String(url), options });
    const res = responses[Math.min(i, responses.length - 1)];
    i++;
    return res;
  }) as TranscribeClientDeps['fetch'];
}

function makeAudio(): Blob {
  return new Blob([Buffer.from('fake-audio-bytes')], { type: 'audio/webm' });
}

describe('transcribeOnce', () => {
  it('baut den FormData-Body mit allen Feldern', async () => {
    const captured: Captured[] = [];
    const deps: TranscribeClientDeps = { fetch: fakeFetch([jsonRes({ text: 'Befund' })], captured) };
    const opts: TranscribeRequestOptions = {
      username: 'dr.who',
      dictionarySet: 'medical',
      audioDurationSeconds: 12.5,
      statsEvent: true,
      filename: 'custom.webm',
    };

    const result = await transcribeOnce(makeAudio(), opts, deps);

    expect(captured[0].url).toBe('/api/transcribe');
    const form = captured[0].options.body as FormData;
    expect(form.get('username')).toBe('dr.who');
    expect(form.get('dictionarySet')).toBe('medical');
    expect(form.get('speed_mode')).toBe('turbo');
    expect(form.get('stats_event')).toBe('true');
    expect(form.get('audio_duration_seconds')).toBe('12.5');
    expect(result.text).toBe('Befund');
  });

  it('lässt optionale Felder weg wenn nicht gesetzt', async () => {
    const captured: Captured[] = [];
    const deps: TranscribeClientDeps = { fetch: fakeFetch([jsonRes({ text: '' })], captured) };

    await transcribeOnce(makeAudio(), {}, deps);

    const form = captured[0].options.body as FormData;
    expect(form.get('username')).toBeNull();
    expect(form.get('dictionarySet')).toBeNull();
    expect(form.get('stats_event')).toBeNull();
    expect(form.get('audio_duration_seconds')).toBeNull();
  });

  it('wirft mit gekürzter Server-Fehlermeldung', async () => {
    const longMessage = 'x'.repeat(500);
    const captured: Captured[] = [];
    const deps: TranscribeClientDeps = { fetch: fakeFetch([jsonRes({ message: longMessage }, 500)], captured) };

    await expect(transcribeOnce(makeAudio(), {}, deps)).rejects.toThrow(
      /Transkription fehlgeschlagen \(500\)/
    );
  });

  it('akzeptiert auch Nicht-JSON-Fehlerantworten', async () => {
    const captured: Captured[] = [];
    const deps: TranscribeClientDeps = { fetch: fakeFetch([textRes('Bad Gateway', 502)], captured) };

    await expect(transcribeOnce(makeAudio(), {}, deps)).rejects.toThrow(
      'Transkription fehlgeschlagen (502)'
    );
  });
});

describe('transcribeUtteranceWithRetry', () => {
  it('gibt den Text im ersten Versuch zurück', async () => {
    const captured: Captured[] = [];
    const deps: TranscribeClientDeps = { fetch: fakeFetch([jsonRes({ text: 'Utterance' })], captured) };

    const result = await transcribeUtteranceWithRetry(makeAudio(), 'Kontext', {}, deps);

    expect(captured).toHaveLength(1);
    const form = captured[0].options.body as FormData;
    expect(form.get('prompt_context')).toBe('Kontext');
    expect(result.text).toBe('Utterance');
  });

  it('wiederholt nach Fehlern bis zum Erfolg', async () => {
    jest.useFakeTimers();
    const captured: Captured[] = [];
    const deps: TranscribeClientDeps = {
      fetch: fakeFetch([textRes('fail', 500), jsonRes({ text: 'Beim zweiten Versuch' })], captured),
    };

    const promise = transcribeUtteranceWithRetry(makeAudio(), '', {}, deps);
    // Backoff (500ms) überspringen
    await jest.advanceTimersByTimeAsync(3000);
    const result = await promise;

    jest.useRealTimers();
    expect(captured).toHaveLength(2);
    expect(result.text).toBe('Beim zweiten Versuch');
  });

  it('wirft nach allen drei Versuchen', async () => {
    jest.useFakeTimers();
    const captured: Captured[] = [];
    const deps: TranscribeClientDeps = { fetch: fakeFetch([textRes('down', 503)], captured) };

    const promise = transcribeUtteranceWithRetry(makeAudio(), '', {}, deps);
    const assertion = expect(promise).rejects.toThrow('HTTP 503');
    await jest.advanceTimersByTimeAsync(10000);
    await assertion;

    jest.useRealTimers();
    expect(captured).toHaveLength(3);
  });
});

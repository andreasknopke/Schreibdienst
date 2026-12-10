/**
 * Tests für lib/transcriptionPipeline über ein injiziertes fake-fetch
 * (options.fetch). Prüft das gemeinsame Pipeline-Interface transcribe():
 *  - FormData-Aufbau und Antwort-Mapping je Provider
 *  - Prompt-Halluzinations-Wiederholung (Retry ohne initial_prompt)
 *  - Fehler ohne Provider-Fallback
 *  - parseGradioSSE, detectAndRemoveRepetition, looksLikePromptParrot
 */
import {
  transcribe,
  parseGradioSSE,
  detectAndRemoveRepetition,
  looksLikePromptParrot,
  type TranscribeOptions,
} from '@/lib/transcriptionPipeline';

// FFmpeg-Konvertierung und Config-DB haben hier nichts zu prüfen – mocken.
jest.mock('@/lib/audioCompression', () => ({
  normalizeAudioForWhisper: async (data: Buffer, mimeType: string) => ({
    data,
    mimeType,
    normalized: false,
  }),
}));
jest.mock('@/lib/configDb', () => ({
  getVoxtralLocalModelName: () => 'mocked-voxtral-model',
  getVoxtralLocalBaseUrl: (useUrl2?: boolean) =>
    ((useUrl2
      ? (process.env.VOXTRAL_LOCAL_URL2 || process.env.VOXTRAL_LOCAL_URL)
      : process.env.VOXTRAL_LOCAL_URL) || 'http://localhost:8000').replace(/\/+$/, ''),
}));

type Captured = { url: string; init: RequestInit };

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function textRes(text: string, status = 200): Response {
  return new Response(text, { status });
}

function fakeFetch(responses: Response[], captured: Captured[]): typeof fetch {
  let i = 0;
  return (async (url: any, init: any) => {
    captured.push({ url: String(url), init });
    const res = responses[Math.min(i, responses.length - 1)];
    i++;
    return res;
  }) as unknown as typeof fetch;
}

function makeAudio(): Blob {
  return new Blob([Buffer.from('fake-audio-bytes')], { type: 'audio/webm' });
}

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe('parseGradioSSE', () => {
  it('parst complete-Ereignis mit JSON-Daten', () => {
    const sse = 'event: complete\ndata: ["Hallo Welt", null]';
    const result = parseGradioSSE(sse);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(['Hallo Welt', null]);
  });

  it('parst error-Ereignis mit JSON-Fehlermeldung', () => {
    const sse = 'event: error\ndata: {"message": "CUDA out of memory"}';
    const result = parseGradioSSE(sse);
    expect(result.success).toBe(false);
    expect(result.error).toBe('CUDA out of memory');
  });

  it('parst error-Ereignis ohne Details', () => {
    const sse = 'event: error\ndata: null';
    const result = parseGradioSSE(sse);
    expect(result.success).toBe(false);
    expect(result.error).toBe('Unknown Gradio error');
  });

  it('akzeptiert Datenarray ohne complete-Ereignis', () => {
    const sse = 'data: ["Text"]';
    const result = parseGradioSSE(sse);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(['Text']);
  });
});

describe('detectAndRemoveRepetition', () => {
  it('entfernt wiederholte Phrasen', () => {
    const input =
      'Das ist ein langer Testtext hier, das ist ein langer Testtext hier, das ist ein langer Testtext hier';
    const cleaned = detectAndRemoveRepetition(input);
    expect(cleaned).not.toBe(input);
    expect(cleaned.toLowerCase().split('das ist ein langer testtext hier')).toHaveLength(2); // 1 Vorkommen
  });

  it('lässt kurzen Text unverändert', () => {
    const input = 'Hallo Welt';
    expect(detectAndRemoveRepetition(input)).toBe(input);
  });

  it('lässt Text ohne Wiederholung unverändert', () => {
    const input = 'Befund am 01.02.2026, Patient stabil, keine Auffälligkeiten';
    expect(detectAndRemoveRepetition(input)).toBe(input);
  });
});

describe('looksLikePromptParrot', () => {
  const prompt = 'Apophysenring, Bandscheibe, Bandscheibenvorfall';

  it('erkennt Prompt-Nachplappern (nur Prompt-Wörter)', () => {
    expect(looksLikePromptParrot('Apophysenring Bandscheibe Apophysenring', prompt)).toBe(true);
  });

  it('lässt normale Transkription durch', () => {
    expect(
      looksLikePromptParrot('Der Patient klagt über Schmerzen im unteren Rückenbereich.', prompt)
    ).toBe(false);
  });

  it('erfordert mehr als zwei Wörter', () => {
    expect(looksLikePromptParrot('Bandscheibe Bandscheibe', prompt)).toBe(false);
  });
});

describe('transcribe – WhisperX (FastAPI)', () => {
  beforeEach(() => {
    process.env.WHISPER_SERVICE_URL = 'http://localhost:5000';
  });

  it('sendet FormData mit Sprache/Modus und mappt die Antwort', async () => {
    const captured: Captured[] = [];
    const fetchImpl = fakeFetch(
      [jsonRes({ text: 'Befund ohne Auffälligkeiten', segments: [], language: 'de' })],
      captured
    );
    const options: TranscribeOptions = {
      filename: 'audio.webm',
      provider: 'whisperx',
      speedMode: 'turbo',
      fetch: fetchImpl,
    };

    const result = await transcribe(makeAudio(), options);

    expect(captured[0].url).toBe('http://localhost:5000/transcribe');
    const form = captured[0].init.body as FormData;
    expect(form.get('language')).toBe('de');
    expect(form.get('align')).toBe('false');
    expect(form.get('speed_mode')).toBe('turbo');
    expect(result.provider).toBe('whisperx');
    expect(result.text).toBe('Befund ohne Auffälligkeiten');
  });

  it('wiederholt ohne initial_prompt bei Prompt-Nachplappern', async () => {
    const parrot = 'Apophysenring Bandscheibe Apophysenring Bandscheibe';
    const captured: Captured[] = [];
    const fetchImpl = fakeFetch(
      [
        jsonRes({ text: parrot, segments: [], language: 'de' }),
        jsonRes({ text: 'Corpus vertebrale ohne Befund', segments: [], language: 'de' }),
      ],
      captured
    );
    const options: TranscribeOptions = {
      filename: 'audio.webm',
      provider: 'whisperx',
      initialPrompt: 'Apophysenring, Bandscheibe',
      fetch: fetchImpl,
    };

    const result = await transcribe(makeAudio(), options);

    expect(captured).toHaveLength(2);
    const firstForm = captured[0].init.body as FormData;
    const secondForm = captured[1].init.body as FormData;
    expect(firstForm.get('initial_prompt')).toBe('Apophysenring, Bandscheibe');
    expect(secondForm.get('initial_prompt')).toBeNull();
    expect(result.text).toBe('Corpus vertebrale ohne Befund');
  });

  it('wirft bei HTTP-Fehler ohne Provider-Wechsel', async () => {
    const captured: Captured[] = [];
    const fetchImpl = fakeFetch([textRes('GPU busy', 500)], captured);
    await expect(
      transcribe(makeAudio(), { filename: 'audio.webm', provider: 'whisperx', fetch: fetchImpl })
    ).rejects.toThrow('WhisperX API error (500): GPU busy');
    expect(captured).toHaveLength(1); // kein Fallback auf anderen Provider
  });
});

describe('transcribe – WhisperX über Gradio', () => {
  beforeEach(() => {
    process.env.WHISPER_SERVICE_URL = 'http://localhost:7860';
    process.env.WHISPER_AUTH_USERNAME = 'arzt';
    process.env.WHISPER_AUTH_PASSWORD = 'geheim';
  });

  it('sendet Login als Formular mit username und password', async () => {
    const captured: Captured[] = [];
    const loginRes = new Response('{"success":true}', {
      status: 200,
      headers: { 'set-cookie': 'access-token-abc=token123; Path=/' },
    });
    const fetchImpl = fakeFetch(
      [
        loginRes,
        jsonRes([{ path: '/tmp/audio.webm' }]),
        jsonRes({ event_id: 'evt-1' }),
        new Response('event: complete\ndata: ["Hallo Welt"]'),
      ],
      captured
    );

    const result = await transcribe(makeAudio(), {
      filename: 'audio.webm',
      provider: 'whisperx',
      fetch: fetchImpl,
    });

    expect(result.text).toBe('Hallo Welt');
    const loginCall = captured[0];
    expect(loginCall.url).toBe('http://localhost:7860/login');
    // Gradio validiert /login als OAuth2PasswordRequestForm: beide Felder sind Pflicht,
    // sonst antwortet FastAPI mit 422 Unprocessable Entity.
    const loginParams = new URLSearchParams(String(loginCall.init.body));
    expect(loginParams.get('username')).toBe('arzt');
    expect(loginParams.get('password')).toBe('geheim');
  });
});

describe('transcribe – Mistral Cloud', () => {
  it('ohne MISTRAL_API_KEY schlägt der Aufruf fehl (kein Fallback)', async () => {
    delete process.env.MISTRAL_API_KEY;
    const captured: Captured[] = [];
    const fetchImpl = fakeFetch([jsonRes({ text: 'x' })], captured);
    await expect(
      transcribe(makeAudio(), { filename: 'audio.webm', provider: 'mistral', fetch: fetchImpl })
    ).rejects.toThrow('MISTRAL_API_KEY not configured');
    expect(captured).toHaveLength(0);
  });

  it('mappt Segmente und verteilt fehlende Wort-Timestamps', async () => {
    process.env.MISTRAL_API_KEY = 'mk-test';
    const captured: Captured[] = [];
    const body = {
      text: 'Zeile eins',
      segments: [{ text: 'Zeile eins', start: 0, end: 2, words: [] }],
      language: 'de',
    };
    const fetchImpl = fakeFetch([jsonRes(body)], captured);

    const result = await transcribe(makeAudio(), {
      filename: 'audio.webm',
      provider: 'mistral',
      fetch: fetchImpl,
    });

    expect(captured[0].url).toBe('https://api.mistral.ai/v1/audio/transcriptions');
    const form = captured[0].init.body as FormData;
    expect(form.get('model')).toBe('voxtral-mini-latest');
    expect(form.get('language')).toBe('de');
    expect(captured[0].init.headers).toMatchObject({ Authorization: 'Bearer mk-test' });
    expect(result.provider).toBe('mistral');
    expect(result.segments[0].words).toBeDefined();
    expect(result.segments[0].words!.length).toBe(2);
  });
});

describe('transcribe – Voxtral lokal', () => {
  it('POSTet an /v1/audio/transcriptions mit Modell und Temperatur 0', async () => {
    process.env.VOXTRAL_LOCAL_URL = 'http://localhost:8000';
    const captured: Captured[] = [];
    const fetchImpl = fakeFetch([jsonRes({ text: 'Befund unauffällig', language: 'de' })], captured);

    const result = await transcribe(makeAudio(), {
      filename: 'audio.webm',
      provider: 'voxtral_local',
      fetch: fetchImpl,
    });

    expect(captured[0].url).toBe('http://localhost:8000/v1/audio/transcriptions');
    const form = captured[0].init.body as FormData;
    expect(form.get('model')).toBe('mocked-voxtral-model');
    expect(form.get('response_format')).toBe('verbose_json');
    expect(form.getAll('timestamp_granularities[]')).toEqual(['segment', 'word']);
    expect(form.get('temperature')).toBe('0.0');
    expect(result.provider).toBe('voxtral_local');
    expect(result.text).toBe('Befund unauffällig');
    expect(result.segments).toEqual([]);
  });

  it('baut Segmente aus words[] (Cohere Transcribe liefert keine segments[])', async () => {
    process.env.VOXTRAL_LOCAL_URL = 'http://localhost:8000';
    const captured: Captured[] = [];
    const body = {
      text: 'Erster Satz. Zweiter Satz.',
      language: 'de',
      segments: [],
      words: [
        { word: 'Erster', start: 0, end: 0.5 },
        { word: 'Satz.', start: 0.5, end: 1.0 },
        { word: 'Zweiter', start: 1.2, end: 1.7 },
        { word: 'Satz.', start: 1.7, end: 2.2 },
      ],
    };
    const fetchImpl = fakeFetch([jsonRes(body)], captured);

    const result = await transcribe(makeAudio(), {
      filename: 'audio.webm',
      provider: 'voxtral_local',
      fetch: fetchImpl,
    });

    expect(result.segments).toHaveLength(2);
    expect(result.segments[0]).toMatchObject({ text: 'Erster Satz.', start: 0, end: 1.0 });
    expect(result.segments[0].words).toEqual([
      { word: 'Erster', start: 0, end: 0.5 },
      { word: 'Satz.', start: 0.5, end: 1.0 },
    ]);
    expect(result.segments[1].start).toBe(1.2);
  });

  it('verteilt fehlende Wort-Timestamps innerhalb gelieferter Segmente', async () => {
    process.env.VOXTRAL_LOCAL_URL = 'http://localhost:8000';
    const captured: Captured[] = [];
    const body = {
      text: 'Zeile eins',
      language: 'de',
      segments: [{ text: 'Zeile eins', start: 0, end: 2 }],
    };
    const fetchImpl = fakeFetch([jsonRes(body)], captured);

    const result = await transcribe(makeAudio(), {
      filename: 'audio.webm',
      provider: 'voxtral_local',
      fetch: fetchImpl,
    });

    expect(result.segments).toHaveLength(1);
    expect(result.segments[0].words).toEqual([
      { word: 'Zeile', start: 0, end: 1 },
      { word: 'eins', start: 1, end: 2 },
    ]);
  });

  it('fällt bei abgelehntem verbose_json auf response_format=json zurück', async () => {
    process.env.VOXTRAL_LOCAL_URL = 'http://localhost:8000';
    const captured: Captured[] = [];
    const fetchImpl = fakeFetch(
      [jsonRes({ error: 'unsupported response_format' }, 400), jsonRes({ text: 'Nur Text', language: 'de' })],
      captured,
    );

    const result = await transcribe(makeAudio(), {
      filename: 'audio.webm',
      provider: 'voxtral_local',
      fetch: fetchImpl,
    });

    expect(captured).toHaveLength(2);
    expect((captured[1].init.body as FormData).get('response_format')).toBe('json');
    expect(result.text).toBe('Nur Text');
    expect(result.segments).toEqual([]);
  });

  it('nutzt VOXTRAL_LOCAL_URL2 wenn useVoxtralUrl2 gesetzt ist', async () => {
    process.env.VOXTRAL_LOCAL_URL = 'http://localhost:8000';
    process.env.VOXTRAL_LOCAL_URL2 = 'http://gpu2.internal:8000/';
    const captured: Captured[] = [];
    const fetchImpl = fakeFetch([jsonRes({ text: 'Zweiter Endpoint', language: 'de' })], captured);

    const result = await transcribe(makeAudio(), {
      filename: 'audio.webm',
      provider: 'voxtral_local',
      useVoxtralUrl2: true,
      fetch: fetchImpl,
    });

    expect(captured[0].url).toBe('http://gpu2.internal:8000/v1/audio/transcriptions');
    expect(result.text).toBe('Zweiter Endpoint');
    delete process.env.VOXTRAL_LOCAL_URL2;
  });

  it('wirft bei HTTP-Fehler', async () => {
    const captured: Captured[] = [];
    const fetchImpl = fakeFetch([textRes('vLLM down', 502)], captured);
    await expect(
      transcribe(makeAudio(), { filename: 'audio.webm', provider: 'voxtral_local', fetch: fetchImpl })
    ).rejects.toThrow('Voxtral-Local API error (502): vLLM down');
  });
});

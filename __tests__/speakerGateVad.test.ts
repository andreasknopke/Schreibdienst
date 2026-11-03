/**
 * @jest-environment jsdom
 *
 * Integrationstest: Speaker-Gate im VAD-Pfad.
 *
 * Der Beweis, den die Unit-Tests nicht fuehren koennen, ist zweigeteilt.
 * Erstens: Ist das Gate AUS, bleibt der VAD-Pfad exakt der fruhere – es wird
 * nie eine Stimme bewertet. Zweitens: Ist es AN, faellt eine fremde Passage
 * vor der Transkription raus, ohne die Uebergabe zu erreichen.
 *
 * Dazu wird vad-web gegen eine Attrappe getauscht, deren Callbacks
 * (onSpeechStart / onFrameProcessed / onSpeechEnd / onVADMisfire) der Test von
 * aussen ausloest. Die Reihenfolge, die im echten Betrieb das Mikrofon
 * uebernimmt, laesst sich so gezielt nachbauen.
 */

// React 18 verlangt das Flag, sonst meldet jede setState-Aenderung aus dem
// Hook heraus "not wrapped in act" und ueerberschreibt damit die echten Befunde.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockScoreUtterance = jest.fn();
const mockWarm = jest.fn<Promise<boolean>, [], any>();
const mockDispose = jest.fn<Promise<void>, [], any>();

jest.mock('@/lib/speakerGate', () => {
  const actual = jest.requireActual('@/lib/speakerGate');
  return {
    ...actual,
    scoreUtterance: (...args: any[]) => mockScoreUtterance(...args),
    warmSpeakerModel: () => mockWarm(),
    disposeSpeakerGate: () => mockDispose(),
  };
});

type VadCallbacks = {
  onSpeechStart: () => void;
  onSpeechEnd: (audio: Float32Array) => void | Promise<void>;
  onVADMisfire: () => void;
  onFrameProcessed: (probs: any, frame: Float32Array) => void;
};

// Faengt die MicVAD-Optionen, damit der Test die Callbacks ausloesen kann.
const captured: { callbacks: VadCallbacks | null; setOptions: jest.Mock | null } = {
  callbacks: null,
  setOptions: null,
};

jest.mock('@ricky0123/vad-web', () => ({
  MicVAD: {
    new: jest.fn(async (opts: any) => {
      captured.callbacks = opts;
      const frameProcessor = { setOptions: jest.fn() };
      captured.setOptions = frameProcessor.setOptions;
      return {
        start: jest.fn(async () => {}),
        pause: jest.fn(async () => {}),
        destroy: jest.fn(async () => {}),
        frameProcessor,
        // vad-web legt seinen AudioContext erst in start() an. 48 kHz sind der
        // Regelfall und hier der eigentliche Zweck: das Modell braucht 16 kHz.
        _audioContext: { state: 'running', sampleRate: 48000, resume: jest.fn() },
      };
    }),
  },
  utils: {
    encodeWAV: (samples: Float32Array) => {
      const buf = new ArrayBuffer(samples.length * 2);
      new DataView(buf).setFloat32(0, 0);
      return buf;
    },
  },
}));

const mockGetStream = jest.fn(async () => {
  const track = { stop: jest.fn(), readyState: 'live' };
  return {
    getAudioTracks: () => [track],
    // destroy() stoppt den Warm-Stream ueber getTracks, ensureWarmStream prueft
    // getAudioTracks – beides muss die Attrappe liefern.
    getTracks: () => [track],
  };
});
const mockResumeMicContext = jest.fn(async () => true);

jest.mock('@/lib/MicrophoneContext', () => ({
  // Identisches Objekt bei jedem Render: ein neues pro Render wurde den
  // Warm-Stream-Effect (abhaengig von getMicStream) bei jedem Render ausloesen.
  useMicrophone: () => ({
    getStream: mockGetStream,
    resumeMicContext: mockResumeMicContext,
  }),
}));

import React, { act } from 'react';
import ReactDOM from 'react-dom/client';
import { useVadChunking } from '@/lib/useVadChunking';

const FRAME_SAMPLES = 1536;
const CONTEXT_RATE = 48000;

function frame(): Float32Array {
  return new Float32Array(FRAME_SAMPLES).fill(0.1);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Rendert den Hook und liefert das aktuelle Ergebnis.
 *
 * Ein eigenes Harness statt @testing-library/react, weil das Projekt diese
 * Abhaengigkeit nicht mitfuehrt.
 */
function renderUseVadChunking(opts: {
  onUtterance: jest.Mock;
  enabled: boolean;
  profile: number[];
  threshold?: number;
  utterancePauseMs?: number;
}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = ReactDOM.createRoot(container);
  const ref: { current: any } = { current: null };
  const { onUtterance, enabled, profile } = opts;
  const threshold = opts.threshold ?? 0.33;

  function Harness() {
    ref.current = useVadChunking({
      onUtterance,
      vadThreshold: 0.42,
      speakerGate: { enabled, profile, threshold },
      utterancePauseMs: opts.utterancePauseMs,
    });
    return null;
  }

  act(() => {
    root.render(React.createElement(Harness));
  });
  return {
    result: ref,
    /** Rendert den Hook mit neuem `utterancePauseMs` erneut. */
    setPause: (utterancePauseMs?: number) => {
      opts.utterancePauseMs = utterancePauseMs;
      act(() => {
        root.render(React.createElement(Harness));
      });
    },
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

/**
 * Startet die Aufnahme.
 *
 * `doFirstStart` wartet bis 30 Pre-Roll-Frames beisammen sind (max. 3 s). Da
 * die Attrappe kein echtes Mikrofon liefert, fuellen wir die Frames von aussen
 * nach, bis der Pre-Roll durch ist.
 */
async function startCapture(result: { current: any }): Promise<VadCallbacks> {
  let finished = false;
  const started = act(async () => {
    await result.current.start();
    finished = true;
  });

  for (let i = 0; i < 200 && !captured.callbacks; i++) await sleep(5);
  const cb = captured.callbacks!;
  expect(cb).toBeTruthy();

  for (let i = 0; i < 80 && !finished; i++) {
    for (let k = 0; k < 31; k++) cb.onFrameProcessed({ isSpeech: 0.9 }, frame());
    await sleep(50);
  }
  await started;
  return cb;
}

/** Spricht `seconds` lang. */
function speak(cb: VadCallbacks, seconds: number) {
  act(() => {
    cb.onSpeechStart();
    const frames = Math.max(1, Math.round((seconds * CONTEXT_RATE) / FRAME_SAMPLES));
    for (let i = 0; i < frames; i++) cb.onFrameProcessed({ isSpeech: 0.9 }, frame());
  });
}

/**
 * Laesst die Mikrotaskronung durchlaufen, damit die Gate-Entscheidung
 * ankommt. Im echten Betrieb liegt zwischen Sprechen und Stop-Klick immer
 * echte Zeit – ohne dieses Nachgeben wuerde stop() gegen ein noch leeres
 * Urteil antreten und der Test ein Verhalten zeigen, das es real nicht gibt.
 */
const settle = () => sleep(10);

async function endSpeech(cb: VadCallbacks) {
  await act(async () => {
    await cb.onSpeechEnd(new Float32Array(FRAME_SAMPLES * 100).fill(0.1));
  });
}

let cleanup: (() => void) | null = null;

function setup(opts: { enabled: boolean; profile?: number[]; threshold?: number; utterancePauseMs?: number }) {
  const onUtterance = jest.fn();
  const h = renderUseVadChunking({
    onUtterance,
    enabled: opts.enabled,
    profile: opts.profile ?? [],
    threshold: opts.threshold,
    utterancePauseMs: opts.utterancePauseMs,
  });
  cleanup = h.cleanup;
  return { result: h.result, onUtterance };
}

beforeEach(() => {
  jest.clearAllMocks();
  captured.callbacks = null;
  captured.setOptions = null;
  mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.8 });
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
});

describe('Gate ist deaktiviert – der Produktivfall', () => {
  it('ruft das Gate waehrend der gesamten Aufnahme nie auf', async () => {
    const { result, onUtterance } = setup({ enabled: false });
    const cb = await startCapture(result);
    speak(cb, 5);
    await endSpeech(cb);
    expect(onUtterance).toHaveBeenCalledTimes(1);
    expect(mockScoreUtterance).not.toHaveBeenCalled();
  });

  it('ruft auch bei langem Sprechen nichts auf', async () => {
    const { result, onUtterance } = setup({ enabled: false, profile: [0.1, 0.2] });
    const cb = await startCapture(result);
    speak(cb, 10);
    await endSpeech(cb);
    expect(mockScoreUtterance).not.toHaveBeenCalled();
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });
});

describe('Gate ist aktiv', () => {
  it('laesst eine eigene Passage durch', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.8 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await endSpeech(cb);
    expect(mockScoreUtterance).toHaveBeenCalledTimes(1);
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });

  it('verwirft eine fremde Passage, ohne sie zu uebergeben', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.1 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await endSpeech(cb);
    expect(mockScoreUtterance).toHaveBeenCalledTimes(1);
    expect(onUtterance).not.toHaveBeenCalled();
  });

  it('zaehlt eine verworfene Passage', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.1 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await endSpeech(cb);
    expect(result.current.gateDropped.current).toBe(1);
    expect(onUtterance).not.toHaveBeenCalled();
  });

  it('laesst durch, wenn der Score genau auf der Schwelle liegt', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.33 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await endSpeech(cb);
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });

  it('laesst durch, wenn das Gate einen Fehler meldet', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 1, error: 'timeout' });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await endSpeech(cb);
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });

  it('laesst durch, wenn kein Profil angelegt ist', async () => {
    const { result, onUtterance } = setup({ enabled: true, profile: [] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await endSpeech(cb);
    expect(mockScoreUtterance).not.toHaveBeenCalled();
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });

  it('nutzt die eingestellte Schwelle, nicht den Default', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.4 });
    const { result, onUtterance } = setup({
      enabled: true,
      profile: [0.5, 0.5],
      threshold: 0.5,
    });
    const cb = await startCapture(result);
    speak(cb, 3);
    await endSpeech(cb);
    expect(onUtterance).not.toHaveBeenCalled();
  });
});

describe('Kurze Passagen', () => {
  it('bewertet einen Satz unter dem Fenster am Ende nach', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.1 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    // 0.5 s – bleibt unter dem 2-s-Fenster, haette also nie ausgewertet.
    speak(cb, 0.5);
    await endSpeech(cb);
    expect(mockScoreUtterance).toHaveBeenCalledTimes(1);
    expect(onUtterance).not.toHaveBeenCalled();
  });

  it('laesst einen zu kurzen Satz durch, wenn er dem Nutzer gehoert', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.7 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 0.5);
    await endSpeech(cb);
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });
});

describe('Bewertungspaare', () => {
  it('bewertet pro Utterance genau einmal, auch bei langem Sprechen', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.8 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 8);
    await endSpeech(cb);
    expect(mockScoreUtterance).toHaveBeenCalledTimes(1);
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });

  it('bewertet jede Utterance erneut, statt das fruehere Urteil zu wiederholen', async () => {
    mockScoreUtterance
      .mockResolvedValueOnce({ ok: true, score: 0.1 })
      .mockResolvedValueOnce({ ok: true, score: 0.9 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await endSpeech(cb);
    expect(onUtterance).not.toHaveBeenCalled();
    speak(cb, 3);
    await endSpeech(cb);
    expect(mockScoreUtterance).toHaveBeenCalledTimes(2);
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });

  it('verwirft nach einem Misfire nicht die naechste Passage', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.9 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    act(() => cb.onVADMisfire());
    speak(cb, 3);
    await endSpeech(cb);
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });
});

describe('Audio uebergabe', () => {
  it('gibt 16-kHz-Audio ans Gate, nicht die 48 kHz der Frames', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.8 });
    const { result } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await endSpeech(cb);
    const samples = mockScoreUtterance.mock.calls[0][0] as Float32Array;
    // 3 s Frames bei 48 kHz, auf 16 kHz gebracht. Ohne Abgleich waeren es rund
    // 190000 Werte – der Test faellt, wenn die Rate nie angepasst wuerde.
    expect(samples.length).toBeLessThanOrEqual(5 * 16000);
    expect(samples.length).toBeGreaterThanOrEqual(2 * 16000);
  });

  it('holt die Entscheidung vor dem Satzende ein, nicht danach', async () => {
    let resolveScore: (r: any) => void = () => {};
    mockScoreUtterance.mockReturnValue(
      new Promise((r) => {
        resolveScore = r;
      })
    );
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    // Laengst vor dem Ende muss die Anfrage draussen sein.
    expect(mockScoreUtterance).toHaveBeenCalledTimes(1);
    resolveScore({ ok: true, score: 0.1 });
    await endSpeech(cb);
    expect(onUtterance).not.toHaveBeenCalled();
  });
});

describe('Stop-Flush', () => {
  it('verwirft den Nachlauf bei einer als fremd erkannten Passage', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.1 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await settle();
    await act(async () => {
      await result.current.stop();
    });
    expect(onUtterance).not.toHaveBeenCalled();
  });

  it('sendet den Nachlauf, wenn die Passage dem Nutzer gehoert', async () => {
    mockScoreUtterance.mockResolvedValue({ ok: true, score: 0.8 });
    const { result, onUtterance } = setup({ enabled: true, profile: [0.5, 0.5] });
    const cb = await startCapture(result);
    speak(cb, 3);
    await act(async () => {
      await result.current.stop();
    });
    expect(onUtterance).toHaveBeenCalledTimes(1);
  });
});

describe('Auto-Chunking-Timing', () => {
  it('nutzt standardmaessig lange Pausen (1200 ms)', async () => {
    const { result } = setup({ enabled: false });
    await startCapture(result);
    expect(captured.callbacks).toMatchObject({
      redemptionMs: 1200,
      minSpeechMs: 400,
      preSpeechPadMs: 900,
    });
  });

  it('zieht das Timing nach, wenn die Zuweisung erst nach dem Aufbau eintrifft', async () => {
    const onUtterance = jest.fn();
    const h = renderUseVadChunking({ onUtterance, enabled: false, profile: [] });
    cleanup = h.cleanup;
    await startCapture(h.result);
    h.setPause(250);
    expect(captured.setOptions).toHaveBeenLastCalledWith({
      redemptionMs: 250,
      minSpeechMs: 150,
      preSpeechPadMs: 900,
    });
  });

  it('finalisiert fuer den zweiten Voxtral-Endpoint erst nach 1,5 s Pause', async () => {
    // Kuerzer (z. B. 250 ms) schnitt der VAD schon bei kleinem Zoegern – die
    // Engine haengte an jeden Chunk einen Satzpunkt, das Ergebnis war
    // punktdurchsetzt. 1500 ms schneiden nur an echten Sprechpausen.
    const { result } = setup({ enabled: false, utterancePauseMs: 1500 });
    await startCapture(result);
    expect(captured.callbacks).toMatchObject({
      redemptionMs: 1500,
      minSpeechMs: 400,
      preSpeechPadMs: 900,
    });
  });
});

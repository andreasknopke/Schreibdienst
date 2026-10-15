/**
 * @jest-environment jsdom
 *
 * Die Einlernphase muss von einem einzigen Klick durchlaufen werden.
 *
 * Der Fehler, der hier festgehalten wird: Nach der ersten Aufnahme sprang die
 * Phase auf 'idle' zurueck und baute den Tonfaenger ab. Der Nutzer sah, dass
 * der Pegel reagierte, dann war die Phase fertig – fuer drei Aufnahmen haette
 * er dreimal haette klicken muessen, ohne dass dafuer ein Hinweis kam.
 *
 * Dazu kommen die Timer. Ein Durchlauf ist 16,2 s lang (dreimal 2,4 s
 * Countdown plus 3 s Aufnahme), was den Test ohne Weiteres unbrauchbar macht.
 * Fake-Timer ziehen die Phase in einem Zug durch.
 */

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockEmbedForEnrollment = jest.fn();
const mockWarm = jest.fn<Promise<boolean>, [], any>();

jest.mock('@/lib/speakerGate', () => {
  const actual = jest.requireActual('@/lib/speakerGate');
  return {
    ...actual,
    embedForEnrollment: (...args: any[]) => mockEmbedForEnrollment(...args),
    warmSpeakerModel: () => mockWarm(),
  };
});

const mockGetStream = jest.fn(async () => ({
  getTracks: () => [{ stop: jest.fn() }],
  getAudioTracks: () => [{ stop: jest.fn() }],
}));

jest.mock('@/lib/MicrophoneContext', () => ({
  useMicrophone: () => ({
    getStream: mockGetStream,
    resumeMicContext: jest.fn(async () => true),
  }),
}));

jest.mock('@/components/AuthProvider', () => ({
  useAuth: () => ({
    getAuthHeader: () => 'Bearer test',
    getDbTokenHeader: () => ({}),
  }),
}));

jest.mock('@/components/MicLevelMeter', () => () => null);

// Faengt die ScriptProcessor-Knoten, damit der Test Ton einspielen und sehen
// kann, wieviele Tonfaenger die Phase aufbaut.
const processors: {
  onaudioprocess: null | ((ev: any) => void);
  connect: jest.Mock;
  disconnect: jest.Mock;
}[] = [];

class FakeAudioContext {
  sampleRate = 48000;
  state: AudioContextState = 'running';
  destination = {};
  resume = jest.fn(async () => {
    this.state = 'running';
  });
  createMediaStreamSource = jest.fn(() => ({
    connect: jest.fn(),
    disconnect: jest.fn(),
  }));
  createScriptProcessor = jest.fn(() => {
    const node = {
      onaudioprocess: null as null | ((ev: any) => void),
      connect: jest.fn(),
      disconnect: jest.fn(),
    };
    processors.push(node);
    return node;
  });
}

(globalThis as any).AudioContext = FakeAudioContext;
(globalThis as any).window = globalThis;
(globalThis as any).webkitAudioContext = undefined;

import React, { act } from 'react';
import ReactDOM from 'react-dom/client';
import VoiceIsolationPanel from '@/components/VoiceIsolationPanel';

/** Schickt einen Block Ton in jeden aktiven Tonfaenger. */
function feedAudio() {
  for (const p of processors) {
    if (!p.onaudioprocess) continue;
    const data = new Float32Array(4096).fill(0.05);
    p.onaudioprocess({ inputBuffer: { getChannelData: () => data } });
  }
}

function findButton(pattern: RegExp) {
  return Array.from(document.querySelectorAll('button')).find((b) =>
    pattern.test(b.textContent || '')
  );
}

function setupPanel(overrides?: Partial<React.ComponentProps<typeof VoiceIsolationPanel>>) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = ReactDOM.createRoot(container);
  const props = {
    settings: { enabled: false, threshold: 0.33 },
    onChange: jest.fn(),
    profile: null,
    onDeleteProfile: jest.fn(async () => {}),
    onProfileSaved: jest.fn(),
    onPauseRecording: jest.fn(() => false),
    onResumeRecording: jest.fn(),
    ...overrides,
  };
  act(() => {
    root.render(React.createElement(VoiceIsolationPanel, props as any));
  });
  return props;
}

/** Klickt auf "Stimme einlernen". */
async function clickEnroll() {
  const button = findButton(/einlernen/i);
  expect(button).toBeTruthy();
  await act(async () => {
    button!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

/**
 * Schiebt die Phase bis zum Ende durch.
 *
 * Ein Durchlauf braucht 16,2 s echte Zeit. Die Fake-Timer werden in Stufen
 * geschoben, damit die Mikrotask-Kette zwischen den awaits nicht stehen
 * bleibt, und der Tonfaenger bekommt jedes Mal neuen Ton ab.
 */
async function runPhase(seconds = 20) {
  for (let i = 0; i < (seconds * 1000) / 100; i++) {
    feedAudio();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(100);
    });
  }
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  processors.length = 0;
  mockWarm.mockResolvedValue(true);
  mockEmbedForEnrollment.mockResolvedValue({
    ok: true,
    embedding: new Array(256).fill(0.0625),
  });
  (globalThis as any).fetch = jest.fn(async () => ({
    ok: true,
    json: async () => ({}),
  }));
});

afterEach(() => {
  jest.useRealTimers();
  document.body.innerHTML = '';
});

describe('Einlernphase', () => {
  it('liefert nach EINEM Klick drei Aufnahmen', async () => {
    setupPanel();
    await clickEnroll();
    await runPhase();
    expect(mockEmbedForEnrollment).toHaveBeenCalledTimes(3);
  });

  it('baut dafuer nur EINEN Tonfaenger auf', async () => {
    setupPanel();
    await clickEnroll();
    await runPhase();
    // Drei Knoten auf demselben Mikrofon waere die Nebenfolge des frueheren
    // Aufbaus, weil captureOnce je Aufnahme setupCapture aufrief.
    expect(processors.length).toBe(1);
  });

  it('haelt die Aufnahme an, damit die Einlernstimme nicht im Dokument steht', async () => {
    const props = setupPanel();
    await clickEnroll();
    await runPhase();
    expect(props.onPauseRecording).toHaveBeenCalledTimes(1);
  });

  it('startet die Aufnahme nach der Phase wieder', async () => {
    const props = setupPanel({ onPauseRecording: jest.fn(() => true) });
    await clickEnroll();
    await runPhase();
    expect(props.onResumeRecording).toHaveBeenCalledWith(true);
  });

  it('legt das Profil an und schaltet die Isolation ein', async () => {
    const props = setupPanel();
    await clickEnroll();
    await runPhase();
    expect(props.onProfileSaved).toHaveBeenCalledTimes(1);
    expect(props.onChange).toHaveBeenCalledWith({ enabled: true });
  });

  it('bricht mit Fehler ab, wenn das Modell nicht geladen werden kann', async () => {
    mockWarm.mockResolvedValue(false);
    const props = setupPanel();
    await clickEnroll();
    await runPhase();
    expect(mockEmbedForEnrollment).not.toHaveBeenCalled();
    expect(document.body.textContent).toMatch(/Stimmmodell/);
    expect(props.onResumeRecording).toHaveBeenCalled();
  });

  it('beendet die Phase, wenn eine Aufnahme aus dem Worker faellt', async () => {
    mockEmbedForEnrollment.mockResolvedValueOnce({ ok: false, error: 'Kein Ton erkannt' });
    const props = setupPanel();
    await clickEnroll();
    await runPhase();
    expect(mockEmbedForEnrollment).toHaveBeenCalledTimes(1);
    expect(props.onProfileSaved).not.toHaveBeenCalled();
    expect(props.onResumeRecording).toHaveBeenCalled();
  });

  it('schaltet ohne Profil nicht "an", sondern lernt die Stimme an', async () => {
    // Ein Schalter, der "An" heisst und doch alles durchlaesst, ist schlimmer
    // als keiner. Der Klick auf "Aus" muss die Einlernphase holen.
    const props = setupPanel({ profile: null });
    const toggle = findButton(/^Aus$/);
    expect(toggle).toBeTruthy();
    await act(async () => {
      toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(props.onChange).not.toHaveBeenCalled();
    await runPhase();
    expect(mockEmbedForEnrollment).toHaveBeenCalledTimes(3);
  });

  it('schaltet mit Profil ungehindert ein und aus', async () => {
    const props = setupPanel({ profile: { samplesUsed: 3, updatedAt: '2026-01-01T00:00:00Z' } });
    const toggle = findButton(/^Aus$/);
    await act(async () => {
      toggle!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(props.onChange).toHaveBeenCalledWith({ enabled: true });
    expect(mockEmbedForEnrollment).not.toHaveBeenCalled();
  });

  it('baut den Tonfaenger beim Abbruch ab', async () => {
    setupPanel();
    await clickEnroll();
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
    const cancel = findButton(/abbrechen/i);
    expect(cancel).toBeTruthy();
    await act(async () => {
      cancel!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(processors[0].disconnect).toHaveBeenCalled();
  });
});

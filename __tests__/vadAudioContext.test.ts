/**
 * @jest-environment jsdom
 */
import { resumeVadAudioContext } from '@/lib/vadAudioContext';

// Regression: vad-web erzeugt seinen AudioContext selbst und ruft NIE resume()
// auf. Ausserhalb einer Nutzer-Geste (VAD-prewarm im setTimeout) startet der
// Context suspendiert -> keine Frames -> kein Pegel / kein VAD. Der Fix weckt
// den Context innerhalb der Record-Geste auf. Diese Tests fixieren genau das
// Verhalten der Auslagerung lib/vadAudioContext.ts.

function makeVad(state: AudioContextState, resumeImpl?: jest.Mock) {
  const resume =
    resumeImpl ??
    jest.fn<Promise<void>, [], any>(() => Promise.resolve());
  return {
    vad: { _audioContext: { state, resume } },
    resume,
  };
}

describe('resumeVadAudioContext', () => {
  it('resumed einen suspendierten AudioContext (der eigentliche Bug-Fall)', async () => {
    const { vad, resume } = makeVad('suspended');
    await resumeVadAudioContext(vad);
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it('resumed NICHT, wenn der Context bereits running ist', async () => {
    const { vad, resume } = makeVad('running');
    await resumeVadAudioContext(vad);
    expect(resume).not.toHaveBeenCalled();
  });

  it('resumed NICHT, wenn der Context closed ist', async () => {
    const { vad, resume } = makeVad('closed');
    await resumeVadAudioContext(vad);
    expect(resume).not.toHaveBeenCalled();
  });

  it('crasht nicht, wenn kein AudioContext vorhanden ist', async () => {
    await expect(resumeVadAudioContext({})).resolves.toBeUndefined();
    await expect(resumeVadAudioContext(null)).resolves.toBeUndefined();
    await expect(resumeVadAudioContext(undefined)).resolves.toBeUndefined();
  });

  it('schluckt einen Fehler aus resume() (Geste fehlt -> spaeter erneut)', async () => {
    const failing = jest.fn<Promise<void>, [], any>(() =>
      Promise.reject(new Error('not allowed')),
    );
    const { vad } = makeVad('suspended', failing);
    await expect(resumeVadAudioContext(vad)).resolves.toBeUndefined();
    expect(failing).toHaveBeenCalledTimes(1);
  });
});

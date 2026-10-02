/**
 * Tests für den Phonem-Sidecar-Client (lib/phonemSidecar.ts).
 *
 * Prüft Feature-Flag und best-effort-Semantik (niemals werfen, null bei
 * Fehler/Aus). Es wird KEIN echter Sidecar benötigt.
 */

import {
  phonemSidecarEnabled,
  phonemMode,
  phonemDelta,
  fetchPhonemize,
  fetchPhonemHealth,
} from '@/lib/phonemSidecar';

const OLD_ENV = { ...process.env };

function setEnv(env: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

beforeEach(() => {
  process.env = { ...OLD_ENV };
});

afterAll(() => {
  process.env = OLD_ENV;
});

describe('phonemSidecarEnabled / phonemMode / phonemDelta', () => {
  it('ist aus, wenn keine URL gesetzt ist', () => {
    setEnv({ PHONEM_SIDECAR_URL: undefined, PHONEM_MODE: undefined });
    expect(phonemSidecarEnabled()).toBe(false);
  });

  it('ist aus, wenn Modus off ist, auch mit URL', () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://sidecar:8002', PHONEM_MODE: 'off' });
    expect(phonemSidecarEnabled()).toBe(false);
  });

  it('ist an mit URL und Default-Modus detect', () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://sidecar:8002', PHONEM_MODE: undefined });
    expect(phonemSidecarEnabled()).toBe(true);
    expect(phonemMode()).toBe('detect');
  });

  it('liefert Delta-Default 0.15', () => {
    setEnv({ PHONEM_DELTA: undefined });
    expect(phonemDelta()).toBe(0.15);
    setEnv({ PHONEM_DELTA: '0.25' });
    expect(phonemDelta()).toBe(0.25);
  });
});

describe('fetchPhonemize', () => {
  it('liefert null, wenn Feature aus ist (kein Netzaufruf)', async () => {
    setEnv({ PHONEM_SIDECAR_URL: undefined });
    const res = await fetchPhonemize(Buffer.from([1, 2, 3]), 'audio/wav');
    expect(res).toBeNull();
  });

  it('liefert null bei Netzfehler (best-effort)', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://127.0.0.1:59999' });
    const res = await fetchPhonemize(Buffer.from([1, 2, 3]), 'audio/wav', {}, 200);
    expect(res).toBeNull();
  });
});

describe('fetchPhonemHealth', () => {
  it('liefert null ohne Sidecar', async () => {
    setEnv({ PHONEM_SIDECAR_URL: undefined });
    expect(await fetchPhonemHealth(150)).toBeNull();
  });
});

/**
 * Tests für den Phonem-Sidecar-Client (lib/phonemSidecar.ts).
 *
 * Prüft Feature-Flag und best-effort-Semantik (niemals werfen, null bei
 * Fehler/Aus). Es wird KEIN echter Sidecar benötigt.
 */

import {
  phonemSidecarEnabled,
  phonemMode,
  phonemLogPhonesEnabled,
  phonemGeneralCheckEnabled,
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

describe('phonemSidecarEnabled / phonemMode', () => {
  it('ist aus, wenn keine URL gesetzt ist', () => {
    setEnv({ PHONEM_SIDECAR_URL: undefined, PHONEM_MODE: undefined });
    expect(phonemSidecarEnabled()).toBe(false);
  });

  it('ist aus, wenn Modus off ist, auch mit URL', () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://sidecar:8002', PHONEM_MODE: 'off' });
    expect(phonemSidecarEnabled()).toBe(false);
  });

  it('ist an mit URL und Default-Modus full (Phonem gewinnt)', () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://sidecar:8002', PHONEM_MODE: undefined });
    expect(phonemSidecarEnabled()).toBe(true);
    expect(phonemMode()).toBe('full');
  });
});

describe('phonemLogPhonesEnabled', () => {
  it('ist standardmäßig aus', () => {
    setEnv({ PHONEM_LOG_PHONES: undefined });
    expect(phonemLogPhonesEnabled()).toBe(false);
  });

  it('ist an bei 1/true/on (Groß-/Kleinschreibung egal)', () => {
    for (const v of ['1', 'true', 'ON', 'Yes', ' true ']) {
      setEnv({ PHONEM_LOG_PHONES: v });
      expect(phonemLogPhonesEnabled()).toBe(true);
    }
  });

  it('ist aus bei sonstigen Werten', () => {
    for (const v of ['0', 'false', 'off', '', 'nein']) {
      setEnv({ PHONEM_LOG_PHONES: v });
      expect(phonemLogPhonesEnabled()).toBe(false);
    }
  });
});

describe('phonemGeneralCheckEnabled (Stufe B)', () => {
  it('ist standardmäßig aus', () => {
    setEnv({ PHONEM_GENERAL_CHECK: undefined });
    expect(phonemGeneralCheckEnabled()).toBe(false);
  });

  it('ist an bei 1/true/on (Groß-/Kleinschreibung egal)', () => {
    for (const v of ['1', 'true', 'ON', 'Yes', ' on ']) {
      setEnv({ PHONEM_GENERAL_CHECK: v });
      expect(phonemGeneralCheckEnabled()).toBe(true);
    }
  });

  it('ist aus bei sonstigen Werten', () => {
    for (const v of ['0', 'false', 'off', '', 'nein']) {
      setEnv({ PHONEM_GENERAL_CHECK: v });
      expect(phonemGeneralCheckEnabled()).toBe(false);
    }
  });
});

describe('fetchPhonemize', () => {
  it('liefert null, wenn Feature aus ist (kein Netzaufruf)', async () => {
    setEnv({ PHONEM_SIDECAR_URL: undefined });
    expect(await fetchPhonemize(Buffer.from([1, 2, 3]), 'audio/wav')).toBeNull();
  });

  it('liefert null bei Netzfehler (best-effort)', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://127.0.0.1:59999' });
    expect(await fetchPhonemize(Buffer.from([1, 2, 3]), 'audio/wav', 200)).toBeNull();
  });
});

describe('fetchPhonemHealth', () => {
  it('liefert null ohne Sidecar', async () => {
    setEnv({ PHONEM_SIDECAR_URL: undefined });
    expect(await fetchPhonemHealth(150)).toBeNull();
  });
});

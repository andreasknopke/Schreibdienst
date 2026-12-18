/**
 * Tests: Finale Phonem-Korrektur in der Offline-Pipeline.
 *
 * Kernfälle:
 *  - Feature aus (kein PHONEM_SIDECAR_URL / Modus off) → Text unverändert,
 *  - Keyword-Gate: kein Verwechslungswort im Text → Wörterbuch-Stufen laufen nicht
 *    (das Satzpunkt-Rettungsnetz läuft trotzdem, siehe spokenPunctuation.test.ts),
 *  - Arteria↔Atria-Ersetzung auf dem finalen Text (Fixtures aus phonemeMatcher.test.ts),
 *  - Modus `detect` erzeugt Klammer-Optionen statt stiller Ersetzung,
 *  - null-Prefetch (Sidecar nicht erreichbar) → Text unverändert,
 *  - Stufe B: Klammer-Vorschläge aus dem Fachwörterbuch,
 *  - `applyFinalPhonemCorrection` wirft nie.
 */

import {
  applyFinalPhonemCorrection,
  splitPcmWavIntoChunks,
  mergeChunkPhonemResults,
  startPhonemPrefetch,
} from '@/lib/phonemCorrection';
import { phonemOfflineTimeoutMs } from '@/lib/phonemSidecar';
import type { ConfusableEntry } from '@/lib/confusableDictionary';

// Die FFmpeg-Normalisierung ist für die Chunk-Tests irrelevant (das WAV ist
// bereits 16 kHz mono PCM) – ohne Mock bliebe ein Kindprozess offen.
jest.mock('@/lib/audioCompression', () => ({
  normalizeAudioForWhisper: async (data: Buffer) => ({
    data,
    mimeType: 'audio/wav',
    normalized: true,
  }),
}));

const ARTERIA_SENTENCE =
  'ʃ t eː n oː z ə d ɛ ɐ a ɐ t eː ʁ i a k a ʁ oː t ɪ s'.split(' ');
const ATRIA_SENTENCE = 'ʃ t eː n oː z ə d ɛ ɐ a t ʁ i a k a ʁ oː t ɪ s'.split(' ');

const ARTERIA_ENTRY: ConfusableEntry = { word: 'Atria', alternatives: ['Arteria'] };
const ATRIA_ENTRY: ConfusableEntry = { word: 'Arteria', alternatives: ['Atria'] };

const FINAL_TEXT = 'Stenose der Atria carotis';

function setEnv(vars: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

describe('applyFinalPhonemCorrection – Konfiguration', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  it('läuft nicht, wenn kein PHONEM_SIDECAR_URL gesetzt ist', async () => {
    setEnv({ PHONEM_SIDECAR_URL: '', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      FINAL_TEXT,
      [ARTERIA_ENTRY],
      Promise.resolve(null),
    );
    expect(res.text).toBe(FINAL_TEXT);
    expect(res.changed).toBe(false);
    expect(res.ran).toBe(false);
  });

  it('läuft nicht im Modus off', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'off' });
    const res = await applyFinalPhonemCorrection(
      FINAL_TEXT,
      [ARTERIA_ENTRY],
      Promise.resolve(null),
    );
    expect(res.text).toBe(FINAL_TEXT);
    expect(res.changed).toBe(false);
    expect(res.ran).toBe(false);
  });

  it('läuft nicht bei leerem Text', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection('', [ARTERIA_ENTRY], Promise.resolve(null));
    expect(res.text).toBe('');
    expect(res.changed).toBe(false);
    expect(res.ran).toBe(false);
  });
});

describe('applyFinalPhonemCorrection – Keyword-Gate', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  it('überspringt den Wörterbuch-Abgleich, wenn kein Verwechslungswort im Text steht', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      'Der Patient hat Schmerzen',
      [ARTERIA_ENTRY],
      Promise.resolve({ phones: ATRIA_SENTENCE, frames: [], dur: 3, infer_s: 0.5 }),
    );
    expect(res.text).toBe('Der Patient hat Schmerzen');
    expect(res.changed).toBe(false);
    // Die Phone-Kette wird im Offline-Pfad ohnehin geholt und für das
    // Satzpunkt-Rettungsnetz ausgewertet – die Wörterbuch-Stufen laufen aber nicht.
    expect(res.ran).toBe(true);
    expect(res.corrections).toEqual([]);
    expect(res.debug).toContain('Wörterbuch-Abgleich übersprungen');
    expect(res.debug).toContain('Satzpunkt');
  });
});

describe('applyFinalPhonemCorrection – Dosierschema im Rettungsnetz-Zweig', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  it('setzt das Dosierschema auch ohne Verwechslungswort und liefert die Phone zurück', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const phones =
      'm ɛ d iː k a ts j oː n n oː v aɪ l ɡ iː n ts eː n m ɪ l ɪ k ɾ a m aɪ n s n ?? l n ?? l'.split(' ');
    const res = await applyFinalPhonemCorrection(
      'Medikation: Novalgin 10 mg 100',
      [],
      Promise.resolve({ phones, frames: [], dur: 4, infer_s: 0.5 }),
    );
    expect(res.text).toBe('Medikation: Novalgin 10 mg 1-0-0');
    expect(res.changed).toBe(true);
    expect(res.ran).toBe(true);
    expect(res.phones).toEqual(phones);
  });
});

describe('applyFinalPhonemCorrection – Ersetzung am finalen Text', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  it('ersetzt Atria durch Arteria, wenn die Akustik Arteria hört', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      FINAL_TEXT,
      [ARTERIA_ENTRY],
      Promise.resolve({ phones: ARTERIA_SENTENCE, frames: [], dur: 3, infer_s: 0.5 }),
    );
    expect(res.text).toBe('Stenose der Arteria carotis');
    expect(res.changed).toBe(true);
    expect(res.ran).toBe(true);
    expect(res.corrections).toEqual([{ from: 'Atria', to: 'Arteria' }]);
  });

  it('ersetzt Arteria durch Atria in der Gegenrichtung', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      'Stenose der Arteria carotis',
      [ATRIA_ENTRY],
      Promise.resolve({ phones: ATRIA_SENTENCE, frames: [], dur: 3, infer_s: 0.5 }),
    );
    expect(res.text).toBe('Stenose der Atria carotis');
    expect(res.changed).toBe(true);
    expect(res.corrections).toEqual([{ from: 'Arteria', to: 'Atria' }]);
  });

  it('lässt den Text unverändert, wenn die Akustik das geschriebene Wort stützt', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      FINAL_TEXT,
      [ARTERIA_ENTRY],
      Promise.resolve({ phones: ATRIA_SENTENCE, frames: [], dur: 3, infer_s: 0.5 }),
    );
    expect(res.text).toBe(FINAL_TEXT);
    expect(res.changed).toBe(false);
    expect(res.ran).toBe(true);
    expect(res.corrections).toEqual([]);
  });

  it('bleibt bei null-Prefetch (Sidecar nicht erreichbar) unverändert', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      FINAL_TEXT,
      [ARTERIA_ENTRY],
      Promise.resolve(null),
    );
    expect(res.text).toBe(FINAL_TEXT);
    expect(res.changed).toBe(false);
    expect(res.ran).toBe(true);
    expect(res.debug).toContain('Sidecar nicht erreichbar');
  });
});

describe('applyFinalPhonemCorrection – Modus detect', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  it('schlägt im Modus detect eine Klammer-Option vor, ersetzt nie still', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'detect' });
    const res = await applyFinalPhonemCorrection(
      FINAL_TEXT,
      [ARTERIA_ENTRY],
      Promise.resolve({ phones: ARTERIA_SENTENCE, frames: [], dur: 3, infer_s: 0.5 }),
    );
    expect(res.text).toBe('Stenose der [Atria/Arteria] carotis');
    expect(res.changed).toBe(true);
    expect(res.corrections).toEqual([]);
    // Im detect-Modus entstehen ausschließlich Klammer-Optionen aus Stufe A
    // (Action 'suggest'), die über die Edits in den Text eingesetzt werden.
    expect(res.debug).toContain('1 Klammer');
  });
});

describe('applyFinalPhonemCorrection – Stufe B & Diagnose-Mode', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  it('erzeugt bei aktivem Stufe-B-Check eine Klammer-Option ohne Verwechslungswörterbuch', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      FINAL_TEXT,
      [], // leeres Verwechslungswörterbuch → nur Stufe B greift
      Promise.resolve({ phones: ARTERIA_SENTENCE, frames: [], dur: 3, infer_s: 0.5 }),
      { generalCheck: { enabled: true, terms: ['Arteria', 'Stenose', 'Carotis'] } },
    );
    expect(res.ran).toBe(true);
    expect(res.changed).toBe(true);
    expect(res.text).toBe('Stenose der [Atria/Arteria] carotis');
    expect(res.suggestions).toHaveLength(1);
    expect(res.suggestions[0].candidate).toBe('Arteria');
  });

  it('wertet im Diagnose-Mode (PHONEM_LOG_PHONES=1) den Sidecar auch ohne Schlüsselwort aus', async () => {
    setEnv({
      PHONEM_SIDECAR_URL: 'http://localhost:8002',
      PHONEM_MODE: 'full',
      PHONEM_LOG_PHONES: '1',
    });
    const res = await applyFinalPhonemCorrection(
      'Der Patient hat Schmerzen',
      [ARTERIA_ENTRY],
      Promise.resolve({ phones: ARTERIA_SENTENCE, frames: [], dur: 3, infer_s: 0.5 }),
    );
    expect(res.ran).toBe(true);
    expect(res.changed).toBe(false);
    expect(res.phones).toEqual(ARTERIA_SENTENCE);
    expect(res.debug).toContain('Diagnose-Mode');
  });
});

describe('Lange Offline-Diktate (2–15 min) – WAV-Chunking, Merge & gebandetes Alignment', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  /** Erstellt eine gültige 16-kHz-mono-16-bit-PCM-WAV-Datei gegebener Länge. */
  function makeSilentPcmWav(durationSec: number): Buffer {
    const sampleRate = 16000;
    const channels = 1;
    const bitsPerSample = 16;
    const pcmBytes = Math.round(durationSec * sampleRate) * channels * (bitsPerSample / 8);
    const header = Buffer.alloc(44);
    header.write('RIFF', 0, 'ascii');
    header.writeUInt32LE(36 + pcmBytes, 4);
    header.write('WAVE', 8, 'ascii');
    header.write('fmt ', 12, 'ascii');
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(sampleRate * channels * (bitsPerSample / 8), 28);
    header.writeUInt16LE(channels * (bitsPerSample / 8), 32);
    header.writeUInt16LE(bitsPerSample, 34);
    header.write('data', 36, 'ascii');
    header.writeUInt32LE(pcmBytes, 40);
    return Buffer.concat([header, Buffer.alloc(pcmBytes)]);
  }

  it('verwendet PHONEM_OFFLINE_TIMEOUT_MS mit Default 30000 ms', () => {
    setEnv({ PHONEM_OFFLINE_TIMEOUT_MS: undefined });
    expect(phonemOfflineTimeoutMs()).toBe(30000);
    setEnv({ PHONEM_OFFLINE_TIMEOUT_MS: '45000' });
    expect(phonemOfflineTimeoutMs()).toBe(45000);
  });

  it('lässt kurze WAVs (≤ 30 s) als einen Chunk', () => {
    const wav = makeSilentPcmWav(10);
    const chunks = splitPcmWavIntoChunks(wav, 30, 1);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].offsetSec).toBe(0);
    expect(chunks[0].keepFromSec).toBe(0);
    expect(chunks[0].keepUntilSec).toBe(Number.POSITIVE_INFINITY);
  });

  it('zerlegt ein 75-s-WAV in 3 überlappende 30-s-Chunks mit nahtlosen Keep-Grenzen', () => {
    const wav = makeSilentPcmWav(75);
    const chunks = splitPcmWavIntoChunks(wav, 30, 1);
    expect(chunks).toHaveLength(3);
    // Chunk 0: 0..30.5s, behält [0, 30)
    expect(chunks[0].offsetSec).toBe(0);
    expect(chunks[0].keepFromSec).toBe(0);
    expect(chunks[0].keepUntilSec).toBe(30);
    // Chunk 1: 29.5..60.5s, behält [30, 60)
    expect(chunks[1].offsetSec).toBeCloseTo(29.5, 5);
    expect(chunks[1].keepFromSec).toBe(30);
    expect(chunks[1].keepUntilSec).toBe(60);
    // Chunk 2: 59.5..75s, behält [60, ∞)
    expect(chunks[2].offsetSec).toBeCloseTo(59.5, 5);
    expect(chunks[2].keepFromSec).toBe(60);
    expect(chunks[2].keepUntilSec).toBe(Number.POSITIVE_INFINITY);
    // Jeder Chunk hat einen gültigen RIFF/WAVE-Header
    for (const c of chunks) {
      expect(c.wav.toString('ascii', 0, 4)).toBe('RIFF');
      expect(c.wav.toString('ascii', 8, 12)).toBe('WAVE');
    }
  });

  it('wiederholt einen fehlgeschlagenen Chunk einmal statt dessen Phone zu verlieren', async () => {
    const wav = makeSilentPcmWav(75);
    const calls: string[] = [];
    const fetchFn = async () => {
      const n = calls.length;
      calls.push(`call${n}`);
      // Chunk 1 (zweiter Aufruf) schlägt beim ersten Versuch fehl.
      if (n === 1) return null;
      const phone = n === 0 ? 'a' : n <= 2 ? 'b' : 'c';
      return { phones: [phone], frames: [1], dur: 30, infer_s: 0.1 };
    };
    const res = await startPhonemPrefetch(wav, 'audio/wav', fetchFn);
    expect(calls).toHaveLength(4); // 3 Chunks + 1 Wiederholung
    expect(res?.phones).toEqual(['a', 'b', 'c']);
  });

  it('dedupliziert überlappende Phone sauber beim Zusammenführen von Chunks', () => {
    const merged = mergeChunkPhonemResults([
      {
        chunk: { offsetSec: 0, keepFromSec: 0, keepUntilSec: 30 },
        result: {
          phones: ['a', 'b', 'c'],
          frames: [10.0, 29.8, 30.2], // 30.2 liegt in der Overlap-Zone von Chunk 1 → verwerfen
          dur: 30.5,
          infer_s: 2.0,
        },
      },
      {
        chunk: { offsetSec: 29.5, keepFromSec: 30, keepUntilSec: Number.POSITIVE_INFINITY },
        result: {
          phones: ['b', 'c', 'd'],
          frames: [0.3, 0.7, 5.0], // abs: 29.8 (verwerfen), 30.2 (behalten), 34.5 (behalten)
          dur: 10.0,
          infer_s: 1.0,
        },
      },
    ]);
    expect(merged).not.toBeNull();
    expect(merged!.phones).toEqual(['a', 'b', 'c', 'd']);
    expect(merged!.frames).toEqual([10.0, 29.8, 30.2, 34.5]);
    expect(merged!.infer_s).toBeCloseTo(3.0, 5);
  });

  it('korrigiert ein Verwechslungswort auch in einem langen Langdiktat (> 500 000 DP-Zellen, gebandetes Alignment)', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });

    // ~150 Wiederholungen eines Satzes ≈ 3 600 Phone (n*m ≈ 13 Mio Zellen → gebandeter Modus, entspricht ~4 min Diktat).
    const FILLER_TEXT = 'Befund ohne Auffaelligkeit';
    const FILLER_PHONES = 'b ə f ʊ n t oː n ə aʊ f ɛ l ɪ ç k aɪ t'.split(' ');

    const textParts: string[] = [];
    const phoneParts: string[] = [];
    for (let k = 0; k < 150; k++) {
      if (k === 100) {
        textParts.push('Stenose der Atria carotis');
        phoneParts.push(...ARTERIA_SENTENCE);
      } else {
        textParts.push(FILLER_TEXT);
        phoneParts.push(...FILLER_PHONES);
      }
    }

    const longText = textParts.join(' ');
    const res = await applyFinalPhonemCorrection(
      longText,
      [ARTERIA_ENTRY],
      Promise.resolve({ phones: phoneParts, frames: [], dur: 240, infer_s: 20 }),
    );
    expect(res.changed).toBe(true);
    expect(res.corrections).toEqual([{ from: 'Atria', to: 'Arteria' }]);
    expect(res.text).toContain('Stenose der Arteria carotis');
    expect(res.text).not.toContain('Atria');
  });

  it('skaliert auch bis 15-Minuten-Diktat (~13 000 Phone) ohne Abbruch und mit korrekter Ersetzung', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });

    const FILLER_TEXT = 'Befund ohne Auffaelligkeit';
    const FILLER_PHONES = 'b ə f ʊ n t oː n ə aʊ f ɛ l ɪ ç k aɪ t'.split(' ');

    // ~720 Sätze ≈ 13 000 Phone (≈ 15 min bei ~14–15 Phone/s)
    const textParts: string[] = [];
    const phoneParts: string[] = [];
    for (let k = 0; k < 720; k++) {
      if (k === 500) {
        textParts.push('Stenose der Atria carotis');
        phoneParts.push(...ARTERIA_SENTENCE);
      } else {
        textParts.push(FILLER_TEXT);
        phoneParts.push(...FILLER_PHONES);
      }
    }

    const t0 = Date.now();
    const res = await applyFinalPhonemCorrection(
      textParts.join(' '),
      [ARTERIA_ENTRY],
      Promise.resolve({ phones: phoneParts, frames: [], dur: 900, infer_s: 60 }),
    );
    const elapsedMs = Date.now() - t0;

    expect(res.changed).toBe(true);
    expect(res.corrections).toEqual([{ from: 'Atria', to: 'Arteria' }]);
    expect(res.text).toContain('Stenose der Arteria carotis');
    expect(res.text).not.toContain('Atria');
    expect(elapsedMs).toBeLessThan(3000);
  });
});

describe('applyFinalPhonemCorrection – Fehler sind gekapselt', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  it('wirft nicht, wenn das Prefetch-Promise ablehnt', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const failing = Promise.reject(new Error('network down'));
    // Promise-Kette abfangen, damit Node kein unhandled rejection meldet.
    failing.catch(() => {});
    const res = await applyFinalPhonemCorrection(FINAL_TEXT, [ARTERIA_ENTRY], failing);
    expect(res.text).toBe(FINAL_TEXT);
    expect(res.changed).toBe(false);
  });
});

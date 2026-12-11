/**
 * Tests: Satzpunkt-Rettungsnetz über die Phone-Kette.
 *
 * Hintergrund: Cohere schreibt ein diktiertes „Punkt" nicht immer mit, Voxtral
 * schon. Die Akustik ist identisch – deshalb wird der Punkt am Textende aus
 * der Phone-Kette ergänzt.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import {
  detectTrailingSpokenPunctuation,
  ensureTrailingPeriod,
  rescueTrailingSpokenPeriod,
  SPOKEN_PERIOD_MAX_COST,
} from '@/lib/spokenPunctuation';
import { rescueTrailingPeriodFromPrefetch, applyFinalPhonemCorrection } from '@/lib/phonemCorrection';
import { tokenizeTranscriptWithG2p } from '@/lib/germanG2p';
import type { PhonemResult } from '@/lib/phonemSidecar';
import type { ConfusableEntry } from '@/lib/confusableDictionary';

/** Phone-Kette eines Textes über die lokale G2P (wie sie der Sidecar liefert). */
function phonesOf(text: string): string[] {
  return tokenizeTranscriptWithG2p(text).flatMap((token) => token.primary);
}

const SATZ_PUNKT = 'Ich diktiere jetzt einen Satz Punkt';
const SATZ_OHNE_PUNKT = 'Ich diktiere jetzt einen Satz';

const PUNKT_PHONES = phonesOf(SATZ_PUNKT);

function setEnv(vars: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

function phonemResult(phones: string[]): PhonemResult {
  return { phones, frames: [], dur: 3, infer_s: 0.4 };
}

describe('detectTrailingSpokenPunctuation', () => {
  it('erkennt „Punkt" am Ende der Phone-Kette', () => {
    const match = detectTrailingSpokenPunctuation(PUNKT_PHONES);
    expect(match).not.toBeNull();
    expect(match!.word).toBe('punkt');
    expect(match!.punctuation).toBe('.');
    expect(match!.cost).toBeLessThanOrEqual(SPOKEN_PERIOD_MAX_COST);
  });

  it('toleriert allophonische Abweichungen (ŋ→n, t→d)', () => {
    const phones = [...PUNKT_PHONES];
    phones[phones.length - 3] = 'n'; // ŋ → n
    phones[phones.length - 1] = 'd'; // t → d
    const match = detectTrailingSpokenPunctuation(phones);
    expect(match).not.toBeNull();
    expect(match!.word).toBe('punkt');
  });

  it('ignoriert Nicht-Phone-Tokens am Kettenende', () => {
    const match = detectTrailingSpokenPunctuation([...PUNKT_PHONES, '|', '<pad>']);
    expect(match).not.toBeNull();
    expect(match!.word).toBe('punkt');
  });

  it('findet kein „Punkt", wenn das letzte Wort ein anderes ist', () => {
    expect(detectTrailingSpokenPunctuation(phonesOf(SATZ_OHNE_PUNKT))).toBeNull();
    expect(detectTrailingSpokenPunctuation(phonesOf('Das ist bunt'))).toBeNull();
    expect(detectTrailingSpokenPunctuation([])).toBeNull();
  });
});

describe('ensureTrailingPeriod', () => {
  it('ergänzt einen fehlenden Punkt', () => {
    expect(ensureTrailingPeriod('Ich diktiere jetzt einen Satz')).toEqual({
      text: 'Ich diktiere jetzt einen Satz.',
      appended: true,
    });
    expect(ensureTrailingPeriod('Satz  ').text).toBe('Satz.');
  });

  it('lässt vorhandene Satzzeichen unangetastet', () => {
    for (const text of ['Satz.', 'Satz?', 'Satz!', 'Satz…', 'Satz."']) {
      expect(ensureTrailingPeriod(text)).toEqual({ text, appended: false });
    }
  });

  it('ersetzt ein nachlaufendes Komma durch den diktierten Punkt', () => {
    expect(ensureTrailingPeriod('Satz,').text).toBe('Satz.');
  });

  it('ändert leeren Text nicht', () => {
    expect(ensureTrailingPeriod('')).toEqual({ text: '', appended: false });
    expect(ensureTrailingPeriod('   ')).toEqual({ text: '   ', appended: false });
  });
});

describe('rescueTrailingSpokenPeriod', () => {
  it('ergänzt den Punkt, wenn die Akustik „Punkt" hört und keiner im Text steht', () => {
    const res = rescueTrailingSpokenPeriod(SATZ_OHNE_PUNKT, PUNKT_PHONES);
    expect(res.appended).toBe(true);
    expect(res.text).toBe(`${SATZ_OHNE_PUNKT}.`);
  });

  it('tut nichts, wenn das Wort „Punkt" noch im Text steht (Steuerwort-Logik)', () => {
    const res = rescueTrailingSpokenPeriod(SATZ_PUNKT, PUNKT_PHONES);
    expect(res.appended).toBe(false);
    expect(res.text).toBe(SATZ_PUNKT);
    expect(res.skipped).toContain('punkt');
  });

  it('lässt echte Komposita auf „…punkt" ohne Satzpunkt', () => {
    // Sonst bekäme jedes Diktat, das auf „Schwerpunkt"/„Doppelpunkt" endet,
    // einen Satzpunkt – obwohl dort kein Steuerwort gesprochen wurde.
    for (const text of ['Der Schwerpunkt', 'Befund Doppelpunkt', 'Der Ausgangspunkt']) {
      const res = rescueTrailingSpokenPeriod(text, PUNKT_PHONES);
      expect(res.appended).toBe(false);
      expect(res.text).toBe(text);
    }
  });

  it('tut nichts, wenn der Text bereits ein Satzzeichen hat', () => {
    const res = rescueTrailingSpokenPeriod(`${SATZ_OHNE_PUNKT}.`, PUNKT_PHONES);
    expect(res.appended).toBe(false);
  });

  it('tut nichts ohne „Punkt" in der Phone-Kette', () => {
    const res = rescueTrailingSpokenPeriod(SATZ_OHNE_PUNKT, phonesOf(SATZ_OHNE_PUNKT));
    expect(res.appended).toBe(false);
    expect(res.match).toBeNull();
  });
});

describe('rescueTrailingPeriodFromPrefetch', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  it('liefert null, wenn der Phonem-Kanal aus ist', async () => {
    setEnv({ PHONEM_SIDECAR_URL: '', PHONEM_MODE: 'full' });
    const res = await rescueTrailingPeriodFromPrefetch(SATZ_OHNE_PUNKT, Promise.resolve(phonemResult(PUNKT_PHONES)));
    expect(res).toBeNull();
  });

  it('liefert null im Modus detect (Trockenlauf)', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'detect' });
    const res = await rescueTrailingPeriodFromPrefetch(SATZ_OHNE_PUNKT, Promise.resolve(phonemResult(PUNKT_PHONES)));
    expect(res).toBeNull();
  });

  it('liefert null, wenn der Sidecar keine Phone liefert', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await rescueTrailingPeriodFromPrefetch(SATZ_OHNE_PUNKT, Promise.resolve(null));
    expect(res).toBeNull();
  });

  it('ergänzt den Punkt aus der Phone-Kette', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await rescueTrailingPeriodFromPrefetch(SATZ_OHNE_PUNKT, Promise.resolve(phonemResult(PUNKT_PHONES)));
    expect(res?.appended).toBe(true);
    expect(res?.text).toBe(`${SATZ_OHNE_PUNKT}.`);
  });
});

describe('applyFinalPhonemCorrection – Satzpunkt-Rettungsnetz', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    setEnv(savedEnv);
  });

  const ARTERIA_ENTRY: ConfusableEntry = { word: 'Atria', alternatives: ['Arteria'] };

  it('ergänzt den Punkt auch ohne Verwechslungswort im Text', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      SATZ_OHNE_PUNKT,
      [ARTERIA_ENTRY],
      Promise.resolve(phonemResult(PUNKT_PHONES)),
    );
    expect(res.text).toBe(`${SATZ_OHNE_PUNKT}.`);
    expect(res.changed).toBe(true);
    expect(res.ran).toBe(true);
    expect(res.debug).toContain('Satzpunkt');
  });

  it('ergänzt den Punkt zusätzlich zu einer Wörterbuch-Ersetzung', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      'Stenose der Atria',
      [ARTERIA_ENTRY],
      Promise.resolve(phonemResult(phonesOf('Stenose der Arteria Punkt'))),
    );
    expect(res.text).toBe('Stenose der Arteria.');
  });

  it('ändert im Modus detect nichts', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'detect' });
    const res = await applyFinalPhonemCorrection(
      SATZ_OHNE_PUNKT,
      [ARTERIA_ENTRY],
      Promise.resolve(phonemResult(PUNKT_PHONES)),
    );
    expect(res.text).toBe(SATZ_OHNE_PUNKT);
    expect(res.changed).toBe(false);
  });
});

describe('Verdrahtung in der Transkriptions-Route', () => {
  const transcribeRoute = readFileSync(join(__dirname, '../app/api/transcribe/route.ts'), 'utf-8');

  it('ruft das Satzpunkt-Rettungsnetz nach der Verwechslungskorrektur auf', () => {
    const confusable = transcribeRoute.indexOf('result.text = confusableOutcome.correctedText');
    const rescue = transcribeRoute.indexOf('rescueTrailingPeriodFromPrefetch(result.text');
    expect(confusable).toBeGreaterThan(0);
    expect(rescue).toBeGreaterThan(confusable);
  });

  it('startet die Phone-Kette im Modus full auch ohne Diagnose-Flags', () => {
    expect(transcribeRoute).toContain("phonemMode() === 'full'");
  });
});

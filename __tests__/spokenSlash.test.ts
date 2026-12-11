/**
 * Tests: „Schrägstrich"-Rettungsnetz über die Phone-Kette.
 *
 * Hintergrund: Cohere schreibt ein diktiertes „Schrägstrich" nur mit, wenn es
 * allein zwischen zwei Pausen steht. Zwischen zwei kurzen Wörtern/Zahlen zieht
 * das Modell die Äußerung zu einem Bindestrich zusammen („120-80"). Akustisch
 * ist „Schrägstrich" von „Bindestrich" klar zu unterscheiden – deshalb
 * entscheidet die Phone-Kette, ob ein Bindestrich ein Schrägstrich war.
 */

import {
  findSpokenWordOccurrences,
  rescueSpokenSlashes,
  SPOKEN_SLASH_MAX_COST,
} from '@/lib/spokenPunctuation';
import {
  applyFinalPhonemCorrection,
  rescueSpokenSlashesFromPrefetch,
} from '@/lib/phonemCorrection';
import { tokenizeTranscriptWithG2p } from '@/lib/germanG2p';
import { ONLINE_COMMAND_PATTERNS } from '@/formattings/online-commands';
import {
  applyFormattingControlWords,
  applyOnlineDictationControlWords,
  applyOnlineUtteranceToText,
} from '@/lib/textFormatting';
import type { PhonemResult } from '@/lib/phonemSidecar';

/** Phone-Kette eines Textes über die lokale G2P (wie sie der Sidecar liefert). */
function phonesOf(text: string): string[] {
  return tokenizeTranscriptWithG2p(text).flatMap((token) => token.primary);
}

function phonemResult(phones: string[]): PhonemResult {
  return { phones, frames: [], dur: 3, infer_s: 0.4 };
}

function setEnv(vars: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(vars)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
}

describe('findSpokenWordOccurrences', () => {
  it('findet „Schrägstrich" mitten in der Kette', () => {
    const occurrences = findSpokenWordOccurrences(
      phonesOf('Werte hundertzwanzig Schrägstrich achtzig'),
      'schrägstrich',
    );
    expect(occurrences).toHaveLength(1);
    expect(occurrences[0].cost).toBeLessThanOrEqual(SPOKEN_SLASH_MAX_COST);
  });

  it('zählt mehrere Vorkommen', () => {
    const occurrences = findSpokenWordOccurrences(
      phonesOf('eins Schrägstrich null Schrägstrich eins'),
      'schrägstrich',
    );
    expect(occurrences).toHaveLength(2);
  });

  it('verwechselt „Bindestrich" nicht mit „Schrägstrich"', () => {
    expect(findSpokenWordOccurrences(phonesOf('Kinn Bindestrich Jugulum'), 'schrägstrich')).toEqual([]);
  });

  it('verwechselt „Anstrich" nicht mit „Schrägstrich"', () => {
    expect(findSpokenWordOccurrences(phonesOf('nächster Anstrich'), 'schrägstrich')).toEqual([]);
  });
});

describe('rescueSpokenSlashes', () => {
  it('macht aus einem zusammengezogenen Bindestrich einen Schrägstrich', () => {
    const res = rescueSpokenSlashes('Der Wert ist 120-80.', phonesOf('Der Wert ist hundertzwanzig Schrägstrich achtzig'));
    expect(res.text).toBe('Der Wert ist 120/80.');
    expect(res.replaced).toBe(1);
    expect(res.occurrences).toBe(1);
  });

  it('funktioniert auch bei Wörtern', () => {
    const res = rescueSpokenSlashes('Männer-Frauen', phonesOf('Männer Schrägstrich Frauen'));
    expect(res.text).toBe('Männer/Frauen');
  });

  it('zieht Leerzeichen um den Bindestrich mit ein', () => {
    const res = rescueSpokenSlashes('Werte 120 - 80', phonesOf('Werte hundertzwanzig Schrägstrich achtzig'));
    expect(res.text).toBe('Werte 120/80');
  });

  it('lässt einen diktierten Bindestrich unangetastet', () => {
    const res = rescueSpokenSlashes('Kinn-Jugulum', phonesOf('Kinn Bindestrich Jugulum'));
    expect(res.text).toBe('Kinn-Jugulum');
    expect(res.replaced).toBe(0);
    expect(res.skipped).toBe('kein Schrägstrich in der Phone-Kette');
  });

  it('lässt ein echtes Kompositum stehen, wenn „Schrägstrich" bereits im Text steht', () => {
    const res = rescueSpokenSlashes(
      'Kinn-Jugulum, dann Schrägstrich',
      phonesOf('Kinn Jugulum dann Schrägstrich'),
    );
    expect(res.text).toBe('Kinn-Jugulum, dann Schrägstrich');
    expect(res.replaced).toBe(0);
    expect(res.skipped).toBe('Schrägstrich im Text bereits enthalten');
  });

  it('wandelt nur den Bindestrich, der akustisch ein Schrägstrich war', () => {
    const res = rescueSpokenSlashes(
      'Kinn-Jugulum beim Mann, Werte 1-0',
      phonesOf('Kinn Jugulum beim Mann Werte eins Schrägstrich null'),
    );
    expect(res.text).toBe('Kinn-Jugulum beim Mann, Werte 1/0');
    expect(res.replaced).toBe(1);
  });

  it('tut nichts, wenn der Text gar keinen Bindestrich enthält', () => {
    const res = rescueSpokenSlashes('Der Wert ist 120', phonesOf('Der Wert ist hundertzwanzig Schrägstrich'));
    expect(res.text).toBe('Der Wert ist 120');
    expect(res.skipped).toBe('kein Bindestrich im Text');
  });

  it('ändert leeren Text nicht', () => {
    expect(rescueSpokenSlashes('', phonesOf('Schrägstrich')).skipped).toBe('leerer Text');
  });
});

describe('rescueSpokenSlashesFromPrefetch', () => {
  const savedEnv = { ...process.env };
  afterEach(() => setEnv(savedEnv));

  it('liefert null, wenn der Phonem-Kanal aus ist', async () => {
    setEnv({ PHONEM_SIDECAR_URL: undefined, PHONEM_MODE: 'full' });
    expect(await rescueSpokenSlashesFromPrefetch('120-80', Promise.resolve(phonemResult(phonesOf('Schrägstrich'))))).toBeNull();
  });

  it('liefert null im Modus detect (Trockenlauf)', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'detect' });
    expect(await rescueSpokenSlashesFromPrefetch('120-80', Promise.resolve(phonemResult(phonesOf('Schrägstrich'))))).toBeNull();
  });

  it('wandelt den Bindestrich aus der Phone-Kette um', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await rescueSpokenSlashesFromPrefetch(
      'Der Wert ist 120-80.',
      Promise.resolve(phonemResult(phonesOf('Der Wert ist hundertzwanzig Schrägstrich achtzig'))),
    );
    expect(res?.text).toBe('Der Wert ist 120/80.');
  });
});

describe('applyFinalPhonemCorrection – Schrägstrich-Rettungsnetz (offline)', () => {
  const savedEnv = { ...process.env };
  afterEach(() => setEnv(savedEnv));

  it('setzt den Schrägstrich auch ohne Verwechslungswort im Text', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'full' });
    const res = await applyFinalPhonemCorrection(
      'Der Wert ist 120-80.',
      [],
      Promise.resolve(phonemResult(phonesOf('Der Wert ist hundertzwanzig Schrägstrich achtzig'))),
    );
    expect(res.text).toBe('Der Wert ist 120/80.');
    expect(res.changed).toBe(true);
    expect(res.debug).toContain('Schrägstrich');
  });

  it('ändert im Modus detect nichts', async () => {
    setEnv({ PHONEM_SIDECAR_URL: 'http://localhost:8002', PHONEM_MODE: 'detect' });
    const res = await applyFinalPhonemCorrection(
      'Der Wert ist 120-80.',
      [],
      Promise.resolve(phonemResult(phonesOf('Der Wert ist hundertzwanzig Schrägstrich achtzig'))),
    );
    expect(res.text).toBe('Der Wert ist 120-80.');
    expect(res.changed).toBe(false);
  });
});

describe('Textseite: gesprochenes „Schrägstrich"', () => {
  it('kennt den Befehl im Online-Befehlskatalog', () => {
    const slash = ONLINE_COMMAND_PATTERNS.find((entry) => entry.type === 'slash');
    expect(slash).toBeDefined();
    expect('Bitte Schrägstrich angeben'.match(slash!.pattern)?.[0]).toBe('Schrägstrich');
    expect(slash!.pattern.test('Schraegstrich')).toBe(true);
  });

  it('ersetzt das Wort im Batch-Pfad', () => {
    expect(applyFormattingControlWords('Schrägstrich')).toBe('/');
  });

  it('ersetzt das Wort im Live-Pfad und zieht die Leerzeichen zusammen', () => {
    expect(applyOnlineDictationControlWords('Morgens Schrägstrich abends')).toBe('Morgens/abends');
  });

  it('setzt den Schrägstrich zwischen zwei Utterances ohne Leerzeichen', () => {
    expect(applyOnlineUtteranceToText('Werte 120', 'Schrägstrich 80')).toBe('Werte 120/80');
  });

  it('lässt den Bindestrich-Befehl beim Bindestrich', () => {
    expect(applyOnlineDictationControlWords('Kinn Bindestrich Jugulum')).toBe('Kinn - Jugulum');
  });
});

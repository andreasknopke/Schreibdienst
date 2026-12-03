/**
 * Tests: artikulatorische IPA-Distanz und Alignment.
 *
 * Im Zentrum steht der Realfall „Arteria" vs. „Atria":
 *  - gesprochenes Arteria ([a ɐ t eː ʁ i a]) darf Arteria klar bevorzugen,
 *  - gesprochenes Atria ([a t ʁ i a]) darf Atria klar bevorzugen,
 *  - das Satz-Alignment muss das Wortfenster über die Nachbarwörter finden.
 */

import {
  preparePhones,
  getPhoneFeatures,
  phoneSubstitutionCost,
  phoneIndelCost,
  alignTranscriptToPhones,
  scoreCandidatesInRegion,
} from '@/lib/ipaAlignment';
import { tokenizeTranscriptWithG2p, wordToIpaVariants, wordToPrimaryIpa } from '@/lib/germanG2p';

const SPOKEN_ARTERIA = ['a', 'ɐ', 't', 'eː', 'ʁ', 'i', 'a'];
const SPOKEN_ARTERIA_TRILL = ['a', 'r', 't', 'eː', 'ʁ', 'i', 'a'];
const SPOKEN_ATRIA = ['a', 't', 'ʁ', 'i', 'a'];

/** Distanz zwischen geschriebenem Wort und akustischem Fenster. */
function score(text: string, audio: string[]) {
  const written = wordToIpaVariants(text);
  const res = scoreCandidatesInRegion([written], preparePhones(audio), 0, preparePhones(audio).length, {
    searchPad: 0,
  });
  return res.scores[0].normalizedCost;
}

function compare(aText: string, bText: string, audio: string[]) {
  const prepared = preparePhones(audio);
  const res = scoreCandidatesInRegion(
    [wordToIpaVariants(aText), wordToIpaVariants(bText)],
    prepared,
    0,
    prepared.length,
    { searchPad: 0 },
  );
  return { a: res.scores[0].normalizedCost, b: res.scores[1].normalizedCost };
}

describe('preparePhones / Merkmale', () => {
  it('splittet Affrikaten und aːɐ', () => {
    expect(preparePhones(['ts', 'aːɐ'])).toEqual(['t', 's', 'aː', 'ɐ']);
    expect(preparePhones(['a', 'ɪ'])).toEqual(['a', 'ɪ']);
  });

  it('erkennt vokalisiertes r als r-gefärbten Vokal', () => {
    const f = getPhoneFeatures('ɐ');
    expect(f.category).toBe('vowel');
    expect(f.rColored).toBe(true);
  });
});

describe('phoneSubstitutionCost', () => {
  it('ist 0 für identische Phone', () => {
    expect(phoneSubstitutionCost('a', 'a')).toBe(0);
    expect(phoneSubstitutionCost('ts', 'ts')).toBe(0);
  });

  it('behandelt r-Allophone als fast identisch', () => {
    expect(phoneSubstitutionCost('ʁ', 'ɐ')).toBeCloseTo(0.2, 5);
    expect(phoneSubstitutionCost('r', 'ʁ')).toBeLessThan(0.1);
  });

  it('behandelt Längen- und Nähe-Varianten günstig, fremde Phone teuer', () => {
    expect(phoneSubstitutionCost('eː', 'ɛ')).toBeLessThanOrEqual(0.3);
    expect(phoneSubstitutionCost('iː', 'ɪ')).toBeLessThanOrEqual(0.25);
    expect(phoneSubstitutionCost('t', 'd')).toBeLessThanOrEqual(0.3);
    expect(phoneSubstitutionCost('t', 'l')).toBeGreaterThan(0.5);
    expect(phoneSubstitutionCost('a', 'i')).toBeGreaterThan(0.4);
  });
});

describe('phoneIndelCost', () => {
  it('bestraft fehlende Vokale und Konsonanten deutlich', () => {
    expect(phoneIndelCost('eː')).toBeGreaterThanOrEqual(0.6);
    expect(phoneIndelCost('ɐ')).toBeGreaterThanOrEqual(0.5);
    expect(phoneIndelCost('t')).toBeGreaterThanOrEqual(0.75);
    expect(phoneIndelCost('ə')).toBeLessThan(phoneIndelCost('a'));
  });
});

describe('Arteria vs. Atria – Kernfall', () => {
  it('gesprochenes Arteria: Arteria ist klar besser als Atria', () => {
    for (const audio of [SPOKEN_ARTERIA, SPOKEN_ARTERIA_TRILL]) {
      const { a, b } = compare('Atria', 'Arteria', audio);
      expect(b).toBeLessThan(a);
      expect(a - b).toBeGreaterThan(0.1);
    }
  });

  it('gesprochenes Atria: Atria ist klar besser als Arteria', () => {
    const { a, b } = compare('Atria', 'Arteria', SPOKEN_ATRIA);
    expect(a).toBeLessThan(b);
    expect(b - a).toBeGreaterThan(0.1);
  });

  it('auch bei stark verschliffenem r bleibt Arteria erkennbar', () => {
    const audio = ['aː', 't', 'eː', 'ʁ', 'i', 'a'];
    const { a, b } = compare('Atria', 'Arteria', audio);
    expect(b).toBeLessThan(a);
  });

  it('ohne r-Vokalisation (Atria-akustik) gewinnt Atria', () => {
    expect(score('Atria', SPOKEN_ATRIA)).toBeLessThan(0.15);
    expect(score('Arteria', SPOKEN_ATRIA)).toBeGreaterThan(0.17);
  });
});

describe('alignTranscriptToPhones', () => {
  const ARTERIA_SENTENCE =
    'ʃ t eː n oː z ə d ɛ ɐ a ɐ t eː ʁ i a k a ʁ oː t ɪ s'.split(' ');
  const ATRIA_SENTENCE =
    'ʃ t eː n oː z ə d ɛ ɐ a t ʁ i a k a ʁ oː t ɪ s'.split(' ');

  it('verankert jedes Wort und findet das Arteria-Fenster (7 Phone)', () => {
    const tokens = tokenizeTranscriptWithG2p('Stenose der Atria carotis');
    const alignment = alignTranscriptToPhones(tokens, ARTERIA_SENTENCE);
    expect(alignment.quality).toBeGreaterThan(0.5);
    const target = alignment.words[2];
    expect(target.phoneStart).not.toBeNull();
    expect((target.phoneEnd as number) - (target.phoneStart as number)).toBe(7);
    const slice = ARTERIA_SENTENCE.slice(target.phoneStart as number, target.phoneEnd as number);
    expect(slice).toEqual(SPOKEN_ARTERIA);
  });

  it('findet das Atria-Fenster (5 Phone)', () => {
    const tokens = tokenizeTranscriptWithG2p('Stenose der Atria carotis');
    const alignment = alignTranscriptToPhones(tokens, ATRIA_SENTENCE);
    const target = alignment.words[2];
    expect(target.phoneStart).not.toBeNull();
    expect((target.phoneEnd as number) - (target.phoneStart as number)).toBe(5);
  });

  it('meldet schlechte Qualität, wenn nur das Wort als Phone-Kette vorliegt', () => {
    const tokens = tokenizeTranscriptWithG2p('Der Patient hat eine Gonarthrose des Knies');
    const alignment = alignTranscriptToPhones(tokens, preparePhones(['ɡ', 'ɔ', 'n', 'aɪ', 'l', 'ɡ', 'iː']));
    expect(alignment.quality).toBeLessThan(0.5);
  });

  it('liefert für leere Eingaben keine Verankerung', () => {
    const alignment = alignTranscriptToPhones([], []);
    expect(alignment.words).toEqual([]);
    expect(alignment.quality).toBe(0);
  });
});

describe('scoreCandidatesInRegion – Fenstersuche', () => {
  it('findet das richtige Fenster auch bei ±2 Phone Versatz', () => {
    const audio = ['x', 'x', ...SPOKEN_ARTERIA, 'x', 'x'];
    const prepared = preparePhones(audio);
    const res = scoreCandidatesInRegion(
      [wordToIpaVariants('Atria'), wordToIpaVariants('Arteria')],
      prepared,
      0,
      4,
      { searchPad: 3 },
    );
    expect(res.scores[1].normalizedCost).toBeLessThan(res.scores[0].normalizedCost);
    expect(res.windowStart).toBe(2);
    expect(res.windowEnd).toBe(9);
  });

  it('liefert identische Fenster für alle Kandidaten', () => {
    const prepared = preparePhones(SPOKEN_ATRIA);
    const res = scoreCandidatesInRegion(
      [wordToIpaVariants('Atria'), wordToIpaVariants('Arteria')],
      prepared,
      0,
      prepared.length,
      { searchPad: 0 },
    );
    for (const s of res.scores) expect(s.windowLength).toBe(res.windowEnd - res.windowStart);
  });
});

describe('G2P + Distanz – weitere Paare', () => {
  it('unterscheidet Gonarthrose- von Gonalgie-Akustik', () => {
    const gonarthroseAudio = wordToPrimaryIpa('Gonarthrose');
    const { a, b } = compare('Gonalgie', 'Gonarthrose', gonarthroseAudio);
    expect(b).toBeLessThan(a);
  });

  it('unterscheidet Gonalgie- von Gonarthrose-Akustik', () => {
    const gonalgieAudio = ['ɡ', 'ɔ', 'n', 'aɪ', 'l', 'ɡ', 'iː'];
    const { a, b } = compare('Gonarthrose', 'Gonalgie', gonalgieAudio);
    expect(b).toBeLessThan(a);
  });

  it('verwechselt Aorta nicht mit Arteria', () => {
    // „Aorta" ist der häufigste Falsch-Kandidat auf Arteria-Akustik.
    const { a, b } = compare('Aorta', 'Arteria', SPOKEN_ARTERIA);
    expect(b).toBeLessThan(0.05);
    expect(a).toBeGreaterThan(0.3);
  });

  it('hält Zyanose und Zoonose auseinander', () => {
    const zyanoseAudio = wordToPrimaryIpa('Zyanose');
    const { a, b } = compare('Zoonose', 'Zyanose', zyanoseAudio);
    expect(b).toBeLessThan(a);
  });

  it('hält Hausarzt und Haushalt auseinander', () => {
    const hausarztAudio = wordToPrimaryIpa('Hausarzt');
    const { a, b } = compare('Haushalt', 'Hausarzt', hausarztAudio);
    expect(b).toBeLessThan(a);
  });

  it('hält Ödem und Atem auseinander', () => {
    const oedemAudio = wordToPrimaryIpa('Ödem');
    const { a, b } = compare('Atem', 'Ödem', oedemAudio);
    expect(b).toBeLessThan(a);
  });
});

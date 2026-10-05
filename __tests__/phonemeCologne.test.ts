/**
 * Tests: Kölner Phonetik auf IPA-Phonemen.
 *
 * Kernidee: die Phone werden über die Kölner Ziffernklassen in denselben Code
 * umgerechnet wie die Textwörter, dann im Wörterbuch-Index nachgeschlagen.
 */

import {
  cologneFromPhonemes,
  phoneToKpDigits,
  buildKpTermIndex,
  isConfusable,
} from '@/lib/phonemeCologne';
import { colognePhonetic } from '@/lib/phoneticMatch';

// Phone der Aufnahme aus dem Server-Log (Ausschnitt).
const GONALGIE_PHONES = ['ɡ', 'ɔ', 'n', 'aɪ', 'l', 'ɡ', 'iː'];
const GONARTHROSE_PHONES = ['ɡ', 'ɔ', 'n', 'a', 'r', 't', 'r', 'o', 'z', 'ə'];

describe('phoneToKpDigits', () => {
  it('mappt Vokale auf 0', () => {
    for (const v of ['a', 'ɔ', 'aɪ', 'iː', 'ɛ', 'ə']) {
      expect(phoneToKpDigits(v)).toEqual([0]);
    }
  });
  it('mappt Konsonanten nach KP-Klasse', () => {
    expect(phoneToKpDigits('ɡ')).toEqual([4]);
    expect(phoneToKpDigits('n')).toEqual([6]);
    expect(phoneToKpDigits('l')).toEqual([5]);
    expect(phoneToKpDigits('r')).toEqual([7]);
    expect(phoneToKpDigits('ts')).toEqual([8]);
  });
  it('ignoriert h/j', () => {
    expect(phoneToKpDigits('h')).toEqual([]);
    expect(phoneToKpDigits('j')).toEqual([]);
  });
});

describe('cologneFromPhonemes', () => {
  it('ergibt für Gonalgie-Phone den GLEICHEN Code wie colognePhonetic("Gonalgie")', () => {
    expect(cologneFromPhonemes(GONALGIE_PHONES)).toBe('4654');
    expect(colognePhonetic('Gonalgie')).toBe('4654');
    expect(cologneFromPhonemes(GONALGIE_PHONES)).toBe(colognePhonetic('Gonalgie'));
  });

  it('ergibt für Gonarthrose-Phone den Code von colognePhonetic("Gonarthrose")', () => {
    expect(cologneFromPhonemes(GONARTHROSE_PHONES)).toBe(colognePhonetic('Gonarthrose'));
  });

  it('unterscheidet Gonalgie (4654) klar von Gonarthrose (467278)', () => {
    expect(cologneFromPhonemes(GONALGIE_PHONES)).not.toBe(cologneFromPhonemes(GONARTHROSE_PHONES));
    expect(cologneFromPhonemes(GONALGIE_PHONES)).toBe('4654');
    expect(cologneFromPhonemes(GONARTHROSE_PHONES)).toBe('467278');
  });

  it('liefert leer für leere Eingabe', () => {
    expect(cologneFromPhonemes([])).toBe('');
  });
});

describe('buildKpTermIndex', () => {
  const terms = ['Gonalgie', 'Gonarthrose', 'Gonarthritis', 'Kniegelenk'];
  const index = buildKpTermIndex(terms);

  it('Index enthält Gonalgie unter Code 4654', () => {
    expect(index.get('4654')?.map((e) => e.term)).toContain('Gonalgie');
  });

  it('dedupliziert identische normalisierte Terme', () => {
    const idx = buildKpTermIndex(['Gonalgie', 'gonalgie']);
    const arr = idx.get('4654') || [];
    expect(arr).toHaveLength(1);
  });
});

describe('isConfusable', () => {
  it('erkennt Gonalgie/Gonarthrose als verwechselbar', () => {
    expect(isConfusable('Gonalgie', 'Gonarthrose')).toBe(true);
    expect(isConfusable('Gonarthrose', 'Gonalgie')).toBe(true);
  });
  it('verwirft Rauschfälle aus dem Log', () => {
    // Diese Paare erzeugte der frühere, zu lockere Abgleich.
    expect(isConfusable('nodal', 'Normal')).toBe(false);
    expect(isConfusable('Mitose', 'Mittellinienverlagerung')).toBe(false);
    expect(isConfusable('DNase', 'Das')).toBe(false);
    expect(isConfusable('Zoonose', 'Zyanose')).toBe(false); // verschiedene Terme
  });
});

describe('colognePhonetic – wortfinales t/d', () => {
  it('kodiert wortfinales t/d als 2, nicht 8', () => {
    // Regression: 'csz'.includes('') ist true → das letzte t/d bekam fälschlich 8.
    expect(colognePhonetic('Patient')).toBe('1262');
    expect(colognePhonetic('hat')).toBe('02');
    expect(colognePhonetic('Rat')).toBe('72');
    expect(colognePhonetic('Mund')).toBe('662');
  });
  it('Patient-Akustik (1862) ist nur Distanz 1 vom geschriebenen Code (1262)', () => {
    expect(cologneFromPhonemes(['p', 'a', 'ts', 'j', 'ɛ', 'n', 't'])).toBe('1862');
    expect(colognePhonetic('Patient')).toBe('1262');
  });
});

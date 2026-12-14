import { removeFillerWords } from '@/lib/textFormatting';

describe('removeFillerWords', () => {
  it('entfernt typische deutsche Füllwörter mitten im Satz', () => {
    expect(removeFillerWords('Der Patient ähm klagt über Kopfschmerzen.')).toBe(
      'Der Patient klagt über Kopfschmerzen.',
    );
    expect(removeFillerWords('Die Tablette äh hm ist gelb.')).toBe('Die Tablette ist gelb.');
    expect(removeFillerWords('Der Patient hmm klagt über Schwindel.')).toBe(
      'Der Patient klagt über Schwindel.',
    );
  });

  it('lässt bei "ähm" kein "ä" zurück (Unicode-Wortgrenzen)', () => {
    expect(removeFillerWords('Das ist ähm komisch.')).toBe('Das ist komisch.');
    expect(removeFillerWords('Das ist äääh komisch.')).toBe('Das ist komisch.');
  });

  it('entfernt Füllwörter samt Komma und schreibt den Satzanfang groß', () => {
    expect(removeFillerWords('Ähm, der Patient klagt über Kopfschmerzen.')).toBe(
      'Der Patient klagt über Kopfschmerzen.',
    );
    expect(removeFillerWords('Befund unauffällig. Ähm, keine Auffälligkeiten.')).toBe(
      'Befund unauffällig. Keine Auffälligkeiten.',
    );
  });

  it('entfernt keine echten Wörter oder Einheiten', () => {
    expect(removeFillerWords('Der Patient hat 2 mm Steine.')).toBe(
      'Der Patient hat 2 mm Steine.',
    );
    expect(removeFillerWords('Der Patient ist stabil.')).toBe('Der Patient ist stabil.');
  });

  it('erhält Absätze und Zeilenumbrüche', () => {
    expect(removeFillerWords('Absatz eins ähm\n\nAbsatz zwei hmm')).toBe(
      'Absatz eins\n\nAbsatz zwei',
    );
  });
});

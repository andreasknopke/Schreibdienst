/**
 * Tests: phonetisches Wörterbuch-Matching (False-Positive-Schutz).
 */

import {
  applyLLMPhoneticGuard,
  applyPhoneticCorrections,
  buildPhoneticIndex,
  findPhoneticMatch,
} from '@/lib/phoneticMatch';

describe('phonetisches Matching – Schutz vor groben Fehltreffern', () => {
  it('ersetzt „Infektion“ nicht durch das ähnliche Wort „Injektion“', () => {
    const index = buildPhoneticIndex([{ wrong: 'Injektion', correct: 'Injektion' }]);

    expect(findPhoneticMatch('Infektion', index)).toBeNull();
    expect(applyPhoneticCorrections('Der Patient hatte eine Influenza-Infektion.', index)).toBe(
      'Der Patient hatte eine Influenza-Infektion.'
    );
  });

  it('lässt einen gültigen Wörterbuchbegriff unangetastet', () => {
    const index = buildPhoneticIndex([
      { wrong: 'Infektion', correct: 'Infektion' },
      { wrong: 'Injektion', correct: 'Injektion' },
    ]);

    expect(findPhoneticMatch('Infektion', index)).toBeNull();
  });

  it('korrigiert Selbst-Einträge weiterhin bei exakt gleichem phonetischem Code', () => {
    const index = buildPhoneticIndex([
      { wrong: 'Rektumkoprostase', correct: 'Rektumkoprostase' },
    ]);

    const match = findPhoneticMatch('Rektumkoprostaze', index);
    expect(match?.correct).toBe('Rektumkoprostase');
  });

  it('korrigiert explizite Fehlvarianten weiterhin', () => {
    const index = buildPhoneticIndex([
      { wrong: 'Azetabulum', correct: 'Acetabulum' },
    ]);

    const match = findPhoneticMatch('Azetabulum', index);
    expect(match?.correct).toBe('Acetabulum');
  });

  it('verdoppelt geschützte Wörter nicht bei reiner Groß-/Kleinschreibungsänderung', () => {
    const result = applyLLMPhoneticGuard(
      'Diagnosen:, symptomatische Cholezystolithiasis',
      'Diagnosen:Symptomatische Cholezystolithiasis',
      new Set(['symptomatische', 'cholezystolithiasis']),
    );

    expect(result.text).not.toMatch(/Symptomatische\s+symptomatische/i);
    expect(result.text).toBe('Diagnosen:, Symptomatische Cholezystolithiasis');
  });
});

describe('phonetisches Matching – identischer Kölner Code ist kein Freifahrtschein', () => {
  it('„Besserung“ bleibt „Besserung“ (gleicher Code wie „Buschierung“)', () => {
    // Kölner Phonetik: „Besserung“ und „Buschierung“ haben beide den Code 18764
    // (ss/sch/z → 8). Ohne Oberflächenprüfung wird daraus „Bougierung“.
    const index = buildPhoneticIndex([{ wrong: 'Buschierung', correct: 'Bougierung' }]);

    expect(findPhoneticMatch('Besserung', index)).toBeNull();
    expect(applyPhoneticCorrections('Eine Besserung der Befindlichkeit.', index)).toBe(
      'Eine Besserung der Befindlichkeit.'
    );
  });

  it('korrigiert die explizite Fehlvariante weiterhin', () => {
    const index = buildPhoneticIndex([{ wrong: 'Buschierung', correct: 'Bougierung' }]);

    expect(findPhoneticMatch('Buschierung', index)?.correct).toBe('Bougierung');
  });

  it('akzeptiert Ein-Editier-Fehler, verwirft aber mehrfache Abweichungen', () => {
    const index = buildPhoneticIndex([{ wrong: 'Bougierung', correct: 'Bougierung' }]);

    // g/k und c haben denselben Kölner Code – das sind echte Verhörer
    expect(findPhoneticMatch('Bougierunk', index)?.correct).toBe('Bougierung');
    expect(findPhoneticMatch('Bouguierung', index)?.correct).toBe('Bougierung');
    expect(findPhoneticMatch('Bnschlerung', index)).toBeNull();
  });
});

describe('phonetisches Matching – Akronyme nur für akronymartige Eingaben', () => {
  const index = buildPhoneticIndex([{ wrong: 'Hüft-Etapp', correct: 'Hüft-TEP' }]);

  it('zieht „Hüftgelenk“ nicht auf das Akronym „Hüft-TEP“', () => {
    expect(findPhoneticMatch('Hüftgelenk', index)).toBeNull();
    expect(findPhoneticMatch('Hüftgelenksarthrose', index)).toBeNull();
    expect(applyPhoneticCorrections('Hüftgelenk beidseits unauffällig.', index)).toBe(
      'Hüftgelenk beidseits unauffällig.'
    );
  });

  it('korrigiert die explizite Fehlvariante „Hüft-Etapp“', () => {
    expect(findPhoneticMatch('Hüft-Etapp', index)?.correct).toBe('Hüft-TEP');
  });

  it('erkennt geschriebene Akronyme und deren Kleinschreib-Varianten mit exaktem Kern', () => {
    const acronymIndex = buildPhoneticIndex([
      { wrong: 'CRP', correct: 'CRP' },
      { wrong: 'STIR', correct: 'STIR' },
      { wrong: 'DAS28', correct: 'DAS28' },
    ]);

    expect(findPhoneticMatch('CRP', acronymIndex)?.correct).toBe('CRP');
    expect(findPhoneticMatch('STIR', acronymIndex)?.correct).toBe('STIR');
    expect(findPhoneticMatch('stir', acronymIndex)?.correct).toBe('STIR');
    expect(findPhoneticMatch('das28', acronymIndex)?.correct).toBe('DAS28');
  });
});

describe('phonetisches Matching – Multi-Wort-Fenster', () => {
  it('fügt zerhackte Fachbegriffe zusammen', () => {
    const index = buildPhoneticIndex([{ wrong: 'Rektumkoprostase', correct: 'Rektumkoprostase' }]);

    expect(applyPhoneticCorrections('Rectum Koprostaze nachgewiesen.', index)).toBe(
      'Rektumkoprostase nachgewiesen.'
    );
  });

  it('verschmilzt keine normalen aneinandergrenzenden Wörter', () => {
    const index = buildPhoneticIndex([{ wrong: 'Rektumkoprostase', correct: 'Rektumkoprostase' }]);

    expect(applyPhoneticCorrections('Der Befund ist deutlich besser geworden.', index)).toBe(
      'Der Befund ist deutlich besser geworden.'
    );
  });
});

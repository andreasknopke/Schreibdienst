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

/**
 * Tests: phonetisches Wörterbuch-Matching (False-Positive-Schutz).
 */

import {
  applyLLMPhoneticGuard,
  applyPhoneticCorrections,
  buildPhoneticIndex,
  findPhoneticMatch,
  vowelsAreConfusable,
} from '@/lib/phoneticMatch';
import { applyDictionaryCorrectionsDetailed } from '@/lib/textFormatting';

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

describe('phonetisches Matching – STT-Varianten mit identischem Kölner Code', () => {
  // Die Stt schreibt „CT-Thorax“ je nach Durchgang leicht unterschiedlich
  // (CT-Trox, CT-Torks, CT-Trocks …). Alle Varianten haben denselben Kölner
  // Code wie der Eintrag und sollen deterministisch gematcht werden, auch wenn
  // die Editierdistanz hoch ist. Der Vokal-Guard trägt die Sicherheit.
  const ctIndex = buildPhoneticIndex([
    { wrong: 'CT-Throx', correct: 'CT-Thorax' },
    { wrong: 'CT-Thorx', correct: 'CT-Thorax' },
  ]);

  it('matcht CT-Trox/CT-Torks/CT-Trocks auf CT-Thorax', () => {
    expect(findPhoneticMatch('CT-Trox', ctIndex)?.correct).toBe('CT-Thorax');
    expect(findPhoneticMatch('CT-Torks', ctIndex)?.correct).toBe('CT-Thorax');
    expect(findPhoneticMatch('CT-Trocks', ctIndex)?.correct).toBe('CT-Thorax');
  });

  it('CT-Thorcks wird zu CT-Thorax – kein angehängtes Rausch-s (preserveInflection)', () => {
    // Das letzte „s" in „CT-Thorcks" ist STT-Rauschen, keine Pluralendung.
    // preserveInflection darf hier nicht eingreifen (sonst „CT-Thoraxs").
    expect(applyPhoneticCorrections('Im CT-Thorcks und Abdomen.', ctIndex)).toBe(
      'Im CT-Thorax und Abdomen.'
    );
  });

  it('lässt das korrekte CT-Thorax unverändert', () => {
    expect(applyPhoneticCorrections('Im CT-Thorax und Abdomen.', ctIndex)).toBe(
      'Im CT-Thorax und Abdomen.'
    );
  });

  it('User-Einträge (Gruppe) bleiben exakt – kein Same-Code-Match', () => {
    // Same-Code-Varianten sind nur für Standard-Wörterbuch-Einträge gedacht.
    // Ein Gruppen-Eintrag darf nicht über den breiten Pfad greifen.
    const groupIndex = buildPhoneticIndex([
      { wrong: 'Unauffülliger', correct: 'Unauffälliger', source: 'group' },
    ]);
    expect(findPhoneticMatch('unauffällig Herr', groupIndex)).toBeNull();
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

describe('phonetisches Matching – Selbst-Einträge verzeihen nur eine Abweichung pro Wort', () => {
  it('macht aus „Mikroskopisch“ kein „makroskopische“', () => {
    // Kölner Phonetik wirft alle Vokale auf 0: beide Wörter haben Code 6478418.
    const index = buildPhoneticIndex([{ wrong: 'makroskopische', correct: 'makroskopische' }]);

    expect(findPhoneticMatch('Mikroskopisch', index)).toBeNull();
    expect(applyPhoneticCorrections('Mikroskopisch zeigt sich kein Tumor.', index)).toBe(
      'Mikroskopisch zeigt sich kein Tumor.'
    );
  });

  it('fängt aber weiterhin einfache Hörfehler ab', () => {
    const index = buildPhoneticIndex([{ wrong: 'makroskopische', correct: 'makroskopische' }]);

    expect(findPhoneticMatch('mekroskopische', index)?.correct).toBe('makroskopische');
    expect(findPhoneticMatch('magroskopische', index)?.correct).toBe('makroskopische');
    expect(findPhoneticMatch('makroskopysche', index)?.correct).toBe('makroskopische');
  });
});

describe('phonetisches Matching – Abkürzungen werden nie phonetisch gesetzt', () => {
  const entries = [{ wrong: 'bezüglich', correct: 'bzgl.', source: 'group' as const }];

  it('ersetzt „beweglich“ nicht durch „bzgl.“', () => {
    const index = buildPhoneticIndex(entries);

    expect(findPhoneticMatch('beweglich', index)).toBeNull();
    expect(applyPhoneticCorrections('Der Patient ist beweglich.', index)).toBe(
      'Der Patient ist beweglich.'
    );
  });

  it('bleibt über das exakte Matching erhalten', () => {
    const result = applyDictionaryCorrectionsDetailed('Bezüglich der Gefäße.', entries);

    expect(result.text).toBe('Bzgl. der Gefäße.');
    expect(result.operations.some((op) => op.matchType === 'exact')).toBe(true);
  });
});

describe('phonetisches Matching – Vokalsperre', () => {
  it('sperrt im Deutschen unvereinbare Vokale, lässt verwechselbare durch', () => {
    expect(vowelsAreConfusable('mikro', 'makro')).toBe(false);   // i ↔ a
    expect(vowelsAreConfusable('Lappen', 'Lippen')).toBe(false); // a ↔ i
    expect(vowelsAreConfusable('Konus', 'Kinos')).toBe(false);   // o ↔ i
    expect(vowelsAreConfusable('Perikard', 'Parikard')).toBe(true);
    expect(vowelsAreConfusable('Uterus', 'Oterus')).toBe(true);
  });

  it('versteht Umlaut-Ersatzschreibweisen als denselben Vokal', () => {
    expect(vowelsAreConfusable('Koelner', 'Kölner')).toBe(true);
    expect(vowelsAreConfusable('Mueller', 'Müller')).toBe(true);
  });

  it('macht aus „Mikrozephalie“ kein „Makrozephalie“', () => {
    // Nur die Makro-Seite steht im Wörterbuch – ohne Vokalsperre würde das
    // echte Wort zerstört, weil Kölner Phonetik beide auf denselben Code bildet.
    const index = buildPhoneticIndex([{ wrong: 'Makrozephalie', correct: 'Makrozephalie' }]);

    expect(findPhoneticMatch('Mikrozephalie', index)).toBeNull();
    expect(applyPhoneticCorrections('Mikrozephalie dokumentiert.', index)).toBe(
      'Mikrozephalie dokumentiert.'
    );
  });

  it('macht aus „Lippen“ kein „Lappen“', () => {
    const index = buildPhoneticIndex([{ wrong: 'Lappen', correct: 'Lappen' }]);

    expect(findPhoneticMatch('Lippen', index)).toBeNull();
  });

  it('korrigiert verwechselbare Vokale weiterhin', () => {
    const index = buildPhoneticIndex([{ wrong: 'Perikard', correct: 'Perikard' }]);

    expect(findPhoneticMatch('Parikard', index)?.correct).toBe('Perikard');
  });

  it('sperrt e ↔ u als nicht verwechselbar („Besserung“/„Buschierung“)', () => {
    // Beide Wörter laufen über die Kölner Phonetik auf denselben Code (18764)
    // hinaus – nur die Vokalsperre erkennt, dass e und u kein Verhörer-Paar
    // sind („BESS“ vs. „BUSCH“).
    expect(vowelsAreConfusable('Besserung', 'Buschierung')).toBe(false); // e ↔ u
    expect(vowelsAreConfusable('Besserung', 'Bougierung')).toBe(false);
  });

  it('macht aus „Besserung“ kein „Bougierung“', () => {
    const index = buildPhoneticIndex([{ wrong: 'Buschierung', correct: 'Bougierung' }]);

    expect(findPhoneticMatch('Besserung', index)).toBeNull();
    expect(applyPhoneticCorrections('Besserung im Verlauf.', index)).toBe(
      'Besserung im Verlauf.'
    );
  });
});

describe('phonetisches Matching – User-Einträge greifen nur deterministisch', () => {
  const groupEntry = { wrong: 'Unauffülliger', correct: 'Unauffälliger', source: 'group' as const };
  const privateEntry = { wrong: 'Unauffülliger', correct: 'Unauffälliger', source: 'private' as const };

  it('ersetzt „unauffällig“ nicht durch eine Gruppen-Korrektur', () => {
    const index = buildPhoneticIndex([groupEntry]);

    expect(findPhoneticMatch('unauffällig', index)).toBeNull();
    expect(applyPhoneticCorrections('unauffällig Herr', index)).toBe('unauffällig Herr');
  });

  it('ersetzt „unauffällig“ nicht durch eine persönliche Korrektur', () => {
    const index = buildPhoneticIndex([privateEntry]);

    expect(findPhoneticMatch('unauffällig', index)).toBeNull();
  });

  it('lässt die Multi-Wort-Fusion nicht mehr über das User-Wort laufen', () => {
    const result = applyDictionaryCorrectionsDetailed('unauffällig Herr', [groupEntry]);

    expect(result.text).toBe('unauffällig Herr');
    expect(result.operations).toHaveLength(0);
  });

  it('wendet die Korrektur an, wenn wirklich die falsche Form geschrieben wurde', () => {
    const result = applyDictionaryCorrectionsDetailed('Unauffülliger', [groupEntry]);

    expect(result.text).toBe('Unauffälliger');
    expect(result.operations.some((op) => op.matchType === 'exact')).toBe(true);
  });

  it('identisch eingetragene User-Einträge bleiben phonetisch', () => {
    const index = buildPhoneticIndex([
      { wrong: 'Ösophagitis', correct: 'Ösophagitis', source: 'group' },
    ]);

    // Gleicher Konsonanten-Rumpf, nur der erste Vokal weicht ab – der
    // Eintrag ist selbst-mappend und darf Tippfehler weiter korrigieren.
    expect(findPhoneticMatch('Esophagitis', index)?.correct).toBe('Ösophagitis');
  });
});

describe('phonetisches Matching – explizite Korrekturen mit enger Editier-Distanz', () => {
  const entry = { wrong: 'Standverschluss', correct: 'Stentverschluss', source: 'standard' as const };

  it('korrigiert die exakte wrong-Form „Standverschluss"', () => {
    const index = buildPhoneticIndex([entry]);
    expect(findPhoneticMatch('Standverschluss', index)?.correct).toBe('Stentverschluss');
  });

  it('erkennt die kleine Variante „Stantverschluss" (1 Edit)', () => {
    const index = buildPhoneticIndex([entry]);
    expect(findPhoneticMatch('Stantverschluss', index)?.correct).toBe('Stentverschluss');
  });

  it('verwirft mehrfache Abweichungen wie „Stennverschluss" (2 Edits)', () => {
    const index = buildPhoneticIndex([entry]);
    expect(findPhoneticMatch('Stennverschluss', index)).toBeNull();
  });

  it('verwirft Flexionsvarianten wie „Standverschlusses" (2 Edits)', () => {
    const index = buildPhoneticIndex([entry]);
    expect(findPhoneticMatch('Standverschlusses', index)).toBeNull();
  });

  it('lässt den bereits korrekten Begriff „Stentverschluss" unangetastet', () => {
    const index = buildPhoneticIndex([entry]);
    expect(findPhoneticMatch('Stentverschluss', index)).toBeNull();
  });

  it('wendet die Korrektur im Text an, nur bei nahen Varianten', () => {
    const index = buildPhoneticIndex([entry]);
    const result = applyPhoneticCorrections(
      'Der Standverschluss und Stantverschluss wurden geprüft, Stennverschluss nicht.',
      index
    );
    expect(result).toContain('Stentverschluss');
    expect(result).toContain('Stennverschluss');
  });
});

describe('phonetisches Matching – reine Endungs-Abweichung matcht nicht', () => {
  it('macht aus „Echokardiographisch“ kein „Echokardiographische“', () => {
    // Das Text-Wort ist Präfix der Eintrags-Form – der Unterschied steckt
    // allein im angehängten „e“. Verschiedene Wortformen, kein Match.
    const index = buildPhoneticIndex([{ wrong: 'Echokardiographische', correct: 'Echokardiographische' }]);

    expect(findPhoneticMatch('Echokardiographisch', index)).toBeNull();
    expect(applyPhoneticCorrections('Die Echokardiographisch vergrößert.', index)).toBe(
      'Die Echokardiographisch vergrößert.'
    );
  });

  it('verwirft die Endung-Variante auch bei expliziten Einträgen', () => {
    // Ohne den Guard greift hier der 1-Edit-Pfad (wrong ≠ correct).
    const index = buildPhoneticIndex([{ wrong: 'Echokardiographische', correct: 'Echokardiographie' }]);

    expect(findPhoneticMatch('Echokardiographisch', index)).toBeNull();
  });

  it('lässt die umgekehrte Richtung (Text-Wort mit Endung) wie bisher zu', () => {
    // „arterielle“ (Text) ist länger als der Eintrag „arteriell“: Hier
    // bewahrt preserveInflection die Endung – der Text bleibt unverändert.
    const index = buildPhoneticIndex([{ wrong: 'arteriell', correct: 'arteriell' }]);

    expect(findPhoneticMatch('arterielle', index)?.correct).toBe('arteriell');
    expect(applyPhoneticCorrections('Eine arterielle Arterie.', index)).toBe(
      'Eine arterielle Arterie.'
    );
  });
});

describe('phonetisches Matching – CH/SCH-Gleichsetzung (Dialekt)', () => {
  const index = buildPhoneticIndex([
    { wrong: 'Chondropathie', correct: 'Chondropathie', source: 'standard' },
  ]);

  it('matcht „Schondropathie" auf die phonetische Form „Chondropathie"', () => {
    expect(findPhoneticMatch('Schondropathie', index)?.correct).toBe('Chondropathie');
  });

  it('matcht „Schontopathie" trotz fehlendem r auf „Chondropathie"', () => {
    expect(findPhoneticMatch('Schontopathie', index)?.correct).toBe('Chondropathie');
    expect(applyPhoneticCorrections('Die Schontopathie ist sichtbar.', index)).toBe(
      'Die Chondropathie ist sichtbar.'
    );
  });

  it('lässt die korrekte Form „Chondropathie" unverändert', () => {
    expect(findPhoneticMatch('Chondropathie', index)).toBeNull();
  });

  it('wendet CH/SCH-Gleichsetzung nicht auf User-Einträge an', () => {
    const groupIndex = buildPhoneticIndex([
      { wrong: 'Chondropathie', correct: 'Chondropathie', source: 'group' },
    ]);
    expect(findPhoneticMatch('Schondropathie', groupIndex)).toBeNull();
  });
});

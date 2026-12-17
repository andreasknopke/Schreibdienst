/**
 * Tests: Phonem-Matching-Engine (Stufe A + Stufe B).
 *
 * Kernfälle:
 *  - „Arteria" vs. „Atria" in beide Richtungen (der gemeldete Realfall),
 *  - abgestufte Aktion (replace / suggest / keep) und Modus `detect`,
 *  - CTC-Rauschen (gesplittete Diphthonge, eingefügte/gelöschte Phone),
 *  - Stufe B: Vorschlag nur mit sicheren Nachbarankern, keine False Positives.
 */

import {
  matchConfusableWordsWithIpa,
  detectGeneralPhonemeDeviations,
  applyPhonemeEdits,
  CONFUSABLE_REPLACE_MIN_MARGIN,
} from '@/lib/phonemeMatcher';
import { correctConfusableWords, type ConfusableEntry } from '@/lib/confusableDictionary';
import { preparePhones } from '@/lib/ipaAlignment';

const ARTERIA_SENTENCE =
  'ʃ t eː n oː z ə d ɛ ɐ a ɐ t eː ʁ i a k a ʁ oː t ɪ s'.split(' ');
const ARTERIA_SENTENCE_TRILL =
  'ʃ t eː n oː z ə d ɛ ʁ a r t eː ʁ i a k a ʁ oː t ɪ s'.split(' ');
const ATRIA_SENTENCE = 'ʃ t eː n oː z ə d ɛ ɐ a t ʁ i a k a ʁ oː t ɪ s'.split(' ');

const ARTERIA_ENTRY: ConfusableEntry = { word: 'Atria', alternatives: ['Arteria'] };
const ATRIA_ENTRY: ConfusableEntry = { word: 'Arteria', alternatives: ['Atria'] };

describe('Stufe A – Arteria vs. Atria', () => {
  it('ersetzt Atria durch Arteria, wenn die Akustik Arteria hört', () => {
    for (const phones of [ARTERIA_SENTENCE, ARTERIA_SENTENCE_TRILL]) {
      const res = correctConfusableWords('Stenose der Atria carotis', phones, [ARTERIA_ENTRY]);
      expect(res.text).toBe('Stenose der Arteria carotis');
      expect(res.corrections).toEqual([{ from: 'Atria', to: 'Arteria' }]);
    }
  });

  it('lässt Atria stehen, wenn die Akustik Atria hört', () => {
    const res = correctConfusableWords('Stenose der Atria carotis', ATRIA_SENTENCE, [ARTERIA_ENTRY]);
    expect(res.text).toBe('Stenose der Atria carotis');
    expect(res.corrections).toEqual([]);
  });

  it('ersetzt Arteria durch Atria in der Gegenrichtung', () => {
    const res = correctConfusableWords('Stenose der Arteria carotis', ATRIA_SENTENCE, [ATRIA_ENTRY]);
    expect(res.text).toBe('Stenose der Atria carotis');
    expect(res.corrections).toEqual([{ from: 'Arteria', to: 'Atria' }]);
  });

  it('lässt Arteria stehen, wenn die Akustik Arteria hört', () => {
    const res = correctConfusableWords('Stenose der Arteria carotis', ARTERIA_SENTENCE, [ATRIA_ENTRY]);
    expect(res.text).toBe('Stenose der Arteria carotis');
    expect(res.corrections).toEqual([]);
  });

  it('liefert Diagnose-Scores pro Entscheidung', () => {
    const res = correctConfusableWords('Stenose der Atria carotis', ARTERIA_SENTENCE, [ARTERIA_ENTRY]);
    expect(res.decisions).toHaveLength(1);
    const d = res.decisions![0];
    expect(d.action).toBe('replace');
    expect(d.margin).toBeGreaterThanOrEqual(CONFUSABLE_REPLACE_MIN_MARGIN);
    expect(d.candidateCost).toBeLessThan(d.writtenCost);
    expect(d.slicePhones.length).toBeGreaterThan(0);
  });
});

describe('Stufe A – Modi und Grenzen', () => {
  it('ersetzt im Modus detect nie still, sondern schlägt eine Klammer vor', () => {
    const res = correctConfusableWords('Stenose der Atria carotis', ARTERIA_SENTENCE, [ARTERIA_ENTRY], {
      mode: 'detect',
    });
    expect(res.corrections).toEqual([]);
    expect(res.text).toBe('Stenose der [Atria/Arteria] carotis');
    expect(res.suggestions).toHaveLength(1);
  });

  it('wird nicht aktiv, wenn kein Schlüsselwort im Text steht', () => {
    const res = correctConfusableWords('Der Patient hat Schmerzen', ARTERIA_SENTENCE, [ARTERIA_ENTRY]);
    expect(res.text).toBe('Der Patient hat Schmerzen');
    expect(res.corrections).toEqual([]);
  });

  it('bleibt bei leerer Phone-Kette unverändert', () => {
    const res = correctConfusableWords('Stenose der Atria carotis', [], [ARTERIA_ENTRY]);
    expect(res.text).toBe('Stenose der Atria carotis');
    expect(res.corrections).toEqual([]);
  });

  it('meldet behandelte Bereiche für Stufe B', () => {
    const res = correctConfusableWords('Stenose der Atria carotis', ARTERIA_SENTENCE, [ARTERIA_ENTRY]);
    expect(res.coveredRanges).toEqual([{ start: 12, end: 17 }]);
  });
});

describe('Stufe A – CTC-Rauschen', () => {
  const GONALGIE_ENTRY: ConfusableEntry = { word: 'Gonarthrose', alternatives: ['Gonalgie'] };
  const TEXT = 'Der Patient hat eine Gonarthrose des Knies';

  it('erkennt Gonalgie auch bei gesplittetem Diphthong (a ɪ statt aɪ)', () => {
    const phones = ['ɡ', 'ɔ', 'n', 'a', 'ɪ', 'l', 'ɡ', 'iː'];
    const res = correctConfusableWords(TEXT, phones, [GONALGIE_ENTRY]);
    expect(res.text).toContain('Gonalgie');
  });

  it('erkennt Gonalgie auch bei einem eingefügten Stör-Phone', () => {
    const phones = ['ɡ', 'ɔ', 'n', 'aɪ', 'l', 'ɡ', 'iː', 'x'];
    const res = correctConfusableWords(TEXT, phones, [GONALGIE_ENTRY]);
    expect(res.text).toContain('Gonalgie');
  });

  it('lässt Gonarthrose stehen, wenn die Akustik Gonarthrose hört', () => {
    const phones = ['ɡ', 'ɔ', 'n', 'a', 'ʁ', 't', 'ʁ', 'oː', 'z', 'ə'];
    const res = correctConfusableWords(TEXT, phones, [GONALGIE_ENTRY]);
    expect(res.text).toBe(TEXT);
    expect(res.corrections).toEqual([]);
  });
});

describe('Stufe A – Near-Praefix-Wortpaare (Thrombozytopenie/Thrombozyten)', () => {
  // Realfall: das Sidecar hoert "Thrombozytopenie" (langes Wort), Schreiber
  // gibt es falsch als kuerzeres Praefix-Wort "Thrombozyten" wieder.
  const ENTRY: ConfusableEntry = { word: 'Thrombozytopenie', alternatives: ['Thrombozyten'] };
  const THROMBOZYTOPENIE_PHONES = 't r ɑ m b oː p t i d uː d r n i'.split(' ');

  it('laesst Thrombozytopenie stehen, wenn die Akustik das lange Wort hoert', () => {
    const res = correctConfusableWords('Thrombozytopenie', THROMBOZYTOPENIE_PHONES, [ENTRY]);
    expect(res.text).toBe('Thrombozytopenie');
    expect(res.corrections).toEqual([]);
  });

  it('trafft keine replace/suggest-Entscheidung fuer das Praefix-Wort bei langem Fenster', () => {
    const res = matchConfusableWordsWithIpa('Thrombozytopenie', THROMBOZYTOPENIE_PHONES, [ENTRY], {
      mode: 'full',
    });
    const d = res.decisions[0];
    expect(d).toBeDefined();
    expect(d!.action).toBe('keep');
  });

  it('schlaegt Thrombozyten weiter vor, wenn die Akustik wirklich das kurze Wort hoert', () => {
    // Gegenprobe: bei echter "Thrombozyten"-Akustik darf die Korrektur
    // weiterhin greifen (der Praefix-Schutz blockiert sie nicht).
    const genuineShort = 't ʁ ɔ m b oː ts yː t ɛ n'.split(' ');
    const res = matchConfusableWordsWithIpa('Thrombozytopenie', genuineShort, [ENTRY], {
      mode: 'full',
    });
    const d = res.decisions[0];
    expect(d).toBeDefined();
    expect(d!.action).not.toBe('keep');
  });

  it('waehlt kein Fenster, das das Wortende abschneidet (verrauschter Realfall)', () => {
    // Realfall aus dem Diktat: das Sidecar hoert das lange Wort verrauscht als
    // "t r a b uː t s a l t i t a l n iː" (16 Phone). Ein 15-Phone-Fenster
    // schneidet das letzte /iː/ ab -> "Thrombozyten" gewinnt knapp.
    // Mit Fenster-Mindestlaenge = laengste Variante (16 Phone) bleibt das
    // geschriebene Wort erhalten und das Fenster deckt das ganze Wort ab.
    const garbledLong = 't r a b uː t s a l t i t a l n iː'.split(' ');
    const res = matchConfusableWordsWithIpa('Thrombozytopenie', garbledLong, [ENTRY], {
      mode: 'full',
    });
    const d = res.decisions[0];
    expect(d).toBeDefined();
    expect(d!.action).toBe('keep');
    expect(d!.slicePhones.length).toBeGreaterThanOrEqual(16);
  });
});


describe('Stufe A – abgestufte Aktion im Modus full', () => {
  // Deutlich verrauschte Akustik: die Alternative ist klar besser, aber nicht
  // gut genug für eine stille Ersetzung -> Klammer-Option.
  const GARBLED_ARTERIA = 'ʃ t eː n oː z ə d ɛ ɐ a ɐ t ə x i a k a ʁ oː t ɪ s'.split(' ');

  it('erzeugt bei mittlerer Sicherheit eine Klammer statt einer stillen Ersetzung', () => {
    const res = correctConfusableWords('Stenose der Atria carotis', GARBLED_ARTERIA, [ARTERIA_ENTRY]);
    expect(res.corrections).toEqual([]);
    expect(res.suggestions).toHaveLength(1);
    expect(res.text).toBe('Stenose der [Atria/Arteria] carotis');
    const d = res.decisions![0];
    expect(d.action).toBe('suggest');
    expect(d.margin).toBeLessThan(CONFUSABLE_REPLACE_MIN_MARGIN);
  });

  it('meldet auch keep-Entscheidungen mit Scores und verglichener Alternative', () => {
    const res = correctConfusableWords('Stenose der Atria carotis', ATRIA_SENTENCE, [ARTERIA_ENTRY]);
    expect(res.decisions).toHaveLength(1);
    const d = res.decisions![0];
    expect(d.action).toBe('keep');
    expect(d.alternative).toBe('Arteria');
    expect(d.writtenCost).toBeLessThan(d.candidateCost);
    expect(d.slicePhones.length).toBeGreaterThan(0);
    // Auch ein keep-geprüftes Schlüsselwort gilt für Stufe B als abgedeckt.
    expect(res.coveredRanges).toEqual([{ start: 12, end: 17 }]);
  });
});

describe('Stufe A – Mehrfachvorkommen im selben Satz', () => {
  it('behandelt jedes Vorkommen nach seiner eigenen Akustik', () => {
    // Gesprochen: „Atria … und … Arteria".
    const phones = [
      ...'a t ʁ i a'.split(' '),
      ...'ʊ n t ɛ'.split(' '),
      ...'a ɐ t eː ʁ i a'.split(' '),
    ];
    const res = correctConfusableWords('Atria und Atria', phones, [ARTERIA_ENTRY]);
    expect(res.text).toBe('Atria und Arteria');
    expect(res.corrections).toEqual([{ from: 'Atria', to: 'Arteria' }]);
  });
});

describe('applyPhonemeEdits – gemeinsame Anwendung beider Stufen', () => {
  it('setzt Edits in Reihenfolge ein und verschiebt keine Offsets', () => {
    const out = applyPhonemeEdits('Stenose der Atria carotis', [
      { start: 12, end: 17, replacement: '[Atria/Arteria]' },
      { start: 18, end: 25, replacement: 'und' },
    ]);
    expect(out).toBe('Stenose der [Atria/Arteria] und');
  });

  it('überspringt überlappende Edits (keine verschachtelten Klammern)', () => {
    const out = applyPhonemeEdits('Stenose der Atria carotis', [
      { start: 12, end: 17, replacement: '[Atria/Arteria]' },
      { start: 14, end: 17, replacement: '[Atria/Aorta]' },
    ]);
    expect(out).toBe('Stenose der [Atria/Arteria] carotis');
    expect(out).not.toContain('[Atria/[');
  });

  it('ignoriert Edits außerhalb des Textes', () => {
    expect(applyPhonemeEdits('Atria', [{ start: 99, end: 104, replacement: 'X' }])).toBe('Atria');
  });
});

describe('Stufe A + Stufe B zusammen (Verhalten der Transkriptions-Route)', () => {
  it('erzeugt pro Wort höchstens eine Klammer, auch wenn beide Stufen treffen', () => {
    const text = 'Stenose der Atria carotis';
    // Stufe A auf dem Originaltext.
    const stageA = correctConfusableWords(text, ARTERIA_SENTENCE, [ARTERIA_ENTRY], { mode: 'detect' });
    // Stufe B ebenfalls auf dem ORIGINALtext, mit den Original-Offsets von A.
    const stageB = detectGeneralPhonemeDeviations(text, ARTERIA_SENTENCE, {
      terms: ['Arteria', 'Atria', 'Stenose', 'Carotis'],
      coveredRanges: stageA.coveredRanges,
    });
    const merged = applyPhonemeEdits(text, [
      ...stageA.decisions!
        .filter((d) => d.action !== 'keep' && d.replacement)
        .map((d) => ({ start: d.start, end: d.end, replacement: d.replacement! })),
      ...stageB.suggestions.map((s) => ({ start: s.start, end: s.end, replacement: s.replacement })),
    ]);
    // Stufe B hat das von A behandelte Wort übersprungen -> genau eine Klammer.
    expect(merged).toBe('Stenose der [Atria/Arteria] carotis');
    expect(merged).not.toContain('[Atria/[');
  });
});

describe('Stufe B – generelle Abweichung', () => {
  it('schlägt bei Arteria-Akustik eine Klammer für das geschriebene Atria vor', () => {
    const res = detectGeneralPhonemeDeviations('Stenose der Atria carotis', ARTERIA_SENTENCE, {
      terms: ['Arteria', 'Atria', 'Stenose', 'Carotis'],
    });
    expect(res.suggestions).toHaveLength(1);
    expect(res.suggestions[0].candidate).toBe('Arteria');
    expect(res.text).toBe('Stenose der [Atria/Arteria] carotis');
  });

  it('erzeugt keinen Vorschlag, wenn das Wort akustisch stimmt', () => {
    const res = detectGeneralPhonemeDeviations('Stenose der Arteria carotis', ARTERIA_SENTENCE, {
      terms: ['Arteria', 'Atria', 'Stenose', 'Carotis'],
    });
    expect(res.suggestions).toEqual([]);
    expect(res.text).toBe('Stenose der Arteria carotis');
  });

  it('erzeugt keinen Vorschlag ohne sichere Nachbaranker', () => {
    // Nur ein Wort als Phone-Kette → keine Anker → Stufe B muss schweigen.
    const res = detectGeneralPhonemeDeviations('Stenose der Atria carotis', ['a', 't', 'ʁ', 'i', 'a'], {
      terms: ['Arteria'],
    });
    expect(res.suggestions).toEqual([]);
  });

  it('erzeugt keinen Vorschlag, wenn nur EINE Seite sicher verankert ist', () => {
    // „der" ist hier unverständlich verrauscht -> die Spanne hinter „Atria"
    // ist nicht mehr zuverlässig diesem Wort zuzuordnen.
    const noisyLeft = 'ʃ t eː n oː z ə x y z ʊ a ɐ t eː ʁ i a k a ʁ oː t ɪ s'.split(' ');
    const res = detectGeneralPhonemeDeviations('Stenose der Atria carotis', noisyLeft, {
      terms: ['Arteria', 'Atria', 'Stenose', 'Carotis'],
    });
    expect(res.suggestions).toEqual([]);
  });

  it('ignoriert bereits von Stufe A behandelte Bereiche', () => {
    const res = detectGeneralPhonemeDeviations('Stenose der Atria carotis', ARTERIA_SENTENCE, {
      terms: ['Arteria'],
      coveredRanges: [{ start: 12, end: 17 }],
    });
    expect(res.suggestions).toEqual([]);
  });

  it('erzeugt keine Vorschläge für normale, akustisch korrekte Sätze', () => {
    const sentence = 'Der Patient hat eine Gonarthrose des rechten Kniegelenks';
    const phones = preparePhones(
      'd e ɐ p a ts i ɛ n t h a t aɪ n ə ɡ o n a ʁ t ʁ oː z ə d ɛ s ʁ ɛ ç t ə n k n iː ɡ ə l ɛ ŋ k s'.split(
        ' ',
      ),
    );
    const res = detectGeneralPhonemeDeviations(sentence, phones, {
      terms: ['Gonarthrose', 'Gonalgie', 'Kniegelenk', 'Patient'],
    });
    expect(res.suggestions).toEqual([]);
  });

  it('findet den Zielterm auch am Ende einer großen Wörterbuchliste (Vorfilter-Ranking)', () => {
    // 80 Füllwörter vor dem eigentlichen Zielterm -> ein ungerankter Cutoff
    // bei maxCandidates=10 würde „Arteria“ nie erreichen.
    const filler = Array.from({ length: 80 }, (_, idx) => `Antra${String.fromCharCode(97 + (idx % 26))}en`);
    const res = detectGeneralPhonemeDeviations('Stenose der Atria carotis', ARTERIA_SENTENCE, {
      terms: [...filler, 'Arteria'],
      maxCandidates: 10,
    });
    expect(res.suggestions).toHaveLength(1);
    expect(res.suggestions[0].candidate).toBe('Arteria');
  });

  it('ignoriert Mehrwort-Einträge im Wörterbuch', () => {
    const res = detectGeneralPhonemeDeviations('Stenose der Atria carotis', ARTERIA_SENTENCE, {
      terms: ['Arteria carotis', 'Stenose der Arteria'],
    });
    expect(res.suggestions).toEqual([]);
  });
});

describe('matchConfusableWordsWithIpa – API', () => {
  it('liefert bei fehlenden Eingaben den Text unverändert', () => {
    expect(matchConfusableWordsWithIpa('', [], [ARTERIA_ENTRY]).text).toBe('');
    expect(matchConfusableWordsWithIpa('Atria', [], [ARTERIA_ENTRY]).text).toBe('Atria');
    expect(matchConfusableWordsWithIpa('Atria', ARTERIA_SENTENCE, []).text).toBe('Atria');
  });

  it('ignoriert Einträge ohne Alternativen', () => {
    const res = matchConfusableWordsWithIpa('Atria', ARTERIA_SENTENCE, [{ word: 'Atria', alternatives: [] }]);
    expect(res.corrections).toEqual([]);
    expect(res.text).toBe('Atria');
  });
});

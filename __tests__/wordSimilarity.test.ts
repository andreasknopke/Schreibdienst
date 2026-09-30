/**
 * Tests für `lib/wordSimilarity` – bewusst enge Ähnlichkeit für verhörte Wörter.
 *
 * Anlass: Beim Einsetzen von Werten in eine Vorlage soll ein verhörtes
 * Beschriftungswort („Schuber“ statt „Schober“) als Beschriftung erkannt und
 * **nicht** in den Befund geschrieben werden. Zu lockere Ähnlichkeit würde
 * dagegen echte Wörter verschlucken.
 */
import { isSimilarWord, isWithinOneEdit, normalizeWord } from '@/lib/wordSimilarity';

describe('normalizeWord', () => {
  it('entfernt Satzzeichen und kleinschreibt', () => {
    expect(normalizeWord('Kinn-Jugulum:')).toBe('kinnjugulum');
    expect(normalizeWord('Größe')).toBe('größe');
  });
});

describe('isWithinOneEdit', () => {
  it('erkennt einen einzelnen Verhörer', () => {
    expect(isWithinOneEdit('schuber', 'schober')).toBe(true);
    expect(isWithinOneEdit('ort', 'ott')).toBe(true);
  });

  it('erkennt Einfügen und Löschen eines Zeichens', () => {
    expect(isWithinOneEdit('schobern', 'schober')).toBe(true);
    expect(isWithinOneEdit('schber', 'schober')).toBe(true);
  });

  it('lehnt zwei oder mehr Unterschiede ab', () => {
    expect(isWithinOneEdit('rot', 'ott')).toBe(false);
    expect(isWithinOneEdit('puls', 'thorax')).toBe(false);
  });
});

describe('isSimilarWord', () => {
  it('akzeptiert Gleichheit auch bei sehr kurzen Wörtern', () => {
    expect(isSimilarWord('Ott', 'ott')).toBe(true);
    expect(isSimilarWord('am', 'am')).toBe(true);
  });

  it('akzeptiert einen Verhörer ab drei Zeichen', () => {
    expect(isSimilarWord('Schuber', 'Schober')).toBe(true);
    expect(isSimilarWord('Ort', 'Ott')).toBe(true);
  });

  it('fuzzifiziert Wörter unter drei Zeichen NICHT', () => {
    expect(isSimilarWord('am', 'an')).toBe(false);
    expect(isSimilarWord('wo', 'woh')).toBe(false);
  });

  it('lehnt leere Eingaben ab', () => {
    expect(isSimilarWord('', 'Ott')).toBe(false);
    expect(isSimilarWord('Ott', ':')).toBe(false);
  });
});

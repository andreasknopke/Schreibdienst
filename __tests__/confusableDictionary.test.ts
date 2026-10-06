/**
 * Tests: Verwechslungs-Wörterbuch (gezielte akustische Korrektur).
 *
 * Kernidee: Nur bei einem konfigurierten Schlüsselwort im Text wird die
 * Phone-Kette geprüft; akustisch belegte Alternativen ersetzen das geschriebene
 * Wort still.
 */

import {
  correctConfusableWords,
  hasActiveConfusableWord,
  parseAlternatives,
  replaceWholeWord,
  findWordOccurrences,
  type ConfusableEntry,
} from '@/lib/confusableDictionary';

// Phone aus dem Server-Log.
const GONALGIE_PHONES = ['ɡ', 'ɔ', 'n', 'aɪ', 'l', 'ɡ', 'iː'];
const GONARTHROSE_PHONES = ['ɡ', 'ɔ', 'n', 'a', 'r', 't', 'r', 'o', 'z', 'ə'];

const ENTRY: ConfusableEntry = { word: 'Gonarthrose', alternatives: ['Gonalgie'] };

describe('hasActiveConfusableWord', () => {
  it('erkennt ein vorhandenes Schlüsselwort', () => {
    expect(hasActiveConfusableWord('Der Patient hat eine Gonarthrose des Knies', [ENTRY])).toBe(true);
  });
  it('ist false ohne Schlüsselwort (Sidecar wird übersprungen)', () => {
    expect(hasActiveConfusableWord('Der Patient hat Schmerzen', [ENTRY])).toBe(false);
  });
  it('ist false ohne Einträge', () => {
    expect(hasActiveConfusableWord('Gonarthrose', [])).toBe(false);
  });
});

describe('correctConfusableWords', () => {
  it('ersetzt Gonarthrose durch Gonalgie, wenn die Akustik Gonalgie hört', () => {
    const res = correctConfusableWords('Der Patient hat eine Gonarthrose des rechten Kniegelenks', GONALGIE_PHONES, [ENTRY]);
    expect(res.text).toBe('Der Patient hat eine Gonalgie des rechten Kniegelenks');
    expect(res.corrections).toEqual([{ from: 'Gonarthrose', to: 'Gonalgie' }]);
  });

  it('lässt das Wort stehen, wenn die Akustik Gonarthrose bestätigt', () => {
    const res = correctConfusableWords('Der Patient hat eine Gonarthrose', GONARTHROSE_PHONES, [ENTRY]);
    expect(res.text).toBe('Der Patient hat eine Gonarthrose');
    expect(res.corrections).toEqual([]);
  });

  it('wird nicht aktiv, wenn kein Schlüsselwort im Text steht', () => {
    const res = correctConfusableWords('Der Patient hat Schmerzen', GONALGIE_PHONES, [ENTRY]);
    expect(res.text).toBe('Der Patient hat Schmerzen');
    expect(res.corrections).toEqual([]);
  });

  it('wählt aus mehreren Alternativen die akustisch belegte', () => {
    const entry: ConfusableEntry = { word: 'Gonarthrose', alternatives: ['Gonarthritis', 'Gonalgie'] };
    const res = correctConfusableWords('Eine Gonarthrose', GONALGIE_PHONES, [entry]);
    expect(res.corrections).toEqual([{ from: 'Gonarthrose', to: 'Gonalgie' }]);
    expect(res.text).toBe('Eine Gonalgie');
  });

  it('ersetzt ohne Rückfrage auch mitten im Satz (case-insensitiv)', () => {
    const res = correctConfusableWords('die gonarthrose ist', GONALGIE_PHONES, [ENTRY]);
    expect(res.text).toBe('die Gonalgie ist');
  });

  it('gibt den Text unverändert zurück, wenn keine Phone vorliegen', () => {
    const res = correctConfusableWords('Eine Gonarthrose', [], [ENTRY]);
    expect(res.text).toBe('Eine Gonarthrose');
    expect(res.corrections).toEqual([]);
  });
});

describe('positionsgenaue Zuordnung (mehrere Vorkommen)', () => {
  const FILLER = ['a', 'a', 'a'];

  it('ersetzt nur das erste Vorkommen, wenn dort Gonalgie gesagt wurde', () => {
    // Gesprochen: "… Gonalgie … und … Gonarthrose …"; Voxtral schreibt beides
    // fälschlich als Gonarthrose. Nur das erste darf ersetzt werden.
    const text = 'Eine Gonarthrose und eine Gonarthrose des Knies';
    const phones = [...GONALGIE_PHONES, ...FILLER, ...GONARTHROSE_PHONES];
    const res = correctConfusableWords(text, phones, [ENTRY]);
    expect(res.text).toBe('Eine Gonalgie und eine Gonarthrose des Knies');
    expect(res.corrections).toEqual([{ from: 'Gonarthrose', to: 'Gonalgie' }]);
  });

  it('ersetzt nur das zweite Vorkommen, wenn dort Gonalgie gesagt wurde', () => {
    const text = 'Eine Gonarthrose und eine Gonarthrose des Knies';
    const phones = [...GONARTHROSE_PHONES, ...FILLER, ...GONALGIE_PHONES];
    const res = correctConfusableWords(text, phones, [ENTRY]);
    expect(res.text).toBe('Eine Gonarthrose und eine Gonalgie des Knies');
    expect(res.corrections).toEqual([{ from: 'Gonarthrose', to: 'Gonalgie' }]);
  });
});

describe('findWordOccurrences', () => {
  it('findet alle Vorkommen in Reihenfolge mit Offsets', () => {
    expect(findWordOccurrences('Gonarthrose und Gonarthrose', 'Gonarthrose')).toEqual([
      { start: 0, end: 11 },
      { start: 16, end: 27 },
    ]);
  });
  it('ignoriert Teiltreffer', () => {
    expect(findWordOccurrences('Gonarthroseartig', 'Gonarthrose')).toEqual([]);
  });
});

describe('replaceWholeWord', () => {
  it('ersetzt keine Teiltreffer', () => {
    expect(replaceWholeWord('Gonarthroseartig', 'Gonarthrose', 'Gonalgie')).toBe('Gonarthroseartig');
    expect(replaceWholeWord('Eine Gonarthrose.', 'Gonarthrose', 'Gonalgie')).toBe('Eine Gonalgie.');
  });
});

describe('parseAlternatives', () => {
  it('akzeptiert Array und getrennte Strings', () => {
    expect(parseAlternatives(['Gonalgie', 'Gonarthritis'])).toEqual(['Gonalgie', 'Gonarthritis']);
    expect(parseAlternatives('Gonalgie, Gonarthritis')).toEqual(['Gonalgie', 'Gonarthritis']);
    expect(parseAlternatives('Gonalgie\nGonarthritis; Gonarthritis')).toEqual(['Gonalgie', 'Gonarthritis']);
  });
});

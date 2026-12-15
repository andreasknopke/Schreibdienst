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
import { tokenizeTranscriptWithG2p } from '@/lib/germanG2p';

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

describe('hasActiveConfusableWord – Bindestrich-Komposita', () => {
  const ENTRY_INFEKTION: ConfusableEntry = { word: 'Infektion', alternatives: ['Injektion'] };

  it('erkennt ein Schlüsselwort als Teil eines Bindestrich-Kompositums', () => {
    expect(hasActiveConfusableWord('Der Patient hatte eine Influenza-Infektion.', [ENTRY_INFEKTION])).toBe(true);
  });

  it('ersetzt ein Schlüsselwort auch innerhalb eines Bindestrich-Kompositums', () => {
    const phonesOf = (text: string) =>
      tokenizeTranscriptWithG2p(text).flatMap((token) => token.primary);
    const phones = phonesOf('Eine Influenza Injektion');
    const res = correctConfusableWords('Eine Influenza-Infektion', phones, [ENTRY_INFEKTION]);
    expect(res.decisions).toHaveLength(1);
    expect(res.decisions![0].written).toBe('Infektion');
    expect(res.decisions![0].alternative).toBe('Injektion');
    expect(res.decisions![0].action).not.toBe('keep');
    expect(res.text).toContain('Injektion');
    expect(res.text).toContain('Influenza-');
  });

  it('lässt das Kompositum stehen, wenn die Akustik das geschriebene Wort bestätigt', () => {
    const phonesOf = (text: string) =>
      tokenizeTranscriptWithG2p(text).flatMap((token) => token.primary);
    const phones = phonesOf('Eine Influenza Infektion');
    const res = correctConfusableWords('Eine Influenza-Infektion', phones, [ENTRY_INFEKTION]);
    expect(res.text).toBe('Eine Influenza-Infektion');
    expect(res.corrections).toEqual([]);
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

// ── Arteria ↔ Atria (der klassische Voxtral-Verwechsler) ──────────────────
// Akustisch: "Stenose der Arteria carotis" – das IPA enthält das eingefügte
// /ɐ/ + /eː/ (Koda-r + Fugenlaut), Atria hat nur 5 Phone.
const ARTERIA_SENTENCE_PHONES =
  'ʃ t eː n oː z ə d ɛ ɐ a ɐ t eː ʁ i a k a ʁ oː t ɪ s'.split(' ');
const ATRIA_SENTENCE_PHONES = 'ʃ t eː n oː z ə d ɛ ɐ a t ʁ i a k a ʁ oː t ɪ s'.split(' ');

const ARTERIA_ENTRY: ConfusableEntry = { word: 'Atria', alternatives: ['Arteria'] };
const ATRIA_ENTRY: ConfusableEntry = { word: 'Arteria', alternatives: ['Atria'] };

describe('Arteria/Atria (IPA-Matching)', () => {
  it('schreibt Arteria, wenn die Akustik Arteria hört', () => {
    const res = correctConfusableWords('Die Stenose der Atria carotis', ARTERIA_SENTENCE_PHONES, [ARTERIA_ENTRY]);
    expect(res.text).toBe('Die Stenose der Arteria carotis');
    expect(res.corrections).toEqual([{ from: 'Atria', to: 'Arteria' }]);
  });

  it('lässt Atria stehen, wenn die Akustik Atria bestätigt', () => {
    const res = correctConfusableWords('Die Stenose der Atria carotis', ATRIA_SENTENCE_PHONES, [ARTERIA_ENTRY]);
    expect(res.text).toBe('Die Stenose der Atria carotis');
    expect(res.corrections).toEqual([]);
  });

  it('korrigiert auch in die Gegenrichtung (Arteria → Atria)', () => {
    const res = correctConfusableWords('Die Stenose der Arteria carotis', ATRIA_SENTENCE_PHONES, [ATRIA_ENTRY]);
    expect(res.text).toBe('Die Stenose der Atria carotis');
    expect(res.corrections).toEqual([{ from: 'Arteria', to: 'Atria' }]);
  });

  it('ersetzt im Modus detect nichts, markiert aber die Alternative', () => {
    const res = correctConfusableWords('Die Stenose der Atria carotis', ARTERIA_SENTENCE_PHONES, [ARTERIA_ENTRY], {
      mode: 'detect',
    });
    // detect = Trockenlauf: keine stille Ersetzung, nur Klammer-Option.
    expect(res.text).toBe('Die Stenose der [Atria/Arteria] carotis');
    expect(res.corrections).toEqual([]);
    expect(res.decisions?.some((d) => d.action === 'suggest' && d.alternative === 'Arteria')).toBe(true);
  });

  it('liefert die behandelten Textbereiche für Stufe B', () => {
    const res = correctConfusableWords('Die Stenose der Atria carotis', ARTERIA_SENTENCE_PHONES, [ARTERIA_ENTRY]);
    expect(res.coveredRanges).toEqual([{ start: 16, end: 21 }]);
  });
});

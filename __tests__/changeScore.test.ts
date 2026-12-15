import { calculateChangeScore } from '@/lib/changeScore';
import { preprocessTranscriptionDetailed, preprocessWithoutDictionary } from '@/lib/textFormatting';
import type { MergedDictionaryEntry } from '@/lib/dictionaryMerge';

const entry = (wrong: string, correct: string): MergedDictionaryEntry => ({
  wrong,
  correct,
  source: 'private',
});

function scoreAfterPreprocessing(
  raw: string,
  entries: MergedDictionaryEntry[] = [],
  disabledAbbreviationIds?: Set<string>,
  disabledFormattingIds?: Set<string>,
) {
  const baseline = preprocessWithoutDictionary(
    raw,
    entries,
    disabledAbbreviationIds,
    undefined,
    disabledFormattingIds,
  );
  const finalText = preprocessTranscriptionDetailed(
    raw,
    entries,
    undefined,
    disabledAbbreviationIds,
    undefined,
    disabledFormattingIds,
  ).text;
  return { baseline, finalText, score: calculateChangeScore(baseline, finalText) };
}

describe('Änderungsscore ohne Steuerwörter und Abkürzungen', () => {
  it('zählt Steuerwörter wie "nächste Zeile" und "neuer Absatz" nicht als Änderung', () => {
    const result = scoreAfterPreprocessing(
      'Befund unauffällig nächste Zeile keine Auffälligkeiten neuer Absatz Ende',
    );
    expect(result.baseline).toContain('\n');
    expect(result.finalText).toBe(result.baseline);
    expect(result.score).toBe(0);
  });

  it('zählt Abkürzungen nicht als Änderung', () => {
    const raw = 'Gabe von 5 Milligramm täglich';
    const result = scoreAfterPreprocessing(raw);
    expect(result.finalText).not.toBe(raw);
    expect(result.baseline).toBe(result.finalText);
    expect(result.score).toBe(0);
  });

  it('zählt Wörterbuchmatchings weiterhin als Änderung', () => {
    const result = scoreAfterPreprocessing(
      'Verdacht auf Trombose nächste Zeile Kontrolle',
      [entry('Trombose', 'Thrombose')],
    );
    expect(result.baseline).toContain('Trombose');
    expect(result.finalText).toContain('Thrombose');
    expect(result.score).toBeGreaterThan(0);
  });

  it('respektiert deaktivierte Steuerwörter in der Vergleichsbasis', () => {
    const raw = 'Befund unauffällig nächste Zeile Kontrolle';
    const enabled = scoreAfterPreprocessing(raw);
    const disabled = scoreAfterPreprocessing(raw, [], undefined, new Set(['nächste-zeile']));
    expect(enabled.baseline).toContain('\n');
    expect(disabled.baseline).not.toContain('\n');
    expect(disabled.score).toBe(0);
  });
});

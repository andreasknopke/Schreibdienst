/**
 * Tests für die beiden Remap-Adapter (diff-basiert vs. präfix/suffix-basiert).
 * Invariante: Positionen vor dem Edit bleiben, ersetzte Bereiche kollabieren
 * auf den Einfügepunkt, Positionen dahinter verschieben sich um die Differenz.
 */
import {
  remapRichTextRanges,
  remapRichTextRangesFast,
  type RichTextFormatRange,
} from '@/lib/richTextFormatting';

const bold = (start: number, end: number): RichTextFormatRange => ({ start, end, bold: true });

describe('remapRichTextRangesFast', () => {
  it('ist für reine Einfügung äquivalent zur diff-Variante', () => {
    const prev = 'Hallo Welt';
    const next = 'Hallo schöne Welt'; // Einfügung bei 6
    const ranges = [bold(0, 5), bold(6, 10)];

    expect(remapRichTextRangesFast(prev, next, ranges))
      .toEqual(remapRichTextRanges(prev, next, ranges));
  });

  it('ist für reines Löschen äquivalent zur diff-Variante', () => {
    const prev = 'Hallo schöne Welt';
    const next = 'Hallo Welt';
    const ranges = [bold(0, 5), bold(12, 16)];

    expect(remapRichTextRangesFast(prev, next, ranges))
      .toEqual(remapRichTextRanges(prev, next, ranges));
  });

  it('ist für reine Ersetzung äquivalent zur diff-Variante', () => {
    const prev = 'aaabbbccc';
    const next = 'aaaxxxccc';
    const ranges = [bold(0, 3), bold(6, 9)];

    expect(remapRichTextRangesFast(prev, next, ranges))
      .toEqual(remapRichTextRanges(prev, next, ranges));
  });

  it('entfernt eine Range, die komplett im ersetzten Bereich liegt', () => {
    const prev = 'abcDEFghi';
    const next = 'abcXghi'; // 'DEF' → 'X'
    const ranges = [bold(3, 6)]; // vollständig ersetzt → kollabiert zu leer
    expect(remapRichTextRangesFast(prev, next, ranges)).toHaveLength(0);
  });

  it('gibt bei gleichem Text unverändert zurück', () => {
    const ranges = [bold(0, 4)];
    expect(remapRichTextRangesFast('abc', 'abc', ranges)).toBe(ranges);
  });
});

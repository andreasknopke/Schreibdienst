/**
 * Tests für den Diktatbefehl „römisch/röhmisch <Zahl>“.
 */
import { applyFormattingControlWords, applyOnlineUtteranceToText } from '@/lib/textFormatting';
import { toRomanNumeral } from '@/lib/romanNumerals';

const ROMAN_COMMAND_ID = 'römisch-zahl';

describe('toRomanNumeral', () => {
  it.each([
    [1, 'I'],
    [4, 'IV'],
    [5, 'V'],
    [9, 'IX'],
    [49, 'XLIX'],
    [1994, 'MCMXCIV'],
    [3999, 'MMMCMXCIX'],
  ])('wandelt %i in %s um', (value, expected) => {
    expect(toRomanNumeral(value)).toBe(expected);
  });

  it('lehnt Werte außerhalb von 1–3999 ab', () => {
    expect(toRomanNumeral(0)).toBeNull();
    expect(toRomanNumeral(4000)).toBeNull();
    expect(toRomanNumeral(1.5)).toBeNull();
  });
});

describe('Steuerwort „römisch/röhmisch Zahl“', () => {
  it.each([
    ['röhmisch fünf', 'V'],
    ['römisch neun', 'IX'],
    ['Röhmisch neunundvierzig.', 'XLIX.'],
    ['Befund römisch 1994 unauffällig', 'Befund MCMXCIV unauffällig'],
    ['röhmisch 5', 'V'],
    ['römisch 9', 'IX'],
  ])('wandelt „%s“ in „%s“ um', (input, expected) => {
    expect(applyFormattingControlWords(input)).toBe(expected);
  });

  it('lässt Text ohne gültige Zahl unverändert', () => {
    expect(applyFormattingControlWords('römisch unauffällig')).toBe('römisch unauffällig');
    expect(applyFormattingControlWords('römisch 0')).toBe('römisch 0');
    expect(applyFormattingControlWords('römisch 4000')).toBe('römisch 4000');
  });

  it('ist über die Steuerwort-ID abschaltbar', () => {
    const disabled = new Set([ROMAN_COMMAND_ID]);
    expect(applyFormattingControlWords('röhmisch fünf', disabled)).toBe('röhmisch fünf');
  });
});

describe('Online-Pfad: römische Zahlen', () => {
  it('wendet den Befehl beim Anhängen einer Utterance an', () => {
    expect(applyOnlineUtteranceToText('Befund', 'röhmisch neun')).toBe('Befund IX');
    expect(applyOnlineUtteranceToText('Befund', 'römisch 5')).toBe('Befund V');
  });

  it('beachtet abgeschaltete Steuerwörter', () => {
    expect(
      applyOnlineUtteranceToText('Befund', 'röhmisch neun', undefined, new Set([ROMAN_COMMAND_ID])),
    ).toBe('Befund röhmisch neun');
  });
});

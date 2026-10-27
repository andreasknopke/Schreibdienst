import { readFileSync } from 'fs';
import { join } from 'path';
import { convertGermanNumbersToDigits } from '../lib/germanNumbers';
import { applyOnlineUtteranceToText } from '../lib/textFormatting';

const source = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

describe('convertGermanNumbersToDigits – Grundzahlen', () => {
  it.each([
    ['eins', '1'],
    ['zwei', '2'],
    ['sechs', '6'],
    ['zehn', '10'],
    ['elf', '11'],
    ['sechzehn', '16'],
    ['siebzehn', '17'],
    ['zwanzig', '20'],
    ['dreißig', '30'],
    ['einundzwanzig', '21'],
    ['zweiundzwanzig', '22'],
    ['neunundneunzig', '99'],
    ['einhundert', '100'],
    ['hundert', '100'],
    ['einhunderteins', '101'],
    ['einhundertdreiundzwanzig', '123'],
    ['fünfhundertachtundsiebzig', '578'],
    ['neunhundertneunundneunzig', '999'],
    ['eintausend', '1000'],
    ['zweitausend', '2000'],
    ['eintausendfünfhundert', '1500'],
    ['zweitausendfünfzehn', '2015'],
    ['eine Million', '1000000'],
    ['eine Million fünfhunderttausend', '1500000'],
    ['zwei Millionen dreihunderttausend', '2300000'],
    ['eine Milliarde', '1000000000'],
    ['null', '0'],
  ])('„%s“ → „%s“', (input, expected) => {
    expect(convertGermanNumbersToDigits(input)).toBe(expected);
  });
});

describe('convertGermanNumbersToDigits – Dezimalzahlen', () => {
  it('wandelt „Komma“ in ein Dezimalkomma um', () => {
    expect(convertGermanNumbersToDigits('zwei Komma fünf')).toBe('2,5');
    expect(convertGermanNumbersToDigits('null Komma fünf')).toBe('0,5');
    expect(convertGermanNumbersToDigits('ein Komma fünf')).toBe('1,5');
    expect(convertGermanNumbersToDigits('zwei Komma drei fünf')).toBe('2,35');
    expect(convertGermanNumbersToDigits('einhundert Komma zwei fünf')).toBe('100,25');
  });

  it('lässt ein „Komma“ ohne Zahl unangetastet', () => {
    expect(convertGermanNumbersToDigits('Komma')).toBe('Komma');
    expect(convertGermanNumbersToDigits('zwei Komma')).toBe('2 Komma');
  });
});

describe('convertGermanNumbersToDigits – medizinische Diktate', () => {
  it.each([
    ['zweiundzwanzig Milligramm', '22 Milligramm'],
    ['Fünfzig Prozent', '50 Prozent'],
    ['drei Tabletten täglich', '3 Tabletten täglich'],
    ['achtundzwanzig Grad', '28 Grad'],
    ['Cortison zwanzig Milligramm', 'Cortison 20 Milligramm'],
    ['einhundertzwanzig zu achtzig', '120 zu 80'],
    ['drei bis fünf Wochen', '3 bis 5 Wochen'],
    ['zwei von drei Patienten', '2 von 3 Patienten'],
    ['Regelrechte Transparenz der Lungen beidseits', 'Regelrechte Transparenz der Lungen beidseits'],
  ])('„%s“ → „%s“', (input, expected) => {
    expect(convertGermanNumbersToDigits(input)).toBe(expected);
  });

  it('erhält vorhandene Ziffern und Satzzeichen', () => {
    expect(convertGermanNumbersToDigits('Cortison 20 mg, drei Tabletten.')).toBe('Cortison 20 mg, 3 Tabletten.');
  });
});

describe('convertGermanNumbersToDigits – keine Fehlumwandlungen', () => {
  it.each([
    'Dreieck',
    'einseitig',
    'zweifelsfrei',
    'Erstbefund',
    'Zweimal täglich',
    'viermal täglich',
    'Fünfjahresüberleben',
    'Die ersten Lebensjahre',
    'Am dritten Tag',
    'ein Mann',
    'einer Fraktur',
    'eine unauffällige Darstellung',
  ])('lässt „%s“ unverändert', (input) => {
    expect(convertGermanNumbersToDigits(input)).toBe(input);
  });

  it('verträgt leere und buchstabenfreie Eingaben', () => {
    expect(convertGermanNumbersToDigits('')).toBe('');
    expect(convertGermanNumbersToDigits('123')).toBe('123');
    expect(convertGermanNumbersToDigits('.')).toBe('.');
  });
});

describe('Ziffernumwandlung im VAD-Chunk', () => {
  const handler = source.slice(
    source.indexOf('const handleVadUtterance = useCallback'),
    source.indexOf('// VAD Speech Start'),
  );

  it('wandelt nur bei Nutzern mit VOXTRAL_LOCAL_URL2 um', () => {
    expect(handler).toContain('if (useVoxtralUrl2) {');
    expect(handler).toContain('convertGermanNumbersToDigits(text)');
  });

  it('wandelt vor der Wörterbuch-Korrektur um', () => {
    const conversion = handler.indexOf('convertGermanNumbersToDigits');
    const dictionary = handler.indexOf('text = applyDictionaryToText(text)');
    expect(conversion).toBeGreaterThan(0);
    expect(dictionary).toBeGreaterThan(conversion);
  });
});

describe('Dezimalkomma über Chunk-Grenzen', () => {
  /** Simuliert den VAD-Pfad: Chunkweise Umwandlung und Commit. */
  function dictate(chunks: string[]): string {
    return chunks.reduce((text, chunk) => applyOnlineUtteranceToText(text, convertGermanNumbersToDigits(chunk)), '');
  }

  it('zieht Vorkomma- und Nachkommateil zusammen', () => {
    expect(dictate(['Der Wert beträgt achtzehn Komma', 'fünf'])).toBe('Der Wert beträgt 18,5');
  });

  it('zieht das Komma an die Vorkommazahl', () => {
    expect(dictate(['Der Wert beträgt achtzehn', 'Komma fünf'])).toBe('Der Wert beträgt 18,5');
  });

  it('setzt kein Leerzeichen nach dem Dezimalkomma', () => {
    expect(dictate(['achtzehn', 'Komma', 'fünf'])).toBe('18,5');
  });

  it('lässt ein Satzkomma vor einer Zahl getrennt', () => {
    expect(dictate(['Drei Tabletten Komma', '2 morgens'])).toBe('3 Tabletten, 2 morgens');
  });

  it('verändert vollständige Zahlen im selben Chunk nicht', () => {
    expect(dictate(['achtzehn Komma fünf'])).toBe('18,5');
  });
});

/**
 * Dezimalkomma darf an keiner Stelle der Kette ein Leerzeichen bekommen
 * („18,5“ statt „18, 5“ – VOXTRAL_LOCAL_URL2 schreibt Zahlen aus, die
 * Umwandlung erzeugt Dezimalkommas, die Chunk-Fugen zerschneiden können).
 *
 * Die Kette hat vier Stellen, die Text anfügen oder normalisieren:
 * `applyOnlineUtteranceToText` (Diktattext) → `getIncrementalTranscript`
 * (Delta) → `parseInlineFormattingText`/`normalizeInlineFormattingSpacing`
 * (Satzzeichen-Abstand) → `insertTextAtSelection` (Feld).
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { combineFormattedText, spaceAfterPunctuation } from '../lib/textFormatting';
import {
  appendVoiceBlock,
  getDefaultSelection,
  insertTextAtSelection,
  joinAtDecimalJunction,
} from '../lib/textInsertion';

const pageSource = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

describe('spaceAfterPunctuation', () => {
  it('setzt nach Satzzeichen ein Leerzeichen', () => {
    expect(spaceAfterPunctuation('Hallo,Welt. wie')).toBe('Hallo, Welt. wie');
  });

  it('lässt ein Dezimalkomma unangetastet', () => {
    expect(spaceAfterPunctuation('18,5 mg')).toBe('18,5 mg');
    expect(spaceAfterPunctuation('Der Wert ist 18,5')).toBe('Der Wert ist 18,5');
    expect(spaceAfterPunctuation('0,25 und 1,5')).toBe('0,25 und 1,5');
  });

  it('trennt ein Satzkomma weiterhin', () => {
    expect(spaceAfterPunctuation('Tabletten,2 morgens')).toBe('Tabletten, 2 morgens');
  });

  it('wird von normalizeInlineFormattingSpacing genutzt', () => {
    // Sonst fügt die Normalisierung in `parseInlineFormattingText` das
    // Leerzeichen wieder ein – genau der gemeldete Fehler.
    const start = pageSource.indexOf('function normalizeInlineFormattingSpacing');
    const end = pageSource.indexOf('function parseInlineFormattingText');
    const body = pageSource.slice(start, end);
    expect(body).toContain('spaceAfterPunctuation(');
    expect(body).not.toMatch(/\(\[,.;:!?\]\)\(/);
  });
});

describe('insertTextAtSelection – Dezimalkomma', () => {
  function writeField(current: string, delta: string): string {
    return insertTextAtSelection(current, delta, getDefaultSelection(current)).text;
  }

  it('hängt einen Nachkommateil ohne Trenner an', () => {
    expect(writeField('… wenn ich 18,', '5 diktiere')).toBe('… wenn ich 18,5 diktiere');
  });

  it('zieht ein führendes Dezimalkomma an die Zahl', () => {
    expect(writeField('Blutzucker 9', ',2 Millimol')).toBe('Blutzucker 9,2 Millimol');
    expect(writeField('Blutzucker 9', ', 2 Millimol')).toBe('Blutzucker 9,2 Millimol');
  });

  it('nimmt eine bereits normalisierte Zahl unverändert auf', () => {
    expect(writeField('… wenn ich', '18,5 diktiere')).toBe('… wenn ich 18,5 diktiere');
  });

  it('trennt ein Satzkomma vor einer Zahl weiterhin', () => {
    expect(writeField('Drei Tabletten,', '2 morgens')).toBe('Drei Tabletten, 2 morgens');
  });
});

describe('Weitere Fugen halten das Dezimalkomma zusammen', () => {
  it('combineFormattedText', () => {
    expect(combineFormattedText('… wenn ich 18,', '5 diktiere')).toBe('… wenn ich 18,5 diktiere');
    expect(combineFormattedText('Blutzucker 9', ', 2 Millimol')).toBe('Blutzucker 9,2 Millimol');
    expect(combineFormattedText('Drei Tabletten,', '2 morgens')).toBe('Drei Tabletten, 2 morgens');
  });

  it('appendVoiceBlock', () => {
    expect(appendVoiceBlock('Befund 18,', '5 mg')).toBe('Befund 18,5 mg');
    expect(appendVoiceBlock('Befund', 'neu')).toBe('Befund neu');
  });

  it('joinAtDecimalJunction meldet nur echte Dezimalkomma-Fugen', () => {
    expect(joinAtDecimalJunction('18,', '5')).toBe('18,5');
    expect(joinAtDecimalJunction('18', ', 5')).toBe('18,5');
    expect(joinAtDecimalJunction('Tabletten,', '2')).toBeNull();
    expect(joinAtDecimalJunction('Hallo', 'Welt')).toBeNull();
  });
});

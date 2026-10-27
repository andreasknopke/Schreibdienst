/**
 * Tests für textInsertion — Einfüge-Logik und Stale-Check-Invariante.
 */
import {
  appendVoiceBlock,
  getDefaultSelection,
  insertTextAtSelection,
  isInsertionSelectionStale,
} from '@/lib/textInsertion';

describe('isInsertionSelectionStale', () => {
  it('ist nicht stale, wenn keine Länge gespeichert wurde', () => {
    expect(isInsertionSelectionStale(undefined, 'abc')).toBe(false);
  });

  it('ist nicht stale, wenn die Länge unverändert ist', () => {
    expect(isInsertionSelectionStale(3, 'abc')).toBe(false);
  });

  it('ist stale, wenn sich die Textlänge geändert hat (Vollersetzung/Alias)', () => {
    expect(isInsertionSelectionStale(3, 'längerer Text')).toBe(true);
    expect(isInsertionSelectionStale(5, 'kurz')).toBe(true);
  });
});

describe('getDefaultSelection', () => {
  it('setzt den Caret ans Textende', () => {
    expect(getDefaultSelection('hallo')).toEqual({ start: 5, end: 5, direction: 'none' });
  });
});

describe('insertTextAtSelection', () => {
  it('hängt ohne Selection ans Ende an (mit Trenn-Leerzeichen)', () => {
    const r = insertTextAtSelection('Hallo', 'Welt');
    expect(r.text).toBe('Hallo Welt');
    expect(r.selection).toEqual({ start: 10, end: 10, direction: 'none' });
    expect(r.insertedStart).toBe(6);
    expect(r.insertedEnd).toBe(10);
  });

  it('fügt an einer gegebenen Position ein', () => {
    const r = insertTextAtSelection('ab cd', 'X', { start: 2, end: 2, direction: 'none' });
    // 'ab' + ' ' + 'X' + ' cd' → 'ab X cd'
    expect(r.text).toBe('ab X cd');
  });

  it('ersetzt eine Auswahl', () => {
    const r = insertTextAtSelection('Hallo Welt', 'Du', { start: 0, end: 5, direction: 'none' });
    // 'Du' + ' Welt' (Suffix-Separator wegen fehlendem Space? after=' Welt' beginnt mit Space)
    expect(r.text).toBe('Du Welt');
  });

  it('setzt keinen Separator vor Satzzeichen', () => {
    // after beginnt mit '.' → kein Suffix-Space
    const r = insertTextAtSelection('abc', 'def', { start: 3, end: 3, direction: 'none' });
    // 'abc' + ' ' + 'def' → kein weiteres Space, after='' → kein Suffix
    expect(r.text).toBe('abc def');
  });

  it('entfernt führende horizontale Leerzeichen, bewahrt Zeilenumbrüche', () => {
    const r = insertTextAtSelection('A', '  \nB');
    // '  \nB' → '\nB' (führende Spaces weg); kein Separator-Space vor '\n'
    expect(r.text).toBe('A\nB');
  });

  it('leere Eingabe ändert den Text nicht', () => {
    const r = insertTextAtSelection('abc', '   ');
    expect(r.text).toBe('abc');
    expect(r.selection).toEqual({ start: 3, end: 3, direction: 'none' });
  });
});

describe('insertTextAtSelection – Dezimalkomma an der Fuge', () => {
  /** Simuliert den VAD-Pfad: Chunkweises Anhängen über die Einfüge-Logik. */
  function dictate(chunks: string[]): string {
    return chunks.reduce(
      (text, chunk) => insertTextAtSelection(text, chunk, getDefaultSelection(text)).text,
      '',
    );
  }

  it('setzt kein Leerzeichen zwischen Vorkomma- und Nachkommateil', () => {
    expect(dictate(['… wenn ich 18,', '5 diktiere'])).toBe('… wenn ich 18,5 diktiere');
  });

  it('zieht einen Nachkommateil im eigenen Chunk an die Zahl', () => {
    expect(dictate(['Blutzucker 9', ',2 Millimol'])).toBe('Blutzucker 9,2 Millimol');
  });

  it('lässt ein Satzkomma vor einer Zahl getrennt', () => {
    expect(dictate(['Drei Tabletten,', '2 morgens'])).toBe('Drei Tabletten, 2 morgens');
  });

  it('setzt vor führenden Satzzeichen keinen Trenner', () => {
    expect(dictate(['Hallo', ', Welt'])).toBe('Hallo, Welt');
  });

  it('behält den Trenner zwischen Wörtern bei', () => {
    expect(dictate(['Hallo', 'Welt'])).toBe('Hallo Welt');
  });
});

describe('appendVoiceBlock – Dezimalkomma an der Fuge', () => {
  it('setzt keinen Trenner zwischen Vorkomma- und Nachkommateil', () => {
    expect(appendVoiceBlock('… wenn ich 18,', '5 diktiere')).toBe('… wenn ich 18,5 diktiere');
    expect(appendVoiceBlock('Blutzucker 9', ',2 Millimol')).toBe('Blutzucker 9,2 Millimol');
  });

  it('setzt den Trenner vor einer neuen Zahl nach einem Satzkomma', () => {
    expect(appendVoiceBlock('Drei Tabletten,', '2 morgens')).toBe('Drei Tabletten, 2 morgens');
  });

  it('setzt weiterhin einen Trenner zwischen Wörtern', () => {
    expect(appendVoiceBlock('Hallo', 'Welt')).toBe('Hallo Welt');
  });

  it('hängt einen mit Umbruch beginnenden Baustein ohne Trenner an', () => {
    expect(appendVoiceBlock('Befund', '\nZeile')).toBe('Befund\nZeile');
  });
});

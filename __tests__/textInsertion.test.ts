/**
 * Tests für textInsertion — Einfüge-Logik und Stale-Check-Invariante.
 */
import {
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

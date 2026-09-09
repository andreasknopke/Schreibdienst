/**
 * Tests für abbreviationGuard — deterministische, modellunabhängige
 * Durchsetzung der Abkürzungen nach dem LLM.
 */
import { enforceAbbreviations, getSpokenForms } from '@/lib/abbreviationGuard';

describe('getSpokenForms', () => {
  it('entfernt Klammer-Kommentare und das Kürzel selbst', () => {
    expect(getSpokenForms({ commands: ['li.', 'links (Seitenangabe)'], replacement: 'li.' })).toEqual(['links']);
  });

  it('behält mehrere gesprochene Formen', () => {
    expect(getSpokenForms({ commands: ['bds.', 'bilateral', 'beidseits'], replacement: 'bds.' })).toEqual([
      'bilateral',
      'beidseits',
    ]);
  });
});

describe('enforceAbbreviations – AKTIV (Kürzel erhalten)', () => {
  it('macht ausgeschriebene aktive Abkürzung rückgängig (links → li.)', () => {
    const r = enforceAbbreviations('Befund li. Fuß', 'Befund links Fuß');
    expect(r.text).toBe('Befund li. Fuß');
    expect(r.restoredAbbreviations).toBe(1);
  });

  it('greift NICHT, wenn das Kürzel im Input nicht vorkam (kurze Kürzel wie m)', () => {
    // Input enthält kein eigenständiges "m" → Guard darf "Meter" nicht zu "m" machen.
    const r = enforceAbbreviations('Das ist ein Test.', 'Die Länge beträgt 5 Meter.');
    expect(r.text).toBe('Die Länge beträgt 5 Meter.');
    expect(r.restoredAbbreviations).toBe(0);
  });

  it('greift nur bei verankertem Kürzel, auch wenn gesprochene Form im Output steht', () => {
    const r = enforceAbbreviations('Die Strecke ist 5 m lang.', 'Die Strecke ist 5 Meter lang.');
    expect(r.text).toBe('Die Strecke ist 5 m lang.');
  });

  it('unterstützt Symbol-Kürzel (Prozent → %)', () => {
    const r = enforceAbbreviations('Wert 50 %', 'Wert 50 Prozent');
    expect(r.text).toBe('Wert 50 %');
  });

  it('unterstützt Symbol-Kürzel (°C)', () => {
    const r = enforceAbbreviations('Temperatur 37 °C', 'Temperatur 37 Grad Celsius');
    expect(r.text).toBe('Temperatur 37 °C');
  });

  it('respektiert den Negativ-Lookahead (re. vs rechtes Auge)', () => {
    const r = enforceAbbreviations('Befund re. Seite', 'Befund rechts Seite');
    expect(r.text).toBe('Befund re. Seite');
  });
});

describe('enforceAbbreviations – DEAKTIVIERT (gesprochene Form erhalten)', () => {
  it('macht Abkürzung rückgängig, wenn Eintrag deaktiviert ist (li. → links)', () => {
    const r = enforceAbbreviations('Befund links Fuß', 'Befund li. Fuß', new Set(['li.']));
    expect(r.text).toBe('Befund links Fuß');
    expect(r.restoredSpokenForms).toBe(1);
  });

  it('greift NICHT, wenn die gesprochene Form im Input fehlte', () => {
    const r = enforceAbbreviations('Befund li. Fuß', 'Befund li. Fuß', new Set(['li.']));
    expect(r.text).toBe('Befund li. Fuß');
    expect(r.restoredSpokenForms).toBe(0);
  });

  it('unterstützt Mehrfach-Kommandos (ohne Befund)', () => {
    const r = enforceAbbreviations('Status ohne Befund', 'Status o.B.', new Set(['o.B.']));
    expect(r.text).toBe('Status ohne Befund');
  });
});

describe('enforceAbbreviations – Randfälle', () => {
  it('ändert nichts bei identischem Input/Output', () => {
    const r = enforceAbbreviations('text', 'text');
    expect(r.text).toBe('text');
    expect(r.restoredAbbreviations).toBe(0);
    expect(r.restoredSpokenForms).toBe(0);
  });

  it('ändert nichts bei leerem Text', () => {
    expect(enforceAbbreviations('', '').text).toBe('');
    expect(enforceAbbreviations('abc', '').text).toBe('');
  });

  it('wendet benutzerdefinierte Ersetzungen an', () => {
    const r = enforceAbbreviations('Wert 50 %', 'Wert 50 Prozent', undefined, { '%': 'vH' });
    expect(r.text).toBe('Wert 50 vH');
  });

  it('erkennt Custom-Form auch als Anker im Input', () => {
    const r = enforceAbbreviations('Wert 50 vH', 'Wert 50 Prozent', undefined, { '%': 'vH' });
    expect(r.text).toBe('Wert 50 vH');
  });
});

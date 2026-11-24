/**
 * Tests für das Parsen der ICD-10-Vorschläge.
 *
 * Das Modell liefert nicht zuverlässig reines JSON. Die Tests fixieren die
 * Fallbacks, damit die Route bei Format-Ausreißern nicht stillschweigend eine
 * leere Liste zeigt.
 */
import {
  normalizeIcd10Suggestions,
  parseIcd10Suggestions,
} from '@/lib/icd10Suggestions';

describe('parseIcd10Suggestions', () => {
  it('liest reines JSON mit suggestions', () => {
    const raw =
      '{"suggestions":[{"code":"I10","label":"Essentielle Hypertonie","reason":"Blutdruck 160/95"}]}';

    expect(parseIcd10Suggestions(raw)).toEqual([
      { code: 'I10', label: 'Essentielle Hypertonie', reason: 'Blutdruck 160/95' },
    ]);
  });

  it('ignoriert Codeblock-Fences und Einleitungen', () => {
    const raw = [
      'Hier sind die Codes:',
      '```json',
      '{"suggestions":[{"code":"e11.9","label":"Diabetes mellitus"}]}',
      '```',
    ].join('\n');

    expect(parseIcd10Suggestions(raw)).toEqual([
      { code: 'E11.9', label: 'Diabetes mellitus' },
    ]);
  });

  it('akzeptiert ein nacktes JSON-Array', () => {
    const raw = '[{"code":"M54.5","label":"Kreuzschmerz"}]';

    expect(parseIcd10Suggestions(raw)).toEqual([
      { code: 'M54.5', label: 'Kreuzschmerz' },
    ]);
  });

  it('sammelt einzelne Objekte aus einem beschädigten Array', () => {
    const raw =
      'Ergebnis: [{"code":"J45.0","label":"Asthma"}, kaputte Stelle, {"code":"R50.9","label":"Fieber"}]';

    expect(parseIcd10Suggestions(raw).map((s) => s.code)).toEqual(['J45.0', 'R50.9']);
  });

  it('fällt auf das Zeilenformat zurück', () => {
    const raw = [
      '- I10 – Essentielle Hypertonie',
      '- E11.9 - Diabetes mellitus ohne Komplikationen',
    ].join('\n');

    expect(parseIcd10Suggestions(raw)).toEqual([
      { code: 'I10', label: 'Essentielle Hypertonie' },
      { code: 'E11.9', label: 'Diabetes mellitus ohne Komplikationen' },
    ]);
  });

  it('unterstützt deutsche Schlüssel', () => {
    const raw =
      '{"suggestions":[{"code":"N18.3","bezeichnung":"Chronische Nierenkrankheit","begruendung":"Kreatinin erhoeht"}]}';

    expect(parseIcd10Suggestions(raw)).toEqual([
      { code: 'N18.3', label: 'Chronische Nierenkrankheit', reason: 'Kreatinin erhoeht' },
    ]);
  });

  it('verwirft Einträge ohne gültigen Code', () => {
    const raw =
      '{"suggestions":[{"code":"Hypertonie","label":"kein Code"},{"code":"I10","label":"Hypertonie"}]}';

    expect(parseIcd10Suggestions(raw)).toEqual([{ code: 'I10', label: 'Hypertonie' }]);
  });

  it('liefert eine leere Liste bei leerer Antwort', () => {
    expect(parseIcd10Suggestions('')).toEqual([]);
    expect(parseIcd10Suggestions('   \n  ')).toEqual([]);
  });
});

describe('normalizeIcd10Suggestions', () => {
  it('entfernt doppelte Codes und behält den ersten Treffer', () => {
    const result = normalizeIcd10Suggestions([
      { code: 'I10', label: 'Erster' },
      { code: 'i10', label: 'Zweiter' },
      { code: 'E11.9', label: 'Diabetes' },
    ]);

    expect(result).toEqual([
      { code: 'I10', label: 'Erster' },
      { code: 'E11.9', label: 'Diabetes' },
    ]);
  });
});

/**
 * Tests für `lib/adaptTextGuard` – die Absicherung des Ergebnisses von
 * `/api/templates/adapt`.
 *
 * Regression: Eine am Token-Limit abgeschnittene LLM-Antwort wurde früher als
 * Rohtext ins Diktatfeld geschrieben. Dort stand dann die JSON-Hülle, und `\n`
 * erschien als zwei sichtbare Zeichen statt als Zeilenumbruch.
 */
import {
  parseAdaptResult,
  salvageAdaptedText,
  unescapeJsonString,
  looksLikeRawJson,
  stripCorruptedTemplateEchoes,
} from '@/lib/adaptTextGuard';

describe('parseAdaptResult', () => {
  it('liest gültiges JSON', () => {
    const out = parseAdaptResult('{"adaptedText":"Zeile 1\\nZeile 2","unusedText":"Rest"}');
    expect(out).toEqual({ adaptedText: 'Zeile 1\nZeile 2', unusedText: 'Rest' });
  });

  it('liest JSON in einem Markdown-Codezaun', () => {
    const out = parseAdaptResult('```json\n{"adaptedText":"Befund","unusedText":""}\n```');
    expect(out).toEqual({ adaptedText: 'Befund', unusedText: '' });
  });

  it('liest JSON mit umgebendem Text', () => {
    const out = parseAdaptResult('Hier das Ergebnis: {"adaptedText":"Befund"} fertig.');
    expect(out).toEqual({ adaptedText: 'Befund', unusedText: '' });
  });

  it('setzt unusedText auf leer, wenn es fehlt', () => {
    expect(parseAdaptResult('{"adaptedText":"Befund"}')).toEqual({ adaptedText: 'Befund', unusedText: '' });
  });

  it('rettet adaptedText aus abgeschnittenem JSON (echte Umbrüche statt "\\n")', () => {
    // Abbruch mitten im Objekt: kein schließendes } und kein schließendes "
    const truncated = '{"adaptedText":"Zeile 1\\nZeile 2\\nZeile 3';
    const out = parseAdaptResult(truncated);
    expect(out).not.toBeNull();
    expect(out!.adaptedText).toBe('Zeile 1\nZeile 2\nZeile 3');
    expect(out!.adaptedText).not.toContain('\\n');
    expect(out!.unusedText).toBe('');
  });

  it('liefert null, wenn gar kein adaptedText enthalten ist', () => {
    expect(parseAdaptResult('Ich kann das leider nicht bearbeiten.')).toBeNull();
    expect(parseAdaptResult('')).toBeNull();
  });
});

describe('salvageAdaptedText', () => {
  it('löst Standard-Escapes auf', () => {
    expect(salvageAdaptedText('{"adaptedText":"a\\nb\\tc\\"d"}')).toBe('a\nb\tc"d');
  });

  it('löst Unicode-Escapes auf', () => {
    expect(salvageAdaptedText('{"adaptedText":"Gr\\u00f6\\u00dfe"}')).toBe('Größe');
  });

  it('liefert null ohne Treffer', () => {
    expect(salvageAdaptedText('kein json')).toBeNull();
  });
});

describe('unescapeJsonString', () => {
  it('fällt bei kaputtem Input auf manuelles Entescapen zurück', () => {
    // Endet auf einzelne Backslash-Escape-Kante → JSON.parse scheitert.
    expect(unescapeJsonString('a\\nb\\')).toBe('a\nb\\');
  });
});

describe('looksLikeRawJson', () => {
  it('erkennt Markdown-Codezaun', () => {
    expect(looksLikeRawJson('```json\n{"adaptedText":"x"}')).toBe(true);
  });

  it('erkennt JSON-Hülle', () => {
    expect(looksLikeRawJson('{"adaptedText":"x",...')).toBe(true);
  });

  it('erkennt sichtbare Escape-Sequenzen zusammen mit JSON-Resten', () => {
    expect(looksLikeRawJson('Herzkatheter\\n{"unusedText":"..."}')).toBe(true);
  });

  it('lässt normalen Befundtext durch', () => {
    expect(looksLikeRawJson('Herzkatheter-Befund\nDatum: 28.09.2026')).toBe(false);
    expect(looksLikeRawJson('Untersucher: Chefarzt Dr. med. R. Kaiser')).toBe(false);
    expect(looksLikeRawJson('')).toBe(false);
  });
});

describe('stripCorruptedTemplateEchoes', () => {
  const wirbelsaeule = 'Schober: (Schober) cm\nOtt: (Ott) cm';

  it('entfernt das verhörte Wort direkt neben dem Wort der Vorlage', () => {
    // Regression: Das LLM schrieb „Schober:Schuber 5 cm“ statt „Schober: 5 cm“.
    expect(stripCorruptedTemplateEchoes(wirbelsaeule, 'Schober:Schuber 5 cm\nOtt: Ort 10 cm')).toBe(
      'Schober: 5 cm\nOtt: 10 cm',
    );
  });

  it('lässt korrekte Ausgaben unverändert', () => {
    expect(stripCorruptedTemplateEchoes(wirbelsaeule, 'Schober: 5 cm\nOtt: 10 cm')).toBe(
      'Schober: 5 cm\nOtt: 10 cm',
    );
  });

  it('behält echte Ergänzungen, die nicht neben ihrem Doppelgänger stehen', () => {
    const template = 'Befund: unauffällig';
    expect(stripCorruptedTemplateEchoes(template, 'Befund: unauffällig, Befunde des Vorbefunds bekannt')).toBe(
      'Befund: unauffällig, Befunde des Vorbefunds bekannt',
    );
    expect(stripCorruptedTemplateEchoes(template, 'Thorax: Befund unauffällig, Kontrastmittel gegeben')).toBe(
      'Thorax: Befund unauffällig, Kontrastmittel gegeben',
    );
  });

  it('rührt fremde Wörter ohne Vorlagenbezug nicht an', () => {
    const template = 'Puls: 72/min';
    expect(stripCorruptedTemplateEchoes(template, 'Puls: 88/min, Patient stabil')).toBe(
      'Puls: 88/min, Patient stabil',
    );
  });
});

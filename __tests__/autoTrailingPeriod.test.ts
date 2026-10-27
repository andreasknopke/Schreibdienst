/**
 * Beim wortweisen Diktat über den zweiten Voxtral-Endpoint
 * (`VOXTRAL_LOCAL_URL2`) beendet die Engine jeden Chunk mit einem Satzpunkt.
 * Der Punkt wird für diese Nutzer entfernt, damit nicht nach jedem Chunk ein
 * Satz endet. Explizit diktierte Satzzeichen bleiben erhalten.
 *
 * `app/page.tsx` lässt sich nicht isoliert rendern; die Verdrahtung wird wie in
 * `activeTemplateOptionalSentences.test.ts` am Quelltext geprüft.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { applyOnlineUtteranceToText, stripAutoTrailingPeriod } from '@/lib/textFormatting';

const source = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

describe('stripAutoTrailingPeriod', () => {
  it('entfernt den automatischen Satzpunkt am Chunk-Ende', () => {
    expect(stripAutoTrailingPeriod('Der Patient klagt über Schmerzen.')).toBe(
      'Der Patient klagt über Schmerzen',
    );
  });

  it('entfernt auch mehrere Satzpunkte', () => {
    expect(stripAutoTrailingPeriod('Befund unauffällig...')).toBe('Befund unauffällig');
  });

  it('lässt Text ohne Satzpunkt unverändert', () => {
    expect(stripAutoTrailingPeriod('Befund unauffällig')).toBe('Befund unauffällig');
  });

  it('lässt Frage- und Ausrufezeichen stehen', () => {
    expect(stripAutoTrailingPeriod('Seit wann?')).toBe('Seit wann?');
    expect(stripAutoTrailingPeriod('Sehr gut!')).toBe('Sehr gut!');
    expect(stripAutoTrailingPeriod('Und dann…')).toBe('Und dann…');
  });

  it('lässt explizit diktiertes „Punkt“ bzw. „Satzende“ stehen', () => {
    expect(stripAutoTrailingPeriod('Der Befund ist unauffällig Punkt.')).toBe(
      'Der Befund ist unauffällig Punkt.',
    );
    expect(stripAutoTrailingPeriod('Ende der Untersuchung Satzende.')).toBe(
      'Ende der Untersuchung Satzende.',
    );
  });

  it('lässt einen Chunk stehen, der nur aus Satzzeichen besteht', () => {
    // Die Engine schreibt das diktierte „Punkt“ selbst als Satzzeichen. Ein
    // Chunk ohne ein einziges Wort ist deshalb nie ein automatisches
    // Satzende – sonst verschluckt der Strip den diktierten Punkt.
    expect(stripAutoTrailingPeriod('.')).toBe('.');
    expect(stripAutoTrailingPeriod('. ')).toBe('. ');
    expect(stripAutoTrailingPeriod('…')).toBe('…');
  });

  it('entfernt keinen Punkt mitten im Text', () => {
    expect(stripAutoTrailingPeriod('Befund: unauffällig. Labor folgt')).toBe(
      'Befund: unauffällig. Labor folgt',
    );
  });

  it('lässt Abkürzungspunkte stehen', () => {
    expect(stripAutoTrailingPeriod('z.B.')).toBe('z.B.');
    expect(stripAutoTrailingPeriod('Therapie wie z.B.')).toBe('Therapie wie z.B.');
    expect(stripAutoTrailingPeriod('Labor bei Dr.')).toBe('Labor bei Dr.');
    expect(stripAutoTrailingPeriod('Dosis bzw.')).toBe('Dosis bzw.');
  });

  it('kommt mit leerem Text zurecht', () => {
    expect(stripAutoTrailingPeriod('')).toBe('');
  });

  it('erhält den diktierten Punkt bis in den fertigen Text', () => {
    // Der Chunk, den die Engine für das gesprochene „Punkt“ liefert, besteht
    // nur aus dem Satzzeichen. Nach dem Strip muss daraus im Commit weiterhin
    // ein Punkt werden.
    const committed = applyOnlineUtteranceToText(
      'Der Befund ist unauffällig',
      stripAutoTrailingPeriod('.'),
    );
    expect(committed).toBe('Der Befund ist unauffällig.');
  });
});

describe('Doppelte Satzzeichen am Chunk-Übergang', () => {
  // Die Engine liefert das Satzende zweimal: am Text-Chunk („… beidseits Punkt.“)
  // und als eigenen Chunk für die Pause danach („.“). Daraus wurde
  // „beidseits. .“ – sichtbar in der Ziel-App auch mit Leerzeichen dazwischen,
  // weil jeder Chunk einzeln injiziert wird.
  const base = 'Regelrechte Transparenz der Lungen beidseits.';

  it('hängt einen reinen Satzzeichen-Chunk nicht an einen vorhandenen Punkt', () => {
    expect(applyOnlineUtteranceToText(base, '.')).toBe(base);
    expect(applyOnlineUtteranceToText(base, ' . ')).toBe(base);
    expect(applyOnlineUtteranceToText(`${base} `, '.')).toBe(base);
  });

  it('verdoppelt auch einen diktierten Punkt nicht', () => {
    expect(applyOnlineUtteranceToText(base, 'Punkt')).toBe(base);
    expect(applyOnlineUtteranceToText(base, 'Punkt.')).toBe(base);
  });

  it('verdoppelt ein Komma nicht', () => {
    expect(applyOnlineUtteranceToText('Befund,', ',')).toBe('Befund,');
  });

  it('setzt den Punkt weiterhin, wenn noch keiner steht', () => {
    expect(applyOnlineUtteranceToText('Regelrechte Transparenz', '.')).toBe(
      'Regelrechte Transparenz.',
    );
    expect(applyOnlineUtteranceToText('Regelrechte Transparenz', 'Punkt.')).toBe(
      'Regelrechte Transparenz.',
    );
  });

  it('hängt ein anderes Satzzeichen weiterhin an', () => {
    expect(applyOnlineUtteranceToText('Seit wann', '?')).toBe('Seit wann?');
    expect(applyOnlineUtteranceToText(base, ',')).toBe(`${base},`);
  });
});

describe('Automatischer Satzpunkt im VAD-Chunk', () => {
  const handler = source.slice(
    source.indexOf('const handleVadUtterance = useCallback'),
    source.indexOf('// VAD Speech Start'),
  );

  it('entfernt den Punkt nur bei Nutzern mit VOXTRAL_LOCAL_URL2', () => {
    expect(handler).toContain('if (useVoxtralUrl2) {');
    expect(handler).toContain('stripAutoTrailingPeriod(text)');
  });

  it('entfernt den Punkt vor der Wörterbuch-Korrektur', () => {
    // Sonst würde die Korrektur den Satzpunkt über `fixConcatenatedPunkt`
    // erneut erzeugen („Befundpunkt.“ → „Befund.“).
    const strip = handler.indexOf('stripAutoTrailingPeriod');
    const dictionary = handler.indexOf('text = applyDictionaryToText(text)');
    expect(strip).toBeGreaterThan(0);
    expect(dictionary).toBeGreaterThan(strip);
  });

  it('hat das Flag in den Abhängigkeiten des Handlers', () => {
    const deps = handler.match(/\}, \[([^\]]*)\]\);/);
    expect(deps?.[1]).toContain('useVoxtralUrl2');
  });
});

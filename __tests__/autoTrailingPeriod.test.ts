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
import { stripAutoTrailingPeriod } from '@/lib/textFormatting';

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

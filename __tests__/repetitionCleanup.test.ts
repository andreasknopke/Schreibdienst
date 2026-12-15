/**
 * Tests: Bereinigung von STT-Wortschleifen.
 */

import { collapseRepeatedWordLoops } from '@/lib/repetitionCleanup';

describe('collapseRepeatedWordLoops', () => {
  it('zieht eine Endlosschleife innerhalb eines Tokens zusammen', () => {
    const loop = 'Verlaufs'.repeat(15) + 'system';
    const input = `Darunter Verlauf. Stationäre Aufnahme erfolgte zur CT-morphologischen ${loop}. Kontrolle`;
    expect(collapseRepeatedWordLoops(input)).toBe(
      'Darunter Verlauf. Stationäre Aufnahme erfolgte zur CT-morphologischen Verlaufssystem. Kontrolle'
    );
  });

  it('zieht leerzeichengetrennte Wortwiederholungen zusammen', () => {
    expect(collapseRepeatedWordLoops('Darunter Verlauf Verlauf Verlauf. Kontrolle')).toBe(
      'Darunter Verlauf. Kontrolle'
    );
  });

  it('zieht wiederholte Wortgruppen zusammen', () => {
    expect(
      collapseRepeatedWordLoops('CT zur Kontrolle zur Kontrolle zur Kontrolle des Befunds')
    ).toBe('CT zur Kontrolle des Befunds');
  });

  it('lässt normalen Text mit Doppelbuchstaben unverändert', () => {
    const input = 'Der Patient hat eine Kommission mit Doppelbuchstaben und Pankreatitis.';
    expect(collapseRepeatedWordLoops(input)).toBe(input);
  });

  it('lässt zweifache Wiederholungen unverändert', () => {
    expect(collapseRepeatedWordLoops('Das ist sehr sehr gut.')).toBe('Das ist sehr sehr gut.');
  });

  it('lässt leeren Text unverändert', () => {
    expect(collapseRepeatedWordLoops('')).toBe('');
  });
});

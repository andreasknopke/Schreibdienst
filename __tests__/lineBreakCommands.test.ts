/**
 * Tests für die Zeilenbefehle im Diktat.
 *
 * Regression: „neue Zeilen“ und „9 Zeilen“ wurden nicht als Befehl erkannt
 * (nur der Singular „neue Zeile“). Der Text landete als Fließtext im Diktat und
 * wurde bei der Baustein-Anpassung als sinnlose „Änderung“ ans LLM geschickt.
 */
import { applyFormattingControlWords, applyOnlineUtteranceToText } from '@/lib/textFormatting';

describe('Online-Pfad: Zeilenbefehle', () => {
  it('erkennt den Singular (unverändert)', () => {
    expect(applyOnlineUtteranceToText('Befund', 'neue Zeile')).toBe('Befund\n');
  });

  it('erkennt den Plural „neue Zeilen“', () => {
    expect(applyOnlineUtteranceToText('Befund', 'neue Zeilen.')).toBe('Befund\n');
  });

  it('erkennt den Plural „nächste Zeilen“', () => {
    expect(applyOnlineUtteranceToText('Befund', 'nächste Zeilen')).toBe('Befund\n');
  });

  it('setzt „9 Zeilen“ in neun Zeilenumbrüche um', () => {
    expect(applyOnlineUtteranceToText('Befund', '9 Zeilen')).toBe(`Befund${'\n'.repeat(9)}`);
  });

  it('lässt gewöhnlichen Text unberührt', () => {
    expect(applyOnlineUtteranceToText('Befund', 'unauffällige Darstellung')).toBe(
      'Befund unauffällige Darstellung',
    );
  });

  // Regression: Beginnt das Diktat direkt mit "neue Zeile"/"neuer Absatz" (noch
  // kein Text davor), bestand das Ergebnis nur aus Zeilenumbrüchen. Ein Trim-Check
  // an der Commit-Stelle (app/page.tsx) wertete das als "nichts gesagt" und verwarf
  // den Umbruch komplett – der Befehl wirkte wie ignoriert.
  it('führt "neue Zeile" auch ohne vorherigen Text aus', () => {
    expect(applyOnlineUtteranceToText('', 'neue Zeile')).toBe('\n');
  });

  it('führt "neuer Absatz" auch ohne vorherigen Text aus', () => {
    expect(applyOnlineUtteranceToText('', 'neuer Absatz')).toBe('\n\n');
  });

  it('setzt "3 Zeilen" auch ohne vorherigen Text korrekt um (keine Verdopplung)', () => {
    expect(applyOnlineUtteranceToText('', '3 Zeilen')).toBe('\n\n\n');
  });

  it('setzt "darunter einrücken" in neue Zeile mit Einzug um', () => {
    expect(applyOnlineUtteranceToText('Befund', 'darunter einrücken Kontrolle')).toBe('Befund\nKontrolle');
    expect(applyFormattingControlWords('Befund darunter einrücken Kontrolle')).toBe('Befund\n Kontrolle');
  });

  it('erkennt die Fehlerkennung "darunter ein Rücken"', () => {
    expect(applyOnlineUtteranceToText('Befund', 'darunter ein Rücken Kontrolle')).toBe('Befund\nKontrolle');
    expect(applyFormattingControlWords('Befund darunter ein Rücken Kontrolle')).toBe('Befund\n Kontrolle');
  });
});

describe('Batch-Pfad: Zeilenbefehle', () => {
  it('erkennt den Plural „neue Zeilen“', () => {
    expect(applyFormattingControlWords('Befund neue Zeilen')).toBe('Befund\n');
  });

  it('setzt „3 Zeilen“ in drei Zeilenumbrüche um', () => {
    expect(applyFormattingControlWords('Befund 3 Zeilen')).toBe(`Befund${'\n'.repeat(3)}`);
  });

  it('kappt übertriebene Zeilenangaben bei 20', () => {
    expect(applyFormattingControlWords('Befund 99 Zeilen')).toBe(`Befund${'\n'.repeat(20)}`);
  });

  it('behandelt „100 Zeilen“ nicht als Befehl (nur 1–2 Ziffern)', () => {
    expect(applyFormattingControlWords('Befund 100 Zeilen')).toBe('Befund 100 Zeilen');
  });
});

/**
 * Beim wortweisen Diktat über den zweiten Voxtral-Endpoint
 * (`VOXTRAL_LOCAL_URL2`) beendet die Engine jeden Chunk mit einem Satzpunkt.
 * Der Punkt wird für diese Nutzer entfernt, damit nicht nach jedem Chunk ein
 * Satz endet. Explizit diktierte Satzzeichen bleiben erhalten.
 *
 * Der Strip läuft serverseitig in `app/api/transcribe/route.ts`, weil dort die
 * genutzte Engine autoritativ bekannt ist (Routing-Entscheidung). Eine
 * clientseitige Kopie des Flags konnte davon abweichen, wodurch Punkte
 * überlebten. Die Verdrahtung wird am Quelltext der Route geprüft.
 *
 * Zusätzlich: Endet die vorige Äußerung mit einem Komma, ersetzt der
 * diktierte Punkt das Komma („Satz," + „Punkt" → „Satz.").
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  applyOnlineDictationControlWords,
  applyOnlineUtteranceToText,
  fixConcatenatedPunkt,
  stripAutoTrailingPeriod,
} from '@/lib/textFormatting';

const source = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
const transcribeRoute = readFileSync(
  join(__dirname, '../app/api/transcribe/route.ts'),
  'utf-8',
);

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

describe('Komma vor einem gesetzten Punkt', () => {
  // Die vorige Äußerung endet mit einem Komma (die Engine setzt es an der
  // Chunk-Grenze), die nächste ist das diktierte „Punkt". Daraus wurde
  // „Satz,." – der Punkt ersetzt das Komma.
  it('ersetzt ein nachlaufendes Komma durch den diktierten Punkt', () => {
    expect(applyOnlineUtteranceToText('Ich diktiere jetzt einen Satz,', 'Punkt')).toBe(
      'Ich diktiere jetzt einen Satz.',
    );
    expect(applyOnlineUtteranceToText('Ich diktiere jetzt einen Satz,', 'Punkt.')).toBe(
      'Ich diktiere jetzt einen Satz.',
    );
    expect(applyOnlineUtteranceToText('Ich diktiere jetzt einen Satz,', '.')).toBe(
      'Ich diktiere jetzt einen Satz.',
    );
    expect(applyOnlineUtteranceToText('Ich diktiere jetzt einen Satz,', ' . ')).toBe(
      'Ich diktiere jetzt einen Satz.',
    );
  });

  it('räumt ein bereits entstandenes „,." auf', () => {
    expect(applyOnlineUtteranceToText('', 'Satz,.')).toBe('Satz.');
    expect(applyOnlineDictationControlWords('Satz,.')).toBe('Satz.');
  });

  it('lässt Kommas im Satz und Dezimalkommas unangetastet', () => {
    expect(applyOnlineUtteranceToText('Befund, Labor,', 'Punkt')).toBe(
      'Befund, Labor.',
    );
    expect(applyOnlineUtteranceToText('Der Wert liegt bei 1,5', 'Punkt')).toBe(
      'Der Wert liegt bei 1,5.',
    );
  });
});

describe('Automatischer Satzpunkt im VAD-Chunk', () => {
  it('entfernt den Punkt serverseitig nur bei VOXTRAL_LOCAL_URL2', () => {
    // Der Strip läuft in der Transkriptions-Route, wo die genutzte Engine
    // autoritativ bekannt ist – nicht clientseitig (dort konnte das Flag
    // abweichen und Punkte überleben lassen).
    expect(transcribeRoute).toContain('if (useVoxtralUrl2 && result.text) {');
    expect(transcribeRoute).toContain('stripAutoTrailingPeriod(result.text)');
  });

  it('entfernt den Punkt vor der benutzerdefinierten Formatierung', () => {
    // Sonst würde die Formatierung/Korrektur den Satzpunkt über
    // `fixConcatenatedPunkt` erneut erzeugen („Befundpunkt." → „Befund.").
    const strip = transcribeRoute.indexOf('stripAutoTrailingPeriod(result.text)');
    const custom = transcribeRoute.indexOf('applyFormattingControlWords(result.text');
    expect(strip).toBeGreaterThan(0);
    expect(custom).toBeGreaterThan(strip);
  });

  it('entfernt den Punkt nicht mehr clientseitig', () => {
    // Der doppelte Strip wurde entfernt; die Zahlenumwandlung bleibt im Client.
    expect(source).not.toContain('stripAutoTrailingPeriod(text)');
    expect(source).toContain('convertGermanNumbersToDigits(text)');
  });
});

describe('fixConcatenatedPunkt verschont Satzzeichen-Befehle', () => {
  const known = new Set(['doppel', 'blutdruck']);

  it('trennt "Doppelpunkt" nicht in "Doppel."', () => {
    // Der Stamm "doppel" ist ein bekanntes Wörterbuchwort, trotzdem darf der
    // Satzzeichen-Befehl nicht aufgespalten werden (Regression).
    expect(fixConcatenatedPunkt('Doppelpunkt', known).text).toBe('Doppelpunkt');
    expect(fixConcatenatedPunkt('Doppelpunkt.', known).text).toBe('Doppelpunkt.');
  });

  it('liefert über die Pipeline ein Doppelpunkt-Zeichen', () => {
    const stripped = stripAutoTrailingPeriod('Blutdruck Doppelpunkt.');
    const fixed = fixConcatenatedPunkt(stripped, known).text;
    expect(applyOnlineDictationControlWords(fixed)).toBe('Blutdruck:');
  });

  it('trennt echte Zusammenziehungen weiterhin ab', () => {
    expect(fixConcatenatedPunkt('stehenpunkt.', known).text).toBe('stehen. ');
  });
});

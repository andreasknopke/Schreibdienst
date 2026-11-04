/**
 * Großschreibung am Satzanfang im Live-Diktat.
 *
 * Regression: Wird „Punkt“, „neue Zeile“ oder „neuer Absatz“ angesagt, setzt
 * der Code bisher nur das Zeichen. Die Groß-/Kleinschreibung stammt im ganzen
 * Diktat-Pfad ausschließlich vom ASR-Modell – und das sieht im gesprochenen
 * „Punkt“ ein normales Wort mitten im Satz. Ergebnis: „… ist unauffällig. der
 * Patient …“. Dasselbe nach einem Zeilenumbruch.
 *
 * Die Regel gehört deshalb an die Fuge beim Anhängen (`appendOnlineText`), nicht
 * an die einzelnen Befehle: sie gilt für „Punkt“, „neue Zeile“, „neuer Absatz“
 * und für den vorverarbeiteten `\n`-Pfad gleichermaßen.
 */
import { readFileSync } from 'fs';
import { join } from 'path';
import { applyOnlineUtteranceToText } from '@/lib/textFormatting';

const pageSource = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

describe('Großschreibung nach Satzende', () => {
  it('schreibt nach einem vorhandenen Punkt groß', () => {
    expect(
      applyOnlineUtteranceToText('Der Patient ist wach.', 'der Befund ist unauffällig'),
    ).toBe('Der Patient ist wach. Der Befund ist unauffällig');
  });

  it('schreibt nach Frage- und Ausrufezeichen groß', () => {
    expect(applyOnlineUtteranceToText('Ist der Patient wach?', 'nein')).toBe(
      'Ist der Patient wach? Nein',
    );
    expect(applyOnlineUtteranceToText('Sehr gut!', 'weiter')).toBe('Sehr gut! Weiter');
  });

  it('schreibt nach einer Ellipse groß', () => {
    expect(applyOnlineUtteranceToText('Und dann…', 'kam nichts')).toBe(
      'Und dann… Kam nichts',
    );
  });

  it('lässt bereits großgeschriebenen Text unberührt', () => {
    expect(applyOnlineUtteranceToText('Der Patient ist wach.', 'Der Befund ist gut')).toBe(
      'Der Patient ist wach. Der Befund ist gut',
    );
  });
});

describe('Großschreibung nach diktierten Befehlen', () => {
  it('schreibt nach dem Befehl „Punkt“ groß', () => {
    expect(applyOnlineUtteranceToText('Der Patient ist wach', 'Punkt der Befund ist unauffällig')).toBe(
      'Der Patient ist wach. Der Befund ist unauffällig',
    );
  });

  it('schreibt nach dem Befehl „neue Zeile“ groß', () => {
    expect(applyOnlineUtteranceToText('Befund', 'neue Zeile keine Auffälligkeiten')).toBe(
      'Befund\nKeine Auffälligkeiten',
    );
  });

  it('schreibt nach dem vorverarbeiteten Umbruch groß', () => {
    // `app/page.tsx` ersetzt „neue Zeile“/„neuer Absatz“ schon vor dem
    // Befehls-Parser durch echte Umbrüche. Dabei darf die Großschreibung
    // nicht verloren gehen.
    expect(applyOnlineUtteranceToText('Befund', '\nkeine Auffälligkeiten')).toBe(
      'Befund\nKeine Auffälligkeiten',
    );
  });

  it('schreibt auch nach einem Umbruch mitten in der Äußerung groß', () => {
    expect(
      applyOnlineUtteranceToText('Befund', 'keine Auffälligkeiten\nder Patient ist wach'),
    ).toBe('Befund keine Auffälligkeiten\nDer Patient ist wach');
  });

  it('schreibt nach einem Umbruch vor einem Aufzählungszeichen groß', () => {
    expect(applyOnlineUtteranceToText('Befund', '\n- keine Auffälligkeiten')).toBe(
      'Befund\n- Keine Auffälligkeiten',
    );
  });

  it('schreibt nach dem Befehl „neuer Absatz“ groß', () => {
    expect(applyOnlineUtteranceToText('Befund', 'neuer Absatz der Patient ist wach')).toBe(
      'Befund\n\nDer Patient ist wach',
    );
  });

  it('schreibt nach einem Baustein-Aufzählungspunkt groß', () => {
    expect(applyOnlineUtteranceToText('Befund', 'Anstrich keine Auffälligkeiten')).toBe(
      'Befund\n- Keine Auffälligkeiten',
    );
  });

  it('schreibt die Folge-Äußerung nach einem allein gesagten „Punkt“ groß', () => {
    const nachPunkt = applyOnlineUtteranceToText('Der Patient ist wach', 'Punkt');
    expect(nachPunkt).toBe('Der Patient ist wach.');
    expect(applyOnlineUtteranceToText(nachPunkt, 'der Befund ist unauffällig')).toBe(
      'Der Patient ist wach. Der Befund ist unauffällig',
    );
  });
});

describe('Keine Großschreibung ohne Satzende', () => {
  it('lässt mitten im Satz alles klein', () => {
    expect(applyOnlineUtteranceToText('Der Patient ist', 'wach und orientiert')).toBe(
      'Der Patient ist wach und orientiert',
    );
  });

  it('lässt nach einem Komma alles klein', () => {
    expect(applyOnlineUtteranceToText('Der Patient ist wach', 'Komma der Befund ist unauffällig')).toBe(
      'Der Patient ist wach, der Befund ist unauffällig',
    );
  });

  it('rührt eine Ziffer am Äußerungsanfang nicht an', () => {
    expect(applyOnlineUtteranceToText('Dosis heute', '10 mg täglich')).toBe(
      'Dosis heute 10 mg täglich',
    );
  });

  it('beginnt das Diktat nicht eigenmächtig groß', () => {
    expect(applyOnlineUtteranceToText('', 'der Patient ist wach')).toBe(
      'der Patient ist wach',
    );
  });
});

describe('Abkürzungen sind kein Satzende', () => {
  it('schreibt nach „z.B.“ nicht groß', () => {
    // Die Textbereinigung setzt zwischen die Abkürzungsbuchstaben ein
    // Leerzeichen („z. B.“) – die Regel muss beide Schreibweisen kennen.
    expect(applyOnlineUtteranceToText('Labor: z.B.', 'der Patient ist nüchtern')).toBe(
      'Labor: z. B. der Patient ist nüchtern',
    );
    expect(applyOnlineUtteranceToText('Labor: z. B.', 'der Patient ist nüchtern')).toBe(
      'Labor: z. B. der Patient ist nüchtern',
    );
  });

  it('schreibt nach „u.a.“ nicht groß', () => {
    expect(applyOnlineUtteranceToText('Befund u.a.', 'der Patient ist wach')).toBe(
      'Befund u. a. der Patient ist wach',
    );
  });

  it('schreibt nach „Dr.“ nicht groß', () => {
    expect(applyOnlineUtteranceToText('Befund von Dr.', 'der Patient ist wach')).toBe(
      'Befund von Dr. der Patient ist wach',
    );
  });

  it('schreibt nach „bzw.“ nicht groß', () => {
    expect(applyOnlineUtteranceToText('Thorax bzw.', 'abdomen unauffällig')).toBe(
      'Thorax bzw. abdomen unauffällig',
    );
  });
});

describe('Fortsetzung nach Stop-Flush', () => {
  // Der Stop-Flush beendet den Satz mitten im Sprechen; die Engine hängt einen
  // Punkt an. Wird nahtlos weitergesprochen, glättet der Commit das wieder.
  // Wurde das Satzzeichen aber ausdrücklich diktiert („Punkt“, „neue Zeile“),
  // ist der nächste Abschnitt ein NEUER Satz – dann darf weder Punkt entfernt
  // noch kleingeschrieben werden.
  it('glättet nur, wenn das Satzende nicht diktiert wurde', () => {
    expect(pageSource).toContain('lastCommitExplicitBreakRef');
    expect(pageSource).toContain('entry.isContinuation && baseText.trim() && !lastCommitExplicitBreakRef.current');
  });

  it('merkt sich ein diktiertes Satzende beim Commit', () => {
    expect(pageSource).toContain("lastStep.commandType === 'period'");
    expect(pageSource).toContain("lastStep.commandType === 'lineBreak'");
    expect(pageSource).toContain("lastStep.commandType === 'paragraphBreak'");
  });
});

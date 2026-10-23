/**
 * Klammerfassung: Besitz der Klammern (Ticket 07).
 *
 * Fehlerfall aus der Praxis:
 *
 *     Vorlage:  „Memory test = [positiv/negativ]“
 *     Ansage:   „Patient fiel durch“
 *     Fassung:  „Memory test = [positiv/negativ] (Patient fiel durch)“
 *     Ergebnis: „Memory test = negativ“
 *
 * Bis hierher blieb die Klammer immer stehen: Der Prompt verbot dem Modell
 * ausdrücklich, eine Auswahlklammer anzufassen, und die Sicherung hätte das
 * Ergebnis ohnehin verworfen (die Wörter der Angabe fehlen ja).
 *
 * Die Sicherung darf deshalb **nichts aufweichen**, was Inhalt schützt — sie
 * bekommt nur einen eng umrissenen Ausnahmefall: Wenn eine Auswahlklammer
 * **wirklich aufgelöst** wurde (sie steht nicht mehr im Ergebnis und einer ihrer
 * Begriffe steht dort), dann tritt dieser Begriff an die Stelle der Angabe.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { verifyIntegratedAnnotations } from '@/lib/optionalAnnotationGuard';

const MEMORY = 'Memory test: [positiv/negativ] (Patient fiel durch)';
const MEMORY_ERGEBNIS = 'Memory test: negativ';

describe('verifyIntegratedAnnotations — aufgelöste Auswahlklammer', () => {
  it('nimmt die Klammer-Auflösung als Einarbeitung an', () => {
    // Der Kern des Tickets: „Patient fiel durch“ steckt jetzt in „negativ“.
    expect(verifyIntegratedAnnotations(MEMORY, MEMORY_ERGEBNIS, ['Patient fiel durch']).ok).toBe(
      true,
    );
  });

  it('löst eine Mehrfachauswahl NICHT auf', () => {
    // `[[a/b/c]]` verlangt mehrere zutreffende Optionen — das ist keine
    // Entscheidung, die eine Angabe treffen könnte. Der Prompt verbietet es,
    // und die Sicherung muss es ebenfalls ablehnen.
    const original = 'Beschwerden: [[morgens/abends/nachts]] (vor allem abends)';
    expect(
      verifyIntegratedAnnotations(original, 'Beschwerden: abends', ['vor allem abends']).ok,
    ).toBe(false);
  });

  it('entschuldigt nur die Angabe hinter der aufgelösten Klammer', () => {
    // **Regression:** Vorher schaltete eine aufgelöste Klammer die Prüfung für
    // ALLE Angaben ab — eine zweite, wirklich verlorene Angabe fiel nicht auf.
    const original = 'Memory test: [positiv/negativ] (Patient fiel durch) VAS (7/10)';
    expect(
      verifyIntegratedAnnotations(original, 'Memory test: negativ', [
        'Patient fiel durch',
        '7/10',
      ]).ok,
    ).toBe(false);
  });

  it('entschuldigt keine Angabe aus einem anderen Satz', () => {
    // Über einen Satzpunkt hinweg gehört die Angabe zu einer anderen Aussage.
    const original = 'Memory test: [positiv/negativ]. Zweiter Satz (seit 3 Tagen).';
    expect(
      verifyIntegratedAnnotations(original, 'Memory test: negativ. Zweiter Satz.', [
        'seit 3 Tagen',
      ]).ok,
    ).toBe(false);
  });

  it('verlangt eine Länge, die zur Auflösung passt', () => {
    // Ohne korrigierten Bezug wäre „negativ“ allein nicht zu beanstanden; mit
    // Bezug fehlen Beschriftung und Satz.
    expect(
      verifyIntegratedAnnotations('Memory test: [positiv/negativ] (Patient fiel durch)', 'negativ', [
        'Patient fiel durch',
      ]).ok,
    ).toBe(false);
  });

  it('verwirft weiterhin, wenn die Angabe fehlt und nichts aufgelöst wurde', () => {
    // Ohne Klammer im Spiel ist die Angabe Inhalt — sie darf nicht verschwinden.
    const check = verifyIntegratedAnnotations(
      'Der Patient berichtet über ein Trauma. (seit 3 Tagen)',
      'Der Patient berichtet über ein Trauma.',
      ['seit 3 Tagen'],
    );
    expect(check.ok).toBe(false);
  });

  it('verwirft, wenn die Klammer stehen bleibt und die Angabe fehlt', () => {
    // Unaufgelöste Klammer = das Modell hat nichts eingearbeitet.
    const check = verifyIntegratedAnnotations(
      MEMORY,
      'Memory test: [positiv/negativ]',
      ['Patient fiel durch'],
    );
    expect(check.ok).toBe(false);
  });

  it('verwirft, wenn die Klammer verschwindet, ohne dass eine Option steht', () => {
    // „Memory test:“ ohne Auswahl wäre ein echter Inhaltsverlust.
    const check = verifyIntegratedAnnotations(MEMORY, 'Memory test:', ['Patient fiel durch']);
    expect(check.ok).toBe(false);
  });

  it('verwirft, wenn nur eine fremde Option erfunden wurde', () => {
    const check = verifyIntegratedAnnotations(MEMORY, 'Memory test: grenzwertig', [
      'Patient fiel durch',
    ]);
    expect(check.ok).toBe(false);
  });

  it('verwirft ein leeres Ergebnis weiterhin', () => {
    expect(verifyIntegratedAnnotations(MEMORY, '   ', ['Patient fiel durch']).ok).toBe(false);
  });

  it('verwirft technische Reste weiterhin', () => {
    expect(
      verifyIntegratedAnnotations(MEMORY, '{"adaptedText":"x"}', ['Patient fiel durch']).ok,
    ).toBe(false);
  });
});

describe('Prompt: Besitz der Klammern', () => {
  const prompt = readFileSync(join(__dirname, '../prompts/templates/optional-annotations.ts'), 'utf-8');

  it('erlaubt die Auflösung einer Auswahlklammer neben dem Einschub', () => {
    expect(prompt).toContain('Memory test: [positiv/negativ] (Patient fiel durch)');
    expect(prompt).toContain('"Memory test: negativ"');
  });

  it('verlangt, dass die Beschriftung stehen bleibt', () => {
    // Sonst dürfte das Modell den ganzen Satz auf das Optionswort eindampfen.
    expect(prompt).toContain('Beschriftung** vor der Klammer');
  });

  it('lässt die Mehrfachauswahl unangetastet', () => {
    expect(prompt).toContain('Mehrfachauswahl in doppelten Klammern');
    expect(prompt).toContain('[[morgens/abends/nachts]]');
  });

  it('lässt Beschriftungen in Klammern unangetastet', () => {
    expect(prompt).toContain('DAS 28(CRP)');
  });

  it('nennt vier Klammerarten (die Auswahl ist jetzt eine eigene)', () => {
    expect(prompt).toContain('VIER ARTEN VON KLAMMERN');
  });
});

describe('verifyIntegratedAnnotations — mehrere gleiche Auswahlklammern', () => {
  /**
   * Fall aus der Praxis (23.10.2026): Ein Baustein mit **zwei** identischen
   * Auswahlklammern. Beide werden aufgelöst, aber zu **verschiedenen** Optionen.
   */
  const ORIGINAL =
    'Memtest Ergebnis: Erinnerungstest: [positiv/negativ] (war positiv) Bluttest: [positiv/negativ] (nicht bestanden)';
  const ANNOTATIONS = ['war positiv', 'nicht bestanden'];

  it('nimmt beide Auflösungen an, auch wenn beide Optionswörter im Ergebnis stehen', () => {
    // **Regression:** Die Prüfung verlangte „genau eine“ Option. Steht dieselbe
    // Klammer zweimal in der Vorlage und wird verschieden aufgelöst, stehen
    // zwangsläufig beide Optionswörter im Text — ein korrektes Ergebnis wurde
    // verworfen.
    expect(
      verifyIntegratedAnnotations(
        ORIGINAL,
        'Memtest Ergebnis: Erinnerungstest: positiv. Bluttest: negativ.',
        ANNOTATIONS,
      ).ok,
    ).toBe(true);
  });

  it('nimmt auch die umgekehrte Zuordnung an', () => {
    expect(
      verifyIntegratedAnnotations(
        ORIGINAL,
        'Memtest Ergebnis: Erinnerungstest: negativ. Bluttest: positiv.',
        ANNOTATIONS,
      ).ok,
    ).toBe(true);
  });

  it('verlangt weiterhin jede Beschriftung', () => {
    // Die Beschriftung der zweiten Klammer darf nicht verschwinden, nur weil
    // `optionLabelBefore` bei mehreren Klammern auch frühere Angaben mitliefert.
    expect(
      verifyIntegratedAnnotations(
        ORIGINAL,
        'Memtest Ergebnis: Erinnerungstest: positiv. negativ.',
        ANNOTATIONS,
      ).ok,
    ).toBe(false);
  });

  it('verwirft weiterhin, wenn eine Angabe fehlt und nichts aufgelöst wurde', () => {
    expect(verifyIntegratedAnnotations(ORIGINAL, ORIGINAL, ['gibt es nicht']).ok).toBe(false);
  });
});

describe('verifyIntegratedAnnotations — unverändertes Verhalten', () => {
  it('nimmt eine wörtlich eingearbeitete Angabe weiterhin an', () => {
    expect(
      verifyIntegratedAnnotations(
        'Der Patient berichtet über ein Trauma. (seit 3 Tagen)',
        'Der Patient berichtet seit 3 Tagen über ein Trauma.',
        ['seit 3 Tagen'],
      ).ok,
    ).toBe(true);
  });

  it('nimmt eine stehengebliebene Klammer weiterhin an', () => {
    // Erlaubtes Ergebnis laut Vorgabe: lieber unverändert als falsch.
    expect(
      verifyIntegratedAnnotations(
        'Der Patient berichtet über ein Trauma. (seit 3 Tagen)',
        'Der Patient berichtet über ein Trauma. (seit 3 Tagen)',
        ['seit 3 Tagen'],
      ).ok,
    ).toBe(true);
  });
});

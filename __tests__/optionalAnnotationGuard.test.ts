/**
 * Tests für die Sicherung der Klammer-Einschub-Einarbeitung
 * (`lib/optionalAnnotationGuard`).
 *
 * Sie ist der Grund, warum dieser Schritt überhaupt verantwortbar ist: Das
 * Modell verändert einen fertigen Befund. Ist sein Ergebnis auffällig, muss es
 * **verworfen** werden – der Einschub bleibt dann sichtbar in Klammern stehen.
 *
 * Das Modul ist rein (kein LLM, kein Netz), deshalb ist genau das hier prüfbar,
 * auch ohne erreichbares Modell.
 */
import { verifyIntegratedAnnotations } from '@/lib/optionalAnnotationGuard';

const TRAUMA = 'Der Patient berichtet über ein Trauma. (seit 3 Tagen)';
const ALLERGIE = 'Patient ist allergisch. (auf Penicillin)';

describe('verifyIntegratedAnnotations', () => {
  it('akzeptiert eine saubere Einarbeitung', () => {
    const check = verifyIntegratedAnnotations(
      ALLERGIE,
      'Patient ist auf Penicillin allergisch.',
      ['auf Penicillin'],
    );
    expect(check.ok).toBe(true);
    expect(check.reason).toBeUndefined();
  });

  it('akzeptiert das Beibehalten der Klammer (vorgesehene Rückfallform)', () => {
    // Laut Vorgabe erlaubt: Wenn der Einbau nicht sauber geht, bleibt er stehen.
    expect(verifyIntegratedAnnotations(TRAUMA, TRAUMA, ['seit 3 Tagen']).ok).toBe(true);
  });

  it('akzeptiert einen angehängten eigenen Satz', () => {
    const check = verifyIntegratedAnnotations(
      TRAUMA,
      'Der Patient berichtet über ein Trauma. Seit 3 Tagen.',
      ['seit 3 Tagen'],
    );
    expect(check.ok).toBe(true);
  });

  it('lehnt ein leeres Ergebnis ab', () => {
    expect(verifyIntegratedAnnotations(TRAUMA, '   ', ['seit 3 Tagen']).ok).toBe(false);
  });

  it('lehnt ein Ergebnis mit technischen Resten ab', () => {
    const check = verifyIntegratedAnnotations(
      TRAUMA,
      '```json {"adaptedText":"Der Patient berichtet über ein Trauma."}```',
      ['seit 3 Tagen'],
    );
    expect(check.ok).toBe(false);
    expect(check.reason).toMatch(/technische Reste|Markdown/);
  });

  it('lehnt ab, wenn eine Angabe verloren ging', () => {
    // Genau der Schaden, den die Sicherung verhindern soll.
    const check = verifyIntegratedAnnotations(
      TRAUMA,
      'Der Patient berichtet über ein Trauma.',
      ['seit 3 Tagen'],
    );
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('seit 3 Tagen');
  });

  it('erlaubt, dass ein kurzes Füllwort der Angabe wegfällt', () => {
    // „auf Penicillin“ → „Penicillin“ ist sprachlich in Ordnung.
    expect(verifyIntegratedAnnotations(ALLERGIE, 'Patient ist Penicillin allergisch.', [
      'auf Penicillin',
    ]).ok).toBe(true);
  });

  it('lehnt ab, wenn der Originaltext einen ganzen Satz verliert', () => {
    // Isoliert die Wortverlust-Regel: Die Angabe ist vorhanden, aber ein Satz
    // des Originaltextes fehlt im Ergebnis.
    const original =
      'Der Patient berichtet über ein ausgeprägtes Trauma. Es bestehen seit Wochen Schlafstörungen.';
    const check = verifyIntegratedAnnotations(
      original,
      'Der Patient berichtet über ein ausgeprägtes Trauma.',
      [],
    );
    expect(check.ok).toBe(false);
    expect(check.reason).toMatch(/verlor/);
  });

  it('lehnt ein stark verkürztes Ergebnis ab', () => {
    const original = 'Der Patient berichtet über ein ausgeprägtes Trauma. (seit drei Tagen)';
    const check = verifyIntegratedAnnotations(original, 'Trauma seit drei Tagen', ['seit drei Tagen'], {
      // Schwellen entschärft, damit nur die Längenregel greift.
      maxMissingWords: 99,
      minLengthRatio: 0.9,
    });
    expect(check.ok).toBe(false);
    expect(check.reason).toMatch(/zu kurz/);
  });

  it('zählt die Wörter der Angabe nicht als Verlust des Originaltextes', () => {
    // „seit 3 Tagen“ steht im Original in der Klammer; nach dem Einbau im Satz.
    // Das darf nicht als Wortschwund gewertet werden.
    const original = 'Es bestehen Schlafstörungen. (seit 3 Wochen)';
    const check = verifyIntegratedAnnotations(
      original,
      'Es bestehen seit 3 Wochen Schlafstörungen.',
      ['seit 3 Wochen'],
    );
    expect(check.ok).toBe(true);
  });

  it('verträgt den Aufruf ohne Einschübe', () => {
    expect(verifyIntegratedAnnotations('Unauffälliger Befund.', 'Unauffälliger Befund.', []).ok).toBe(
      true,
    );
  });

  it('toleriert eine Beugung statt sie als Verlust zu werten', () => {
    // Sonst würde der Prüfer ständig gute Ergebnisse verwerfen und die Funktion
    // wäre wertlos: „Allergien“ → „Allergie“ ist keine Inhaltsänderung.
    const original = 'Allergien werden verneint. (seit 3 Wochen)';
    const check = verifyIntegratedAnnotations(
      original,
      'Seit 3 Wochen wird eine Allergie verneint.',
      ['seit 3 Wochen'],
    );
    expect(check.ok).toBe(true);
  });

  it('toleriert eine andere Wortstellung', () => {
    // Der häufigste Erfolgsfall: der Einschub wandert in den Satz hinein.
    const original = 'Es bestehen Schlafstörungen. (seit drei Wochen)';
    const check = verifyIntegratedAnnotations(
      original,
      'Seit drei Wochen bestehen Schlafstörungen.',
      ['seit drei Wochen'],
    );
    expect(check.ok).toBe(true);
  });

  it('prüft jede Angabe einzeln', () => {
    const original =
      'Es bestehen Schlafstörungen. (seit 3 Wochen)\n\nAllergien werden verneint.';
    // Die zweite Angabe fehlt → Ablehnung, auch wenn die erste eingebaut wurde.
    const check = verifyIntegratedAnnotations(
      original,
      'Es bestehen seit 3 Wochen Schlafstörungen.\n\nAllergien werden verneint.',
      ['seit 3 Wochen', 'auf Penicillin'],
    );
    expect(check.ok).toBe(false);
    expect(check.reason).toContain('auf Penicillin');
  });
});

/**
 * Eingabefelder der Vorlage (`[Wert]`) dürfen **nicht** als Inhaltsverlust zählen.
 *
 * Fehlerbild: Eine Scores-Vorlage hat pro Zeile zwei Felder:
 *
 *     DAS 28(CRP): Bei Aufnahme [Wert], vor Entlassung [Wert]. (15/25)
 *
 * Arbeitet das Modell die Angabe korrekt ein, verschwinden die Felder:
 *
 *     DAS 28(CRP): Bei Aufnahme 15, vor Entlassung 25.
 *
 * Der Prüfer sah darin „Wörter verloren“ und **verwarf das richtige Ergebnis** —
 * die Klammer-Fassung blieb stehen. Bei mehr als zwei Feldern schlug das immer
 * zu, weil `maxMissingWords` zwei ist.
 */
describe('Eingabefelder [Wert] zählen nicht als Verlust', () => {
  const scores = [
    '**Krankheitsaktivitäts-Scores:**',
    '',
    'DAS 28(CRP): Bei Aufnahme [Wert], vor Entlassung [Wert]. (15/25)',
    '',
    'HANNOVER-Index: Bei Aufnahme [Wert] %, vor Entlassung [Wert] %. (25/50)',
    '',
    'Schmerzintensität gemessen an VAS: Bei Aufnahme [Wert], vor Entlassung [Wert]. (30/60)',
  ].join('\n');

  const eingearbeitet = [
    '**Krankheitsaktivitäts-Scores:**',
    '',
    'DAS 28(CRP): Bei Aufnahme 15, vor Entlassung 25.',
    '',
    'HANNOVER-Index: Bei Aufnahme 25 %, vor Entlassung 50 %.',
    '',
    'Schmerzintensität gemessen an VAS: Bei Aufnahme 30, vor Entlassung 60.',
  ].join('\n');

  it('akzeptiert das korrekte Einsetzen in die Felder', () => {
    const check = verifyIntegratedAnnotations(scores, eingearbeitet, ['15/25', '25/50', '30/60']);
    expect(check.ok).toBe(true);
  });

  it('akzeptiert es auch bei vielen Feldern', () => {
    // Sechs Felder: Genau hier schlug die Wortverlust-Regel zu.
    const felder = (scores.match(/\[Wert\]/g) ?? []).length;
    expect(felder).toBe(6);
    expect(verifyIntegratedAnnotations(scores, eingearbeitet, ['15/25']).ok).toBe(true);
  });

  it('erkennt weiterhin einen echten Satzverlust', () => {
    // Ohne die Scores-Zeile wäre der Befund unvollständig — das muss auffallen.
    const unvollstaendig = [
      '**Krankheitsaktivitäts-Scores:**',
      '',
      'DAS 28(CRP): Bei Aufnahme 15, vor Entlassung 25.',
    ].join('\n');
    const check = verifyIntegratedAnnotations(scores, unvollstaendig, ['15/25']);
    expect(check.ok).toBe(false);
    expect(check.reason).toMatch(/verlor/);
  });

  it('erlaubt weiterhin, die Felder stehen zu lassen', () => {
    // Die Rückfallform laut Vorgabe: nichts eingebaut, Klammer bleibt.
    expect(verifyIntegratedAnnotations(scores, scores, ['15/25']).ok).toBe(true);
  });

  it('behandelt Optionsklammern nicht als Felder', () => {
    // `[links/rechts]` ist eine Auswahl, kein Eingabefeld. Die Begriffe der
    // Optionsklammern gehören zum Inhalt und dürfen nicht verschwinden.
    const original = 'Schwellung [links/rechts]. (15/25)';
    const check = verifyIntegratedAnnotations(original, 'Schwellung 15/25.', ['15/25']);
    expect(check.ok).toBe(false);
  });
});

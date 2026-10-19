/**
 * Tests für den Füll-Modus des Vorlagen-Sprachbefehls (`lib/templateFillSession`).
 *
 * Ablauf, der hier abgesichert wird: Der Arzt nennt nur den Bausteinnamen und
 * macht eine Pause (dort endet die VAD-Äußerung). Danach werden die Werte
 * nacheinander angesagt und der Baustein erst am Ende eingesetzt.
 */
import {
  FILL_IDLE_TIMEOUT_MS,
  applyFillUtterance,
  hasOpenFields,
  isFillComplete,
  isFillIdle,
  parseBausteinCloseCommand,
  recomputeFillResult,
  startFillSession,
  type TemplateFillSession,
} from '@/lib/templateFillSession';
import { parseTemplateVoiceCommand, templateVoiceBlockText, type VoiceTemplate } from '@/lib/templateVoiceCommand';

const wirbelsaeule: VoiceTemplate = {
  id: 12,
  name: 'Wirbelsäule',
  content: 'Schober: (Schober) cm\nOtt: (Ott) cm\nAtembreite: (Atembreite) cm',
};

const puls: VoiceTemplate = { id: 2, name: 'Puls', content: 'Puls [puls=72]/min.' };
const blutdruck: VoiceTemplate = { id: 1, name: 'Blutdruck', content: 'Blutdruck [systolisch]/[diastolisch] mmHg.' };
const standard: VoiceTemplate = { id: 3, name: 'Standardbefund', content: 'Unauffälliger Befund.' };
const verlauf: VoiceTemplate = { id: 14, name: 'Verlauf', content: 'Bei Aufnahme [Wert], vor Entlassung [Wert]' };

const T0 = 1_000_000;

/** Startet eine Sitzung aus einer Äußerung mit bekanntem Vorlagennamen. */
function startFrom(utterance: string, template: VoiceTemplate, now = T0): TemplateFillSession {
  const command = parseTemplateVoiceCommand(utterance, [template]);
  if (!command) throw new Error(`Vorlage nicht erkannt: ${utterance}`);
  const session = startFillSession(template, command.rawValueText, now);
  if (!session) throw new Error('Sitzung konnte nicht gestartet werden');
  return session;
}

/** Führt eine Äußerung aus und liefert die (ggf. neue) Sitzung. */
function step(session: TemplateFillSession, utterance: string, now: number) {
  return applyFillUtterance(session, utterance, now);
}

describe('startFillSession', () => {
  it('startet mit offenen Feldern', () => {
    const session = startFrom('Vorlage Wirbelsäule', wirbelsaeule);
    expect(session.result.fields.map((f) => f.filled)).toEqual([false, false, false]);
    expect(isFillComplete(session.result)).toBe(false);
  });

  it('übernimmt Werte aus der Startäußerung', () => {
    const session = startFrom('Vorlage Wirbelsäule Schober 5', wirbelsaeule);
    expect(session.result.filledContent).toBe(
      'Schober: 5 cm\nOtt: (Ott) cm\nAtembreite: (Atembreite) cm',
    );
  });

  it('gibt null zurück, wenn die Vorlage keine Felder hat', () => {
    expect(startFillSession(standard, '', T0)).toBeNull();
  });

  it('behält Fließtext aus der Startäußerung, ohne ein Feld zu füllen', () => {
    const session = startFrom('Vorlage Wirbelsäule und der Patient ist stabil', wirbelsaeule);
    expect(session.values).toEqual({});
    expect(session.trailingProse).toBe('und der Patient ist stabil');
    expect(session.result.after).toBe('und der Patient ist stabil');
    expect(session.result.filledContent).toBe('Schober: (Schober) cm\nOtt: (Ott) cm\nAtembreite: (Atembreite) cm');
  });
});

describe('isFillComplete', () => {
  it('ist erst fertig, wenn alle Felder versorgt sind', () => {
    expect(isFillComplete(recomputeFillResult(wirbelsaeule, { schober: '5', ott: '10' }))).toBe(false);
    expect(
      isFillComplete(recomputeFillResult(wirbelsaeule, { schober: '5', ott: '10', atembreite: '14' })),
    ).toBe(true);
  });

  it('zählt Standardwerte als versorgt', () => {
    // Regression: [puls=72] darf keinen Füll-Modus auslösen.
    const command = parseTemplateVoiceCommand('Vorlage Puls', [puls])!;
    expect(command.fields[0].defaultValue).toBe('72');
    expect(isFillComplete(command)).toBe(true);
  });

  it('ist ohne Felder never complete (LLM-Weg bleibt)', () => {
    const command = parseTemplateVoiceCommand('Vorlage Standardbefund 120 zu 80', [standard])!;
    expect(command.fields).toEqual([]);
    expect(isFillComplete(command)).toBe(false);
    expect(command.needsIntegration).toBe(true);
  });
});

describe('applyFillUtterance', () => {
  it('übernimmt Werte aus einer erneuten Nennung desselben Bausteins', () => {
    // Regression: „Vorlage Wirbelsäule“ (Pause) … „Vorlage Wirbelsäule Schober 5“
    // durfte den halb gefüllten Baustein nicht einsetzen und den vollständigen
    // erneut beginnen – die Werte gehören in dieselbe Sitzung.
    const session = startFrom('Vorlage Wirbelsäule', wirbelsaeule);
    const command = parseTemplateVoiceCommand('Vorlage Wirbelsäule Schober 5', [wirbelsaeule])!;
    const outcome = applyFillUtterance(session, command.rawValueText, T0 + 1000);
    expect(outcome.kind).toBe('collect');
    expect(outcome.session.values).toEqual({ schober: '5' });
  });

  it('sammelt Werte über mehrere Äußerungen', () => {
    const first = step(startFrom('Vorlage Wirbelsäule', wirbelsaeule), 'Schober 5', T0 + 1000);
    expect(first.kind).toBe('collect');
    expect(first.session.result.filledContent).toContain('Schober: 5 cm');

    const second = step(first.session, 'Ott 10', T0 + 2000);
    expect(second.kind).toBe('collect');
    expect(second.session.result.filledContent).toContain('Ott: 10 cm');
    expect(second.session.result.filledContent).toContain('(Atembreite)');
  });

  it('schließt ab, sobald das letzte Feld gefüllt ist', () => {
    const session = startFrom('Vorlage Wirbelsäule Schober 5 Ott 10', wirbelsaeule);
    const outcome = step(session, 'Atembreite 14', T0 + 1000);
    expect(outcome.kind).toBe('complete');
    expect(outcome.session.result.filledContent).toBe('Schober: 5 cm\nOtt: 10 cm\nAtembreite: 14 cm');
  });

  it('füllt ein offenes Feld auch ohne Namen (der Reihe nach)', () => {
    // Regression: „Schober 5“ darf nicht mit der nächsten Zahl zu „5 10“ kleben;
    // die 10 gehört positional zu Ott.
    const first = step(startFrom('Vorlage Wirbelsäule', wirbelsaeule), 'Schober 5', T0 + 1000);
    const second = step(first.session, '10', T0 + 2000);
    expect(second.kind).toBe('collect');
    expect(second.session.values).toEqual({ schober: '5', ott: '10' });
    expect(second.session.result.filledContent).toContain('Ott: 10 cm');
  });

  it('erlaubt dem Arzt, einen Wert zu korrigieren (überschreibt)', () => {
    const first = step(startFrom('Vorlage Wirbelsäule', wirbelsaeule), 'Schober 5', T0 + 1000);
    expect(first.session.values).toEqual({ schober: '5' });

    const corrected = step(first.session, 'Schober 7', T0 + 2000);
    expect(corrected.session.values).toEqual({ schober: '7' });
    expect(corrected.session.result.filledContent).toContain('Schober: 7 cm');
  });

  it('ordnet ein verhörtes Wort auch mitten im Füll-Modus zu', () => {
    const outcome = step(startFrom('Vorlage Wirbelsäule', wirbelsaeule), 'Schuber 5', T0 + 1000);
    expect(outcome.kind).toBe('collect');
    expect(outcome.session.result.filledContent).toContain('Schober: 5 cm');
  });

  it('schließt tolerant ab, wenn der Name im späteren Satz verhört wurde', () => {
    const first = step(startFrom('Vorlage Wirbelsäule Schober 5', wirbelsaeule), 'Ort 10', T0 + 1000);
    const last = step(first.session, 'Atembreite 14', T0 + 2000);
    expect(last.kind).toBe('complete');
    expect(last.session.result.filledContent).toBe('Schober: 5 cm\nOtt: 10 cm\nAtembreite: 14 cm');
  });

  it('verwirft Füllwörter, ohne den Stand zu verschmutzen', () => {
    const before = startFrom('Vorlage Wirbelsäule Schober 5', wirbelsaeule);
    const filler = step(before, 'ähm', T0 + 1000);
    expect(filler.kind).toBe('collect');
    expect(filler.session.values).toEqual(before.values);

    const next = step(filler.session, 'Ott 10', T0 + 2000);
    expect(next.session.values).toEqual({ schober: '5', ott: '10' });
  });

  it('beendet bei Themenwechsel (leave) und behält den bisherigen Stand', () => {
    const session = startFrom('Vorlage Wirbelsäule Schober 5', wirbelsaeule);
    const outcome = step(
      session,
      'und dann klagt der Patient über Schmerzen im Bereich der Lendenwirbelsäule',
      T0 + 1000,
    );
    expect(outcome.kind).toBe('leave');
    expect(outcome.session.result.filledContent).toContain('Schober: 5 cm');
  });

  it('wertet kurze Äußerungen ohne Ziffer nicht als Themenwechsel', () => {
    const session = startFrom('Vorlage Wirbelsäule', wirbelsaeule);
    expect(step(session, 'ähm', T0 + 1000).kind).toBe('collect');
    expect(step(session, 'ja', T0 + 1000).kind).toBe('collect');
  });

  it('erkennt abbruch und fertig', () => {
    const session = startFrom('Vorlage Wirbelsäule Schober 5', wirbelsaeule);
    expect(step(session, 'abbrechen', T0 + 1000).kind).toBe('abort');
    expect(step(session, 'fertig', T0 + 1000).kind).toBe('complete');
  });

  it('meldet überschüssige Zahlen als „Nicht eingebaut“', () => {
    // Eine Ansage pro offenem Feld wäre der Normalfall; hier kommen zwei Zahlen
    // für ein offenes Feld – die zweite wird gemeldet, nicht eingebaut.
    const session = startFrom('Vorlage Wirbelsäule Schober 5 Ott 10', wirbelsaeule);
    const outcome = step(session, '14 99', T0 + 1000);
    expect(outcome.session.values).toEqual({ schober: '5', ott: '10', atembreite: '14' });
    expect(outcome.session.unusedText).toContain('99');
  });

  it('unterscheidet mehrfach gleiche Feldnamen', () => {
    const first = step(startFrom('Vorlage Verlauf', verlauf), '8', T0 + 1000);
    expect(first.session.values).toEqual({ wert: '8' });
    const second = step(first.session, '9', T0 + 2000);
    expect(second.kind).toBe('complete');
    expect(second.session.values).toEqual({ wert: '8', 'wert#2': '9' });
    expect(second.session.result.filledContent).toBe('Bei Aufnahme 8, vor Entlassung 9');
  });
});

describe('isFillIdle', () => {
  it('greift erst nach dem Leerlauf-Fenster', () => {
    const session = startFrom('Vorlage Wirbelsäule', wirbelsaeule);
    expect(isFillIdle(session, T0 + FILL_IDLE_TIMEOUT_MS - 1)).toBe(false);
    expect(isFillIdle(session, T0 + FILL_IDLE_TIMEOUT_MS)).toBe(true);
  });

  it('zählt ab dem letzten beitragenden Wert', () => {
    const outcome = step(startFrom('Vorlage Wirbelsäule', wirbelsaeule), 'Schober 5', T0 + 20_000);
    expect(outcome.session.lastValueAt).toBe(T0 + 20_000);
    expect(isFillIdle(outcome.session, T0 + 20_000 + FILL_IDLE_TIMEOUT_MS - 1)).toBe(false);
  });
});

describe('hasOpenFields', () => {
  it('ist true, solange ein Feld ohne Wert und ohne Standard offen ist', () => {
    expect(hasOpenFields(recomputeFillResult(wirbelsaeule, { schober: '5' }))).toBe(true);
    expect(hasOpenFields(parseTemplateVoiceCommand('Vorlage Wirbelsäule', [wirbelsaeule])!)).toBe(true);
  });

  it('ist false, sobald alle Felder versorgt sind', () => {
    const full = recomputeFillResult(wirbelsaeule, { schober: '5', ott: '10', atembreite: '14' });
    expect(hasOpenFields(full)).toBe(false);
  });

  it('ist false für Vorlagen mit Standardwerten oder ohne Felder', () => {
    expect(hasOpenFields(parseTemplateVoiceCommand('Vorlage Puls', [puls])!)).toBe(false);
    expect(hasOpenFields(parseTemplateVoiceCommand('Vorlage Standardbefund', [standard])!)).toBe(false);
  });
});

describe('optionale Sätze (Checkliste)', () => {
  const anamnese: VoiceTemplate = {
    id: 20,
    name: 'Anamnese',
    content: 'Anamnese:',
    optionalSentences: [
      { keyword: 'Trauma', sentence: 'Der Patient berichtet über ein vorausgegangenes Trauma.' },
      {
        keyword: 'Belastungsschmerz',
        sentence: 'Belastungsabhängige Beschwerden werden angegeben.',
      },
      {
        keyword: 'Allergien',
        sentence: 'Allergien sind bekannt.',
        variants: [{ match: 'keine Allergien', sentence: 'Allergien werden verneint.' }],
      },
    ],
  };

  const withFields: VoiceTemplate = {
    id: 21,
    name: 'Anamnese2',
    content: 'Anamnese:\nBlutdruck [systolisch]/[diastolisch] mmHg.',
    optionalSentences: [
      { keyword: 'Trauma', sentence: 'Der Patient berichtet über ein Trauma.' },
    ],
  };

  it('startet ohne Pflichtfelder allein wegen der optionalen Sätze', () => {
    const session = startFillSession(anamnese, '', T0);
    expect(session).not.toBeNull();
    expect(session!.result.filledContent).toBe('Anamnese:');
    expect(session!.result.optionalSentences.map((o) => o.selected)).toEqual([false, false, false]);
  });

  it('ist mit optionalen Sätzen nie von selbst fertig', () => {
    const session = startFillSession(anamnese, '', T0)!;
    expect(isFillComplete(session.result)).toBe(false);
    expect(hasOpenFields(session.result)).toBe(false); // kein aktiver-Baustein-Pfad
  });

  it('nimmt ein Schlagwort aus der Startäußerung sofort auf', () => {
    const command = parseTemplateVoiceCommand('Vorlage Anamnese Trauma', [anamnese])!;
    const session = startFillSession(anamnese, command.rawValueText, T0)!;
    expect(session.result.filledContent).toContain('Der Patient berichtet über ein vorausgegangenes Trauma.');
    expect(session.trailingProse).toBe('');
  });

  it('durchläuft das Anamnese-Beispiel und setzt in Listenreihenfolge ein', () => {
    let session = startFillSession(anamnese, '', T0)!;

    const step1 = step(session, 'Trauma', T0 + 1000);
    expect(step1.kind).toBe('collect');
    session = step1.session;

    const step2 = step(session, 'Belastungsschmerz', T0 + 2000);
    expect(step2.kind).toBe('collect');
    session = step2.session;

    // Variante: Verneinung ersetzt den Standardsatz.
    const step3 = step(session, 'Keine Allergien', T0 + 3000);
    expect(step3.kind).toBe('collect');
    session = step3.session;

    expect(session.result.filledContent).toBe(
      'Anamnese:\n\n' +
        'Der Patient berichtet über ein vorausgegangenes Trauma.\n\n' +
        'Belastungsabhängige Beschwerden werden angegeben.\n\n' +
        'Allergien werden verneint.',
    );
    expect(session.result.optionalSentences.map((o) => o.selected)).toEqual([true, true, true]);
    expect(session.result.optionalSentences[2].sentence).toBe('Allergien werden verneint.');

    // Abschluss erst auf Ansage.
    const done = step(session, 'fertig', T0 + 4000);
    expect(done.kind).toBe('complete');
    expect(done.session.result.filledContent).toContain('Allergien werden verneint.');
  });

  it('ersetzt den Satz, wenn der Arzt seine Auswahl korrigiert', () => {
    let session = startFillSession(anamnese, '', T0)!;
    session = step(session, 'Allergien', T0 + 1000).session;
    expect(session.result.filledContent).toContain('Allergien sind bekannt.');

    session = step(session, 'keine Allergien', T0 + 2000).session;
    expect(session.result.filledContent).toContain('Allergien werden verneint.');
    expect(session.result.filledContent).not.toContain('Allergien sind bekannt.');
  });

  it('setzt bei Feldern + Sätzen erst nach „fertig“ ein', () => {
    let session = startFillSession(withFields, '', T0)!;
    session = step(session, '120 zu 80', T0 + 1000).session;
    // Alle Pflichtfelder versorgt – trotzdem offen, weil Sätze verfügbar sind.
    const filled = step(session, 'Trauma', T0 + 2000);
    expect(filled.kind).toBe('collect');
    expect(filled.session.values).toEqual({ systolisch: '120', diastolisch: '80' });
    expect(filled.session.result.filledContent).toContain('Blutdruck 120/80 mmHg.');
    expect(filled.session.result.filledContent).toContain('Der Patient berichtet über ein Trauma.');
  });

  it('verwechselt ein Schlagwort nicht mit Fließtext (kein Themenwechsel)', () => {
    const session = startFillSession(anamnese, '', T0)!;
    const outcome = step(session, 'Trauma', T0 + 1000);
    expect(outcome.kind).toBe('collect');
    expect(outcome.session.result.filledContent).toContain('vorausgegangenes Trauma');
  });
});

/**
 * Verneinung und Varianten in der Checkliste: Das Kästchen zeigt ✓ (bejaht),
 * ✗ (verneint) oder die Nummer der getroffenen Variante. Maßgeblich ist allein
 * die Markierung des Autors (`negated`) – nichts wird aus dem Wortlaut geraten.
 */
describe('optionale Sätze: Kästchen-Zustand', () => {
  const trauma: VoiceTemplate = {
    id: 40,
    name: 'Anamnese',
    content: 'Anamnese:',
    optionalSentences: [
      {
        keyword: 'Trauma',
        sentence: 'Der Patient berichtet über ein Trauma.',
        variants: [{ match: 'kein Trauma', sentence: '', negated: true }],
      },
    ],
  };

  const schmerzen: VoiceTemplate = {
    id: 41,
    name: 'Schmerzen',
    content: 'Schmerzen:',
    optionalSentences: [
      {
        keyword: 'Schmerzen',
        sentence: 'Es bestehen Schmerzen.',
        variants: [
          { match: 'Schmerzen Unterleib', sentence: 'Schmerzen im Unterleib.' },
          { match: 'Schmerzen Hüfte', sentence: 'Schmerzen in der Hüfte.' },
        ],
      },
    ],
  };

  it('setzt einen Haken bei Ansage des Schlagworts und ein Kreuz bei der Verneinung', () => {
    let session = startFillSession(trauma, '', T0)!;
    expect(session.result.optionalSentences[0].state).toBe('open');

    session = step(session, 'Trauma', T0 + 1000).session;
    expect(session.result.optionalSentences[0].state).toBe('affirmed');
    expect(session.result.optionalSentences[0].negationHint).toBe('kein');

    session = step(session, 'kein Trauma', T0 + 2000).session;
    expect(session.result.optionalSentences[0].state).toBe('negated');
    // Die reine Markierung bringt keinen Text in den Befund …
    expect(session.result.filledContent).toBe('Anamnese:');
    // … und ersetzt den zuvor aufgenommenen Satz.
    expect(session.result.filledContent).not.toContain('berichtet über ein Trauma');
  });

  it('lässt die letzte Ansage gewinnen (✗ → ✓)', () => {
    let session = startFillSession(trauma, '', T0)!;
    session = step(session, 'kein Trauma', T0 + 1000).session;
    expect(session.result.optionalSentences[0].state).toBe('negated');

    session = step(session, 'Trauma', T0 + 2000).session;
    expect(session.result.optionalSentences[0].state).toBe('affirmed');
    expect(session.result.filledContent).toContain('Der Patient berichtet über ein Trauma.');
  });

  it('zeigt die Nummer der getroffenen Variante – der Arzt sieht sich verstanden', () => {
    let session = startFillSession(schmerzen, '', T0)!;
    expect(session.result.optionalSentences[0].variantHints.map((hint) => hint.hint)).toEqual([
      'unterleib',
      'hüfte',
    ]);

    session = step(session, 'Schmerzen Unterleib', T0 + 1000).session;
    const info = session.result.optionalSentences[0];
    expect(info.state).toBe('variant');
    expect(info.variantNumber).toBe(1);
    expect(info.variantHints.map((hint) => hint.matched)).toEqual([true, false]);
    expect(session.result.filledContent).toContain('Schmerzen im Unterleib.');

    // Andere Sprechweise desselben Punktes → andere Nummer, anderer Satz.
    session = step(session, 'Schmerzen Hüfte', T0 + 2000).session;
    expect(session.result.optionalSentences[0].variantNumber).toBe(2);
    expect(session.result.filledContent).toContain('Schmerzen in der Hüfte.');
    expect(session.result.filledContent).not.toContain('Schmerzen im Unterleib.');
  });
});

/**
 * Abschluss des Füll-Modus: Nach „Vorlage Anamnese“ gibt es drei Wege weiter
 * (Diktat, andere Vorlage, weitere Schlagwörter). Die Einordnung darf nicht aus
 * der *Form* der Äußerung geraten werden.
 *
 * Regression: Vorher galt „mindestens drei Wörter und keine Ziffer“ als Diktat.
 * Kurze und ziffernhaltige Sätze wurden stillschweigend verschluckt, und die
 * Wörter `passt`/`fertig` beendeten die Sitzung, wenn sie im Satz vorkamen.
 */
describe('Füll-Modus: Einordnung der Folgeäußerungen', () => {
  const anamnese: VoiceTemplate = {
    id: 30,
    name: 'Anamnese',
    content: 'Anamnese:',
    optionalSentences: [
      { keyword: 'Trauma', sentence: 'Der Patient berichtet über ein Trauma.' },
      { keyword: 'Allergien', sentence: 'Allergien sind bekannt.' },
    ],
  };

  const wirbelsaeule: VoiceTemplate = {
    id: 31,
    name: 'Wirbelsäule',
    content: 'Schober: (Schober) cm\nOtt: (Ott) cm',
  };

  it('wertet kurzes Diktat als Themenwechsel, statt es zu verschlucken', () => {
    expect(step(startFillSession(anamnese, '', T0)!, 'Reizlos', T0 + 1000).kind).toBe('leave');
    expect(step(startFillSession(anamnese, '', T0)!, 'Akute Schmerzen', T0 + 1000).kind).toBe('leave');
  });

  it('wertet Diktat mit Ziffer als Themenwechsel, statt es zu verschlucken', () => {
    expect(step(startFillSession(anamnese, '', T0)!, 'Der Patient hat 3 Kinder', T0 + 1000).kind).toBe('leave');
    expect(step(startFillSession(anamnese, '', T0)!, 'Fieber seit 4 Tagen', T0 + 1000).kind).toBe('leave');
  });

  it('beendet nicht, wenn ein Abschluss-Wort nur im Fließtext vorkommt', () => {
    // „passt“ und „fertig“ stehen im FINISH_Muster – im Satz dürfen sie aber
    // nicht abschließen, sonst geht die Äußerung verloren.
    expect(step(startFillSession(anamnese, '', T0)!, 'Das passt zur bekannten Diagnose', T0 + 1000).kind).toBe('leave');
    expect(step(startFillSession(anamnese, '', T0)!, 'Die Therapie ist fertig geplant', T0 + 1000).kind).toBe('leave');
  });

  it('schließt bei einem reinen Abschluss-Befehl ab', () => {
    expect(step(startFillSession(anamnese, '', T0)!, 'fertig', T0 + 1000).kind).toBe('complete');
    expect(step(startFillSession(anamnese, '', T0)!, 'ja fertig', T0 + 1000).kind).toBe('complete');
  });

  it('bricht bei einem reinen Abbruch-Befehl ab', () => {
    expect(step(startFillSession(anamnese, '', T0)!, 'abbrechen', T0 + 1000).kind).toBe('abort');
    expect(step(startFillSession(anamnese, '', T0)!, 'bitte abbrechen', T0 + 1000).kind).toBe('abort');
  });

  it('hält die Sitzung bei reinen Füllwörtern offen', () => {
    for (const filler of ['ähm', 'hm', 'ja', 'okay', 'genau', 'ach so', 'und']) {
      expect(step(startFillSession(anamnese, '', T0)!, filler, T0 + 1000).kind).toBe('collect');
    }
  });

  it('füllt bei offenen Pflichtfeldern eine Ziffer weiterhin als Wert', () => {
    // Regression-Gegenprobe: Die Ziffer darf nicht als Diktat gelten, solange
    // noch ein Feld versorgt werden will.
    const outcome = step(startFillSession(wirbelsaeule, '', T0)!, 'Schober 5', T0 + 1000);
    expect(outcome.kind).toBe('collect');
    expect(outcome.session.values).toEqual({ schober: '5' });
  });

  it('übernimmt Diktat aus der Startäußerung auch mit Ziffer', () => {
    const command = parseTemplateVoiceCommand('Vorlage Anamnese 3 Kinder', [anamnese])!;
    const session = startFillSession(anamnese, command.rawValueText, T0)!;
    expect(session.trailingProse).toBe('3 Kinder');
  });
});

describe('Regression: sofortiges Einsetzen bleibt unverändert', () => {
  it('füllt alle Felder in einer Äußerung vollständig', () => {
    const command = parseTemplateVoiceCommand(
      'Vorlage Blutdruck systolisch 120 diastolisch 80',
      [blutdruck],
    )!;
    expect(isFillComplete(command)).toBe(true);
    expect(command.filledContent).toBe('Blutdruck 120/80 mmHg.');
  });

  it('behält Standardwerte, wenn nichts gesagt wird', () => {
    const command = parseTemplateVoiceCommand('Vorlage Puls', [puls])!;
    expect(command.filledContent).toBe('Puls 72/min.');
  });
});

/**
 * **Briefvorlage:** Die gewählten Sätze landen am Ende **ihres Abschnitts**
 * (ADR 0003) — nicht alle am Ende des Briefs.
 *
 * Das ist der Hauptweg: Der Füll-Modus baut den Text über
 * `recomputeFillResult` → `insertOptionalSentenceBlocks`. Genau hier muss die
 * Gliederung ankommen; die Regel selbst ist in
 * `templateOptionalSentences.test.ts` abgedeckt.
 */
describe('Briefvorlage: Sätze landen in ihrem Abschnitt', () => {
  const brief: VoiceTemplate = {
    id: 60,
    name: 'Entlassungsbrief',
    content: [
      'Anamnese:',
      'Der Patient ist wach.',
      '',
      'Befund:',
      'Unauffällig.',
      '',
      'Testergebnisse:',
      'Labor steht aus.',
    ].join('\n'),
    optionalSentences: [
      { keyword: 'Trauma', sentence: 'Trauma berichtet.', section: 'Anamnese' },
      { keyword: 'Labor', sentence: 'Labor unauffällig.', section: 'Testergebnisse' },
      { keyword: 'Röntgen', sentence: 'Röntgen unauffällig.' },
      { keyword: 'Allergien', sentence: 'Allergien bekannt.', section: 'Anamnese' },
      { keyword: 'Unbekannt', sentence: 'Unbekannter Abschnitt.', section: 'Gibt es nicht' },
    ],
  };

  it('setzt jeden Satz an das Ende seines Abschnitts', () => {
    let session = startFillSession(brief, '', T0)!;
    session = step(session, 'Trauma', T0 + 1000).session;
    session = step(session, 'Labor', T0 + 2000).session;

    expect(session.result.filledContent).toBe(
      [
        'Anamnese:',
        'Der Patient ist wach.',
        '',
        'Trauma berichtet.',
        '',
        'Befund:',
        'Unauffällig.',
        '',
        'Testergebnisse:',
        'Labor steht aus.',
        '',
        'Labor unauffällig.',
      ].join('\n'),
    );
  });

  it('fasst mehrere Sätze desselben Abschnitts zusammen', () => {
    let session = startFillSession(brief, '', T0)!;
    session = step(session, 'Trauma', T0 + 1000).session;
    session = step(session, 'Allergien', T0 + 2000).session;

    // Beide gehören in die Anamnese und stehen dort in Listenreihenfolge.
    const filled = session.result.filledContent;
    expect(filled).toContain('Der Patient ist wach.\n\nTrauma berichtet.\n\nAllergien bekannt.');
    // Der Befund-Abschnitt bleibt unberührt dazwischen.
    expect(filled).toContain('\n\nBefund:\nUnauffällig.\n\n');
  });

  it('hängt einen Satz ohne Abschnitt ans Vorlagenende', () => {
    const session = step(startFillSession(brief, '', T0)!, 'Röntgen', T0 + 1000).session;
    expect(session.result.filledContent.endsWith('Labor steht aus.\n\nRöntgen unauffällig.')).toBe(true);
  });

  it('hängt an, wenn der Abschnitt im Text fehlt (kein Abschnitt erfunden)', () => {
    const session = step(startFillSession(brief, '', T0)!, 'Unbekannt', T0 + 1000).session;
    expect(session.result.filledContent.endsWith('Labor steht aus.\n\nUnbekannter Abschnitt.')).toBe(
      true,
    );
  });

  it('lässt den Brief unverändert, solange nichts gewählt ist', () => {
    const session = startFillSession(brief, '', T0)!;
    expect(session.result.filledContent).toBe(brief.content);
  });

  /**
   * Vorangestellte Zusatzangabe im Abschnitts-Einsetzen (Fehlerbild aus der Praxis):
   *
   *     „kein trauma, gutes erscheinungsbild“
   *
   * „gutes“ klebte am Trauma-Satz im **Befund**, statt beim Bild-Satz in der
   * **Anamnese** zu landen. Hier wird geprüft, dass beides zusammenpasst: die
   * richtige Angabe am richtigen Satz **und** im richtigen Abschnitt.
   */
  it('setzt eine vorangestellte Angabe am richtigen Satz im richtigen Abschnitt', () => {
    const praxis: VoiceTemplate = {
      id: 61,
      name: 'Untersuchung',
      content: ['Anamnese:', 'Der Patient ist wach.', '', 'Befund:', 'Kein Befund.'].join('\n'),
      optionalSentences: [
        {
          keyword: 'Erscheinungsbild',
          sentence: 'Der Patient hat ein Erscheinungsbild.',
          section: 'Anamnese',
        },
        {
          keyword: 'Trauma',
          sentence: 'Der Patient hat ein Trauma.',
          variants: [
            { match: 'kein Trauma', sentence: 'Der Patient hat kein Trauma.', negated: true },
          ],
          section: 'Befund',
        },
      ],
    };

    const session = step(
      startFillSession(praxis, '', T0)!,
      'kein trauma, gutes erscheinungsbild',
      T0 + 1000,
    ).session;

    const filled = session.result.filledContent;
    // Der Bild-Satz steht in der Anamnese und trägt die Angabe.
    expect(filled).toContain(
      'Anamnese:\nDer Patient ist wach.\n\nDer Patient hat ein Erscheinungsbild. (gutes)',
    );
    // Der Trauma-Satz steht im Befund und trägt sie **nicht**.
    expect(filled).toContain('\n\nBefund:\nKein Befund.\n\nDer Patient hat kein Trauma.');
    expect(filled).not.toContain('kein Trauma. (gutes)');
  });
});

/**
 * Schnelles Diktieren: mehrere Schlagwörter in **einer** Äußerung, ohne zwischen
 * ihnen zu pausieren.
 *
 * Regression: Vorher wurde pro Äußerung nur **ein** Treffer gesehen — der
 * spezifischste. „Schlafstörungen, keine Allergien, Trauma“ setzte deshalb nur
 * „Allergien werden verneint.“ ein; die anderen beiden Punkte blieben offen und
 * „fertig“ verschwand. Nur die Schritt-für-Schritt-Ansage mit Pausen funktionierte.
 */
describe('Schnelles Diktat: mehrere Schlagwörter in einer Äußerung', () => {
  const anamnese: VoiceTemplate = {
    id: 50,
    name: 'Anamnese',
    content: 'Anamnese:',
    optionalSentences: [
      { keyword: 'Schlafstörungen', sentence: 'Es bestehen Schlafstörungen.' },
      {
        keyword: 'Allergien',
        sentence: 'Allergien sind bekannt.',
        variants: [{ match: 'keine Allergien', sentence: 'Allergien werden verneint.', negated: true }],
      },
      { keyword: 'Trauma', sentence: 'Der Patient berichtet über ein Trauma.' },
    ],
  };

  /** Der Fall des Users: eine Pause nach dem Namen, dann alles in einem Atemzug. */
  const fastUtterance = 'Schlafstörungen keine allergien Trauma fertig';

  it('erkennt ALLE Schlagwörter einer Äußerung, wenn danach noch „fertig“ kommt', () => {
    const session = startFillSession(anamnese, '', T0)!;
    const outcome = step(session, fastUtterance, T0 + 1000);

    expect(outcome.kind).toBe('complete');
    expect(outcome.session.result.optionalSentences.map((info) => info.state)).toEqual([
      'affirmed',
      'negated',
      'affirmed',
    ]);
    // In Listenreihenfolge eingesetzt, nicht in Ansage-Reihenfolge.
    expect(outcome.session.result.filledContent).toBe(
      'Anamnese:\n\n' +
        'Es bestehen Schlafstörungen.\n\n' +
        'Allergien werden verneint.\n\n' +
        'Der Patient berichtet über ein Trauma.',
    );
  });

  it('lässt „fertig“ im selben Atemzug nicht verloren gehen', () => {
    const outcome = step(startFillSession(anamnese, '', T0)!, fastUtterance, T0 + 1000);
    expect(outcome.kind).toBe('complete');
    // Kein Rest, der als Fließtext im Befund landen würde.
    expect(outcome.session.trailingProse).toBe('');
  });

  it('bleibt offen, wenn nur Schlagwörter ohne Abschluss gesagt werden', () => {
    const outcome = step(
      startFillSession(anamnese, '', T0)!,
      'Schlafstörungen keine allergien Trauma',
      T0 + 1000,
    );
    expect(outcome.kind).toBe('collect');
    expect(outcome.session.result.optionalSentences.every((info) => info.selected)).toBe(true);
  });

  it('hängt eine Zusatzangabe an ihren Satz statt ans Ende', () => {
    // Kern des Wunsches: „Trauma seit 3 Tagen“ → Satz, dann die Angabe dazu.
    const outcome = step(
      startFillSession(anamnese, '', T0)!,
      'Trauma seit 3 Wochen',
      T0 + 1000,
    );
    // Die Angabe hängt am Punkt, der Modus bleibt offen (der Arzt kann weiterreden).
    expect(outcome.kind).toBe('collect');
    expect(outcome.session.trailingProse).toBe('');
    expect(outcome.session.result.filledContent).toBe(
      'Anamnese:\n\nDer Patient berichtet über ein Trauma. (seit 3 Wochen)',
    );
  });

  it('ordnet jedem Schlagwort seine eigene Angabe zu (das Beispiel des Users)', () => {
    const outcome = step(
      startFillSession(anamnese, '', T0)!,
      'Schlafstörungen seit 3 wochen keine allergien Trauma seit 3 tagen',
      T0 + 1000,
    );
    expect(outcome.session.result.filledContent).toBe(
      'Anamnese:\n\n' +
        'Es bestehen Schlafstörungen. (seit 3 wochen)\n\n' +
        'Allergien werden verneint.\n\n' +
        'Der Patient berichtet über ein Trauma. (seit 3 tagen)',
    );
  });

  it('lässt eine Angabe nicht in die Klammer eines anderen Punktes rutschen', () => {
    const outcome = step(
      startFillSession(anamnese, '', T0)!,
      'Trauma seit 3 wochen keine allergien',
      T0 + 1000,
    );
    const infos = outcome.session.result.optionalSentences;
    expect(infos[2].annotation).toBe('seit 3 wochen');
    expect(infos[1].annotation).toBeUndefined();
  });

  it('nimmt Text vor dem ersten Schlagwort weiter als Fließtext mit', () => {
    const outcome = step(
      startFillSession(anamnese, '', T0)!,
      'und der Patient ist stabil Trauma',
      T0 + 1000,
    );
    expect(outcome.kind).toBe('absorb');
    expect(outcome.session.trailingProse).toBe('und der Patient ist stabil');
  });

  it('bevorzugt auch im schnellen Fall die spezifischere Sprechweise', () => {
    const outcome = step(
      startFillSession(anamnese, '', T0)!,
      'keine allergien Trauma',
      T0 + 1000,
    );
    const [schlaf, allergien, trauma] = outcome.session.result.optionalSentences;
    expect(schlaf.state).toBe('open');
    expect(allergien.state).toBe('negated');
    expect(trauma.state).toBe('affirmed');
  });

  it('verliert kein Schlagwort an ein anderes (jedes Wort nur einmal)', () => {
    // Zweimal dieselbe Sprechweise: einmal „Allergien“, einmal verneint.
    const outcome = step(
      startFillSession(anamnese, '', T0)!,
      'Allergien keine allergien Trauma',
      T0 + 1000,
    );
    // Letzte Ansage gewinnt → verneint.
    expect(outcome.session.result.optionalSentences[1].state).toBe('negated');
    expect(outcome.session.result.optionalSentences[2].state).toBe('affirmed');
  });

  it('versteht auch die Startäußerung mit mehreren Schlagwörtern und „fertig“', () => {
    // Ohne Pause nach dem Namen: alles in einem Atemzug.
    const command = parseTemplateVoiceCommand('Vorlage Anamnese Trauma keine allergien fertig', [anamnese])!;
    const session = startFillSession(anamnese, command.rawValueText, T0)!;
    expect(session.finished).toBe(true);
    expect(session.result.optionalSentences[1].state).toBe('negated');
    expect(session.result.optionalSentences[2].state).toBe('affirmed');
  });

  it('setzt nicht sofort ein, wenn die Startäußerung nur Schlagwörter nennt', () => {
    const command = parseTemplateVoiceCommand('Vorlage Anamnese Trauma', [anamnese])!;
    const session = startFillSession(anamnese, command.rawValueText, T0)!;
    expect(session.finished).toBe(false);
    expect(session.result.optionalSentences[2].state).toBe('affirmed');
  });

  it('behält „Trauma fertig“ als Auswahl statt es als Befehl zu verbrauchen', () => {
    // Regression: „Trauma fertig“ sind zwei Wörter – vorher galt das als reiner
    // Abschluss-Befehl und die Auswahl „Trauma“ ging verloren.
    const outcome = step(startFillSession(anamnese, '', T0)!, 'Trauma fertig', T0 + 1000);
    expect(outcome.kind).toBe('complete');
    expect(outcome.session.result.optionalSentences[2].state).toBe('affirmed');
    expect(outcome.session.result.filledContent).toContain('berichtet über ein Trauma');
  });

  it('hält an der Schritt-für-Schritt-Ansage unverändert fest', () => {
    let session = startFillSession(anamnese, '', T0)!;
    for (const utterance of ['Schlafstörungen', 'keine allergien', 'Trauma']) {
      const outcome = step(session, utterance, T0 + 1000);
      expect(outcome.kind).toBe('collect');
      session = outcome.session;
    }
    expect(session.result.optionalSentences.map((info) => info.state)).toEqual([
      'affirmed',
      'negated',
      'affirmed',
    ]);
    expect(step(session, 'fertig', T0 + 2000).kind).toBe('complete');
  });
});

/**
 * „fertig“ muss den Baustein auch dann verlassen können, wenn gerade **kein**
 * Füll-Modus läuft (per Klick geöffnet oder Füll-Modus schon durch
 * Aufnahme-Stopp beendet). Ohne diese Erkennung landete „fertig“ als Fließtext
 * im Befund und die Vorschau blieb stehen (19.10.2026).
 */
describe('parseBausteinCloseCommand', () => {
  it('erkennt Abschluss-Befehle', () => {
    for (const utterance of ['fertig', 'Fertig.', 'passt', 'einfügen', 'übernehmen', 'ja fertig']) {
      expect(parseBausteinCloseCommand(utterance)).toBe('finish');
    }
  });

  it('erkennt Abbruch-Befehle', () => {
    for (const utterance of ['abbrechen', 'stop', 'Abbruch']) {
      expect(parseBausteinCloseCommand(utterance)).toBe('abort');
    }
  });

  it('lässt Fließtext in Ruhe', () => {
    expect(parseBausteinCloseCommand('Die Therapie ist fertig geplant')).toBeNull();
    expect(parseBausteinCloseCommand('Der Patient ist beschwerdefrei')).toBeNull();
    expect(parseBausteinCloseCommand('')).toBeNull();
  });

  it('stimmt mit der Einordnung im Füll-Modus überein', () => {
    const session = startFillSession(wirbelsaeule, '', T0)!;
    expect(step(session, 'fertig', T0 + 1000).kind).toBe('complete');
    expect(step(session, 'abbrechen', T0 + 1000).kind).toBe('abort');
  });
});

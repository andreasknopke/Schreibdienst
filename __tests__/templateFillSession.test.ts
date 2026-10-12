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
  recomputeFillResult,
  startFillSession,
  type TemplateFillSession,
} from '@/lib/templateFillSession';
import { parseTemplateVoiceCommand, type VoiceTemplate } from '@/lib/templateVoiceCommand';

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
 * Die Werte-Karte des Füll-Modus zeigt dieselben optionalen Sätze wie die
 * Erkennungs-Karte: nicht ausgelöste Blöcke bleiben als `{{ … }}` sichtbar,
 * eingesetzt werden sie trotzdem nicht.
 */
describe('Vorschau optionaler Sätze im Füll-Modus', () => {
  const thorax: VoiceTemplate = {
    id: 15,
    name: 'Schober',
    content: 'Schober: (Schober) cm.{{ Der Patient ist mobil. }}',
  };

  it('zeigt den offenen Block als {{ … }} und listet ihn als nicht ausgelöst', () => {
    const session = startFrom('Vorlage Schober', thorax);
    expect(session.result.previewContent).toBe('Schober: (Schober) cm.{{ Der Patient ist mobil. }}');
    expect(session.result.optionalBlocks.map((block) => block.included)).toEqual([false]);
    // Eingesetzt wird der Block weiterhin nicht.
    expect(session.result.filledContent).toBe('Schober: (Schober) cm.');
  });

  it('nimmt angesagte Werte in die Vorschau auf, ohne den Block anzufassen', () => {
    const outcome = step(startFrom('Vorlage Schober', thorax), '5', T0 + 5_000);
    expect(outcome.session.result.previewContent).toBe('Schober: 5 cm.{{ Der Patient ist mobil. }}');
    expect(outcome.session.result.filledContent).toBe('Schober: 5 cm.');
  });

  it('setzt den Block ein, sobald ein Stichwort gesagt wurde', () => {
    const result = recomputeFillResult(thorax, { schober: '5' }, '', 'mobil');
    expect(result.optionalBlocks.map((block) => block.included)).toEqual([true]);
    expect(result.previewContent).toBe('Schober: 5 cm.Der Patient ist mobil.');
    expect(result.previewContent).toBe(result.filledContent);
  });
});

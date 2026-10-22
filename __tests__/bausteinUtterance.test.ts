/**
 * Einordnung einer Äußerung während eines aktiven Bausteins oder eines
 * Füll-Modus (Ticket 01, siehe `.scratch/vorlagen-lebenszyklus/`).
 *
 * Die Tests prüfen die **Reihenfolge der Regeln**, nicht die innere Form des
 * Moduls: Der Arzt sagt etwas, der Zustand ist bekannt, und es gibt genau eine
 * Einordnung. Die Regeln stehen tabellengetrieben untereinander, damit jede ihren
 * benannten Fall hat und die Reihenfolge als Ganzes lesbar bleibt.
 */
import { FILL_IDLE_TIMEOUT_MS, startFillSession } from '@/lib/templateFillSession';
import { classifyUtterance, type UtteranceContext } from '@/lib/bausteinUtterance';
import type { VoiceTemplate } from '@/lib/templateVoiceCommand';

const T0 = 1_000_000;

const anamnese: VoiceTemplate = {
  id: 1,
  name: 'Anamnese',
  content: 'Allergien sind bekannt.',
  optionalSentences: [
    { keyword: 'Trauma', sentence: 'Der Patient berichtet über ein Trauma.' },
    { keyword: 'Allergien', sentence: 'Allergien sind bekannt.' },
  ],
};

const wirbelsaeule: VoiceTemplate = {
  id: 2,
  name: 'Wirbelsäule',
  content: 'Schober: [Schober]',
};

const templates = [anamnese, wirbelsaeule];

/** Aktiver Baustein in der Form, die die Einordnung braucht. */
const aktiveAnamnese = {
  id: anamnese.id,
  name: anamnese.name,
  optionalSentences: anamnese.optionalSentences ?? [],
};
const laufenderFuellModus = startFillSession(wirbelsaeule, '', T0)!;

function context(overrides: Partial<UtteranceContext> = {}): UtteranceContext {
  return {
    text: '',
    now: T0,
    fillSession: null,
    activeBaustein: null,
    activeSelections: {},
    anchor: null,
    autoIntegrate: false,
    lastInsert: null,
    currentText: '',
    templates,
    ...overrides,
  };
}

describe('classifyUtterance — die Leiter als Tabelle', () => {
  /**
   * Jede Zeile ist ein Fall aus der Praxis. `kind` ist die erwartete Einordnung,
   * die übrigen Felder beschreiben den Zustand.
   */
  const faelle: Array<{
    name: string;
    text: string;
    kind: string;
    fillSession?: UtteranceContext['fillSession'];
    now?: number;
    aktiverBaustein?: boolean;
    autoIntegrate?: boolean;
  }> = [
    // Regel 1: Füll-Modus läuft
    {
      name: 'derselbe Baustein erneut genannt führt den Füll-Modus weiter',
      text: 'Vorlage Wirbelsäule 5',
      kind: 'fill-continue',
      fillSession: laufenderFuellModus,
    },
    {
      name: 'eine gewöhnliche Äußerung wird auf den Füll-Modus angewendet',
      text: 'Schober 5',
      kind: 'fill-apply',
      fillSession: laufenderFuellModus,
    },
    {
      name: 'ein anderer Baustein beendet den Füll-Modus',
      text: 'Vorlage Anamnese',
      kind: 'fill-end',
      fillSession: laufenderFuellModus,
    },
    {
      name: 'die Leerlaufzeit beendet den Füll-Modus',
      text: 'und der Patient ist stabil',
      kind: 'fill-end',
      fillSession: laufenderFuellModus,
      now: T0 + FILL_IDLE_TIMEOUT_MS,
    },
    {
      name: 'trotz Leerlauf führt derselbe Baustein den Füll-Modus weiter',
      text: 'Vorlage Wirbelsäule 5',
      kind: 'fill-continue',
      fillSession: laufenderFuellModus,
      now: T0 + FILL_IDLE_TIMEOUT_MS,
    },
    {
      name: 'ein Füllwort hält den Füll-Modus offen',
      text: 'ähm',
      kind: 'fill-apply',
      fillSession: laufenderFuellModus,
    },

    // Regel 2: Schlagwort schlägt Schließbefehl
    { name: 'ein Schlagwort wird ausgewählt', text: 'Trauma', kind: 'selection', aktiverBaustein: true },
    {
      name: 'mehrere Schlagwörter in einer Äußerung',
      text: 'Trauma Allergien',
      kind: 'selection',
      aktiverBaustein: true,
    },
    {
      name: '„Trauma fertig“ wählt den Satz und schließt danach',
      text: 'Trauma fertig',
      kind: 'selection',
      aktiverBaustein: true,
    },

    // Regel 3: Schließbefehl
    { name: '„fertig“ schließt', text: 'fertig', kind: 'close', aktiverBaustein: true },
    { name: '„abbrechen“ schließt', text: 'abbrechen', kind: 'close', aktiverBaustein: true },

    // Regel 5: Bausteinname
    { name: 'offenes Feld startet einen Füll-Modus', text: 'Vorlage Wirbelsäule', kind: 'template-start-fill' },
    { name: 'optionale Sätze starten einen Füll-Modus', text: 'Vorlage Anamnese', kind: 'template-start-fill' },
    { name: 'alles versorgt setzt sofort ein', text: 'Vorlage Wirbelsäule 12', kind: 'template-insert' },
    {
      name: 'Werte gehen in den aktiven Baustein statt in einen neuen',
      text: 'Vorlage Anamnese',
      kind: 'template-continue',
      aktiverBaustein: true,
      autoIntegrate: true,
    },

    // Regel 6: Diktat ist der Standard
    { name: 'gewöhnlicher Text ist Diktat', text: 'Der Patient ist stabil.', kind: 'dictation' },
    { name: 'leere Äußerung ist Diktat', text: '   ', kind: 'dictation' },
    {
      name: 'ein Satz mit „fertig“ bleibt Diktat',
      text: 'Die Therapie ist fertig geplant',
      kind: 'dictation',
      aktiverBaustein: true,
    },
    {
      name: 'ein Satz mit „abbrechen“ bleibt Diktat',
      text: 'Patient möchte Behandlung abbrechen',
      kind: 'dictation',
      aktiverBaustein: true,
    },
    { name: '„fertig“ ohne aktiven Baustein ist Diktat', text: 'fertig', kind: 'dictation' },
    { name: '„abbrechen“ ohne aktiven Baustein ist Diktat', text: 'abbrechen', kind: 'dictation' },
    {
      name: 'eine Äußerung ohne Schlagwort bleibt Diktat (noch kein Anker)',
      text: 'seit 3 Tagen',
      kind: 'dictation',
      aktiverBaustein: true,
    },
  ];

  it.each(faelle)('$name', ({ text, kind, fillSession, now, aktiverBaustein, autoIntegrate }) => {
    const result = classifyUtterance(
      context({
        text,
        fillSession: fillSession ?? null,
        now: now ?? T0,
        activeBaustein: aktiverBaustein ? aktiveAnamnese : null,
        autoIntegrate: autoIntegrate ?? false,
      }),
    );
    expect(result.kind).toBe(kind);
  });
});

describe('classifyUtterance — Nutzlast der Einordnung', () => {
  it('gibt den Wertetext weiter, wenn derselbe Baustein erneut genannt wird', () => {
    // Sonst würde die ganze Äußerung erneut geparst und „Vorlage Wirbelsäule"
    // landete als Wert im Feld.
    const result = classifyUtterance(
      context({ fillSession: laufenderFuellModus, text: 'Vorlage Wirbelsäule 5' }),
    );
    expect(result).toEqual({ kind: 'fill-continue', text: '5' });
  });

  it('nennt den Baustein beim Schließen', () => {
    expect(
      classifyUtterance(context({ activeBaustein: aktiveAnamnese, text: 'fertig' })),
    ).toEqual({ kind: 'close', command: 'finish', bausteinName: 'Anamnese' });
  });

  it('meldet den Schließbefehl neben der Auswahl, ohne ihn als Rest zu führen', () => {
    const result = classifyUtterance(
      context({ activeBaustein: aktiveAnamnese, text: 'Trauma fertig' }),
    );
    expect(result.kind).toBe('selection');
    if (result.kind !== 'selection') throw new Error('erwartet: selection');
    expect(result.matches.map((match) => match.match)).toEqual(['Trauma']);
    expect(result.command).toBe('finish');
    // Ein erkannter Befehl ist kein „nicht verwendet".
    expect(result.remainder).toBe('');
  });

  it('hängt einen Befehl nicht als Zusatzangabe an den Satz', () => {
    // Sonst endete der Satz mit „(fertig)".
    const result = classifyUtterance(
      context({ activeBaustein: aktiveAnamnese, text: 'Trauma fertig' }),
    );
    if (result.kind !== 'selection') throw new Error('erwartet: selection');
    expect(result.matches[0].annotation).toBeUndefined();
  });

  it('führt Text vor dem Schlagwort als nicht verwendet', () => {
    // Text **hinter** dem Schlagwort wird zur Zusatzangabe (siehe nächster Test);
    // Text **davor** kann nirgends hin und bleibt im Rest.
    const result = classifyUtterance(
      context({ activeBaustein: aktiveAnamnese, text: 'und dann Trauma' }),
    );
    if (result.kind !== 'selection') throw new Error('erwartet: selection');
    expect(result.command).toBeUndefined();
    expect(result.remainder).toBe('und dann');
  });

  it('macht Text hinter dem Schlagwort zur Zusatzangabe, nicht zum Rest', () => {
    const result = classifyUtterance(
      context({ activeBaustein: aktiveAnamnese, text: 'Trauma ohne Befund' }),
    );
    if (result.kind !== 'selection') throw new Error('erwartet: selection');
    expect(result.command).toBeUndefined();
    expect(result.remainder).toBe('');
    expect(result.matches[0].annotation).toBe('ohne Befund');
  });

  it('behält eine bereits getroffene Auswahl', () => {
    const vorher = { 1: { sentence: 'Allergien sind bekannt.', match: 'Allergien', negated: false } };
    const result = classifyUtterance(
      context({ activeBaustein: aktiveAnamnese, activeSelections: vorher, text: 'Trauma' }),
    );
    if (result.kind !== 'selection') throw new Error('erwartet: selection');
    expect(result.selections[1]).toEqual(vorher[1]);
    expect(result.selections[0]?.match).toBe('Trauma');
  });
});

describe('classifyUtterance — Anker', () => {
  const mitAnker = { activeBaustein: aktiveAnamnese, anchor: 1 };

  it('macht eine Äußerung ohne Schlagwort zur Angabe des Ankers', () => {
    // Der Fehlerfall aus der Praxis: Klick auf „Erscheinungsbild“, dann „gutes“.
    const result = classifyUtterance(
      context({ ...mitAnker, text: 'gutes' }),
    );
    expect(result).toEqual({ kind: 'anchored-annotation', anchor: 1, text: 'gutes' });
  });

  it('das Schlagwort schlägt den Anker', () => {
    const result = classifyUtterance(
      context({ ...mitAnker, text: 'Trauma' }),
    );
    expect(result.kind).toBe('selection');
  });

  it('ein erkannter Bausteinname schlägt den Anker', () => {
    // Sonst würde „Vorlage Anamnese“ zur Angabe am angeklickten Satz.
    expect(
      classifyUtterance(context({ ...mitAnker, text: 'Vorlage Anamnese' })).kind,
    ).toBe('template-start-fill');
  });

  it('ein Schließbefehl schlägt den Anker', () => {
    expect(classifyUtterance(context({ ...mitAnker, text: 'fertig' }))).toEqual({
      kind: 'close',
      command: 'finish',
      bausteinName: 'Anamnese',
    });
  });

  it('ohne Anker bleibt die Äußerung Diktat', () => {
    expect(
      classifyUtterance(
        context({ activeBaustein: aktiveAnamnese, anchor: null, text: 'gutes' }),
      ).kind,
    ).toBe('dictation');
  });

  it('ein ganzer dikierter Absatz bleibt Diktat, statt eine endlose Klammer zu werden', () => {
    // Ohne diese Grenze hinge der Absatz als eine Klammer am angeklickten Satz,
    // und der Arzt käme nur über ein Schlagwort oder Schließen heraus.
    const paragraph =
      'Der Patient berichtet außerdem über wiederkehrende Kopfschmerzen seit dem letzten Aufenthalt';
    expect(classifyUtterance(context({ ...mitAnker, text: paragraph })).kind).toBe('dictation');
  });

  it('eine kurze Angabe bleibt eine Angabe', () => {
    expect(classifyUtterance(context({ ...mitAnker, text: 'seit drei Tagen' })).kind).toBe(
      'anchored-annotation',
    );
  });
});

describe('classifyUtterance — Dopplungs-Schutz', () => {
  it('ignoriert eine erneute Nennung, wenn der Baustein schon im Text steht', () => {
    const block = 'Allergien sind bekannt.';
    const result = classifyUtterance(
      context({
        text: 'Vorlage Anamnese',
        lastInsert: { id: anamnese.id, block },
        currentText: `Befund:\n\n${block}`,
      }),
    );
    expect(result.kind).toBe('template-duplicate');
  });

  it('setzt einen Baustein ein, der nicht (mehr) im Text steht', () => {
    const result = classifyUtterance(
      context({
        text: 'Vorlage Anamnese',
        lastInsert: { id: anamnese.id, block: 'Allergien sind bekannt.' },
        currentText: 'Befund:\n\nEtwas anderes.',
      }),
    );
    expect(result.kind).toBe('template-start-fill');
  });
});

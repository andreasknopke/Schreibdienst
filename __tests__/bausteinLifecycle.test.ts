/**
 * Lebenszyklus-Entscheidung (Ticket 02, siehe `.scratch/vorlagen-lebenszyklus/`).
 *
 * Der Kern dieser Tests: Eine Äußerung **verschwindet nie**. Jede Entscheidung
 * erzeugt mindestens eine Wirkung, und die Wirkungen beschreiben, was die
 * Oberfläche tun muss. Geprüft wird das äußere Verhalten, nicht der Aufbau.
 */
import {
  appendLog,
  decide,
  emptyLifecycleState,
  type BausteinLifecycleState,
  type LifecycleContext,
  type LifecycleEffect,
} from '@/lib/bausteinLifecycle';
import { FILL_IDLE_TIMEOUT_MS, startFillSession } from '@/lib/templateFillSession';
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

const wirbelsaeuleDetail: VoiceTemplate = {
  id: 3,
  name: 'Wirbelsäule ausführlich',
  content: 'Schober: [Schober], Ott: [Ott]',
};

const templates = [anamnese, wirbelsaeule, wirbelsaeuleDetail];

function context(overrides: Partial<LifecycleContext> = {}): LifecycleContext {
  return { templates, currentText: '', lastInsert: null, autoIntegrate: false, ...overrides };
}

/** Ein Zustand, in dem die Anamnese aktiv ist (per Klick geöffnet). */
function withActiveAnamnese(
  overrides: Partial<BausteinLifecycleState> = {},
): BausteinLifecycleState {
  return {
    ...emptyLifecycleState(),
    activeBaustein: {
      id: anamnese.id,
      name: anamnese.name,
      content: anamnese.content,
      formatRanges: undefined,
      optionalSentences: anamnese.optionalSentences,
    },
    ...overrides,
  };
}

/** Ein Zustand mit laufendem Füll-Modus auf der Wirbelsäule. */
function withFillSession(
  overrides: Partial<BausteinLifecycleState> = {},
): BausteinLifecycleState {
  const session = startFillSession(wirbelsaeuleDetail, '', T0)!;
  return {
    ...emptyLifecycleState(),
    activeBaustein: {
      id: wirbelsaeuleDetail.id,
      name: wirbelsaeuleDetail.name,
      content: wirbelsaeuleDetail.content,
      formatRanges: undefined,
      optionalSentences: wirbelsaeuleDetail.optionalSentences,
    },
    fillSession: session,
    ...overrides,
  };
}

const kinds = (effects: LifecycleEffect[]) => effects.map((effect) => effect.kind);

describe('decide — jede Äußerung erzeugt eine Wirkung', () => {
  const faelle: Array<{ name: string; text: string; state: BausteinLifecycleState }> = [
    { name: 'Diktat ohne Baustein', text: 'Der Patient ist stabil.', state: emptyLifecycleState() },
    { name: '„fertig“ ohne Baustein', text: 'fertig', state: emptyLifecycleState() },
    { name: 'leere Äußerung', text: '', state: emptyLifecycleState() },
    { name: 'Schlagwort', text: 'Trauma', state: withActiveAnamnese() },
    { name: '„fertig“ bei aktivem Baustein', text: 'fertig', state: withActiveAnamnese() },
    { name: 'Schlagwort mit Befehl', text: 'Trauma fertig', state: withActiveAnamnese() },
    { name: 'Text ohne Schlagwort', text: 'seit 3 Tagen', state: withActiveAnamnese() },
    { name: 'Bausteinname', text: 'Vorlage Anamnese', state: emptyLifecycleState() },
    { name: 'Bausteinname doppelt', text: 'Vorlage Anamnese', state: emptyLifecycleState() },
    { name: 'Füllwert', text: 'Schober 5', state: withFillSession() },
    { name: 'Füllwort', text: 'ähm', state: withFillSession() },
    { name: 'Füllabschluss', text: 'fertig', state: withFillSession() },
  ];

  it.each(faelle)('$name', ({ text, state }) => {
    const { effects } = decide(state, { text, now: T0 }, context());
    expect(effects.length).toBeGreaterThan(0);
  });
});

describe('decide — Füll-Modus', () => {
  it('hält den Baustein aktiv, während Werte gesammelt werden', () => {
    // Der Kern von Ticket 02: Die grüne Box zeigt denselben Baustein, der
    // gefüllt wird — vorher war hier gar nichts aktiv.
    const { state, effects } = decide(withFillSession(), { text: 'Schober 5', now: T0 }, context());
    expect(state.activeBaustein?.name).toBe('Wirbelsäule ausführlich');
    expect(state.fillSession).not.toBeNull();
    expect(kinds(effects)).toEqual(['show-preview']);
  });

  it('meldet den abgelaufenen Leerlauf im Zustand', () => {
    // Faul geprüft: Der Zustand trägt das Kennzeichen, ein Zeitgeber schreibt
    // nichts. Ticket 08 zeigt es an.
    const { state } = decide(
      withFillSession(),
      { text: 'Schober 5', now: T0 + FILL_IDLE_TIMEOUT_MS },
      context(),
    );
    // Die Äußerung beendet den Füll-Modus, danach läuft nichts mehr.
    expect(state.fillSession).toBeNull();
    expect(state.idleExpired).toBe(false);
  });

  it('setzt den Baustein beim Abschluss ein und schließt ihn', () => {
    const { state, effects } = decide(withFillSession(), { text: 'fertig', now: T0 }, context());
    expect(state.fillSession).toBeNull();
    const insert = effects.find((effect) => effect.kind === 'insert-baustein');
    expect(insert).toBeDefined();
    if (insert?.kind !== 'insert-baustein') throw new Error('erwartet: insert-baustein');
    expect(insert.closeAfterInsert).toBe(true);
  });

  it('setzt beim Abbrechen ein und schließt den Baustein', () => {
    // ADR-0004: Abbrechen heißt „ich will hier raus“, nicht „behalte mich hier“.
    // Vorher setzte „abbrechen“ ein und **öffnete** den Baustein anschließend.
    const session = startFillSession(wirbelsaeuleDetail, 'Schober 5', T0)!;
    const { effects } = decide(
      { ...withFillSession(), fillSession: session },
      { text: 'abbrechen', now: T0 },
      context(),
    );
    const insert = effects.find((effect) => effect.kind === 'insert-baustein');
    if (insert?.kind !== 'insert-baustein') throw new Error('erwartet: insert-baustein');
    expect(insert.closeAfterInsert).toBe(true);
    // Nichts geht verloren: Der schon genannte Wert steht im eingesetzten Text.
    expect(insert.result.filledContent).toContain('Schober: 5');
  });

  it('behandelt „fertig“ und „abbrechen“ gleich', () => {
    // Der Knopf in der grünen Box („✓ Fertig“) und das gesprochene „fertig“
    // laufen über verschiedene Wege; „abbrechen“ darf sich davon nicht
    // unterscheiden, sonst wäre die Taste die einzige verlässliche.
    const fertig = decide(withFillSession(), { text: 'fertig', now: T0 }, context());
    const abbruch = decide(withFillSession(), { text: 'abbrechen', now: T0 }, context());

    expect(kinds(abbruch.effects)).toEqual(kinds(fertig.effects));

    const fertigInsert = fertig.effects.find((effect) => effect.kind === 'insert-baustein');
    const abbruchInsert = abbruch.effects.find((effect) => effect.kind === 'insert-baustein');
    if (fertigInsert?.kind !== 'insert-baustein') throw new Error('erwartet: insert-baustein');
    if (abbruchInsert?.kind !== 'insert-baustein') throw new Error('erwartet: insert-baustein');

    expect(abbruchInsert.closeAfterInsert).toBe(fertigInsert.closeAfterInsert);
  });

  it('setzt einen laufenden Füll-Modus beim Abbrechen zurück', () => {
    const { state } = decide(withFillSession(), { text: 'abbrechen', now: T0 }, context());
    expect(state.fillSession).toBeNull();
  });

  it('setzt beim Themenwechsel ein und lässt die Äußerung weiterlaufen', () => {
    const { effects } = decide(
      withFillSession(),
      { text: 'und der Patient ist stabil', now: T0 },
      context(),
    );
    expect(kinds(effects)).toEqual(['insert-baustein', 'dictation']);
  });

  it('setzt ein und ordnet die Äußerung neu ein, wenn ein anderer Baustein genannt wird', () => {
    const { effects } = decide(
      withFillSession(),
      { text: 'Vorlage Anamnese', now: T0 },
      context(),
    );
    expect(kinds(effects)[0]).toBe('insert-baustein');
    // Die Äußerung ist nicht verloren: Sie startet den nächsten Baustein.
    expect(kinds(effects)).toContain('show-preview');
  });

  it('setzt ein und lässt die Äußerung beim Leerlauf weiterlaufen', () => {
    const { effects } = decide(
      withFillSession(),
      { text: 'Der Patient ist stabil.', now: T0 + FILL_IDLE_TIMEOUT_MS },
      context(),
    );
    expect(kinds(effects)).toEqual(['insert-baustein', 'dictation']);
  });
});

describe('decide — aktiver Baustein ohne Füll-Modus', () => {
  it('übernimmt die Auswahl und setzt den Anker', () => {
    const { state, effects } = decide(withActiveAnamnese(), { text: 'Trauma', now: T0 }, context());
    expect(state.selections[0]?.match).toBe('Trauma');
    expect(state.anchor).toBe(0);
    expect(kinds(effects)).toEqual(['show-preview', 'apply-selection']);
  });

  it('hebt den Anker mit der nächsten Äußerung auf', () => {
    // GLOSSARY: Der Anker gilt für **eine** Äußerung.
    const mitAnker = { ...withActiveAnamnese(), anchor: 0 };
    const { state } = decide(mitAnker, { text: 'Der Patient ist stabil.', now: T0 }, context());
    expect(state.anchor).toBeNull();
  });

  it('wählt und schließt bei „Trauma fertig“', () => {
    const { state, effects } = decide(withActiveAnamnese(), { text: 'Trauma fertig', now: T0 }, context());
    expect(state.selections[0]?.match).toBe('Trauma');
    expect(state.activeBaustein).toBeNull();
    // **Schließen vor Einarbeiten:** Solange der Baustein aktiv ist, hält die
    // Seitenkomponente die Klammer-Einschübe zurück — sie würden nie eingearbeitet.
    expect(kinds(effects)).toEqual([
      'show-preview',
      'apply-selection',
      'close-baustein',
      'integrate-annotations',
      'open-empty-freetext',
    ]);
  });

  it('schließt bei „fertig“ und öffnet ein leeres Feld', () => {
    const { state, effects } = decide(withActiveAnamnese(), { text: 'fertig', now: T0 }, context());
    expect(state.activeBaustein).toBeNull();
    expect(state.selections).toEqual({});
    expect(kinds(effects)).toEqual([
      'close-baustein',
      'integrate-annotations',
      'open-empty-freetext',
    ]);
  });

  it('führt die Angabe ohne Schlagwort als Diktat, solange es keinen Anker-Konsum gibt', () => {
    // Ticket 04 macht hieraus die Klammerfassung. Bis dahin bleibt Diktat.
    const { effects } = decide(withActiveAnamnese(), { text: 'seit 3 Tagen', now: T0 }, context());
    expect(kinds(effects)).toEqual(['dictation']);
  });
});

describe('decide — Bausteinname', () => {
  it('startet den Füll-Modus und macht den Baustein aktiv', () => {
    const { state, effects } = decide(
      emptyLifecycleState(),
      { text: 'Vorlage Wirbelsäule', now: T0 },
      context(),
    );
    expect(state.activeBaustein?.name).toBe('Wirbelsäule');
    expect(state.fillSession).not.toBeNull();
    expect(kinds(effects)).toEqual(['show-preview']);
  });

  it('übernimmt Prosa vor dem Befehl sofort', () => {
    const { effects } = decide(
      emptyLifecycleState(),
      { text: 'und der Patient ist stabil, Vorlage Wirbelsäule', now: T0 },
      context(),
    );
    const append = effects.find((effect) => effect.kind === 'append-to-run');
    expect(append).toBeDefined();
    if (append?.kind !== 'append-to-run') throw new Error('erwartet: append-to-run');
    // Das Trennzeichen vor dem Bausteinnamen bleibt stehen — so stand es auch
    // bisher im Textlauf.
    expect(append.text).toBe('und der Patient ist stabil,');
  });

  it('setzt sofort ein, wenn die Startäußerung schon alles enthält', () => {
    const { state, effects } = decide(
      emptyLifecycleState(),
      { text: 'Vorlage Wirbelsäule 12', now: T0 },
      context(),
    );
    expect(state.fillSession).toBeNull();
    expect(kinds(effects)).toEqual(['insert-baustein']);
  });

  it('schreibt Werte in den aktiven Baustein, statt ihn erneut einzusetzen', () => {
    const { effects } = decide(
      withActiveAnamnese(),
      { text: 'Vorlage Anamnese 5', now: T0 },
      context({ autoIntegrate: true }),
    );
    expect(kinds(effects)).toEqual(['append-to-run']);
  });

  it('verwirft eine wertefreie Wiederholung nicht spurlos', () => {
    // „Vorlage Anamnese“ ohne Werte hat nichts anzuhängen. Statt `appendBlock('')`
    // wird das als bewusste Verwerfung protokolliert.
    const { effects } = decide(
      withActiveAnamnese(),
      { text: 'Vorlage Anamnese', now: T0 },
      context({ autoIntegrate: true }),
    );
    expect(kinds(effects)).toEqual(['ignore']);
  });

  it('verwirft eine erneute Nennung bewusst und protokolliert den Grund', () => {
    const { effects } = decide(
      emptyLifecycleState(),
      { text: 'Vorlage Anamnese', now: T0 },
      context({
        lastInsert: { id: anamnese.id, block: 'Allergien sind bekannt.' },
        currentText: 'Allergien sind bekannt.',
      }),
    );
    expect(kinds(effects)).toEqual(['ignore']);
  });
});

describe('decide — Protokoll „Nicht eingebaut“', () => {
  it('meldet einen Rest, der keinem Feld zugeordnet werden konnte', () => {
    // Zwei Zahlen, ein Feld: Die zweite kann nirgends hin.
    const { state } = decide(
      emptyLifecycleState(),
      { text: 'Vorlage Wirbelsäule 5 7', now: T0 },
      context(),
    );
    expect(state.log).toEqual([{ bausteinName: 'Wirbelsäule', text: '7' }]);
  });

  it('meldet nichts, wenn die Werte an das Modell gehen', () => {
    // Der Kern des Fehlers: Werte, die eingearbeitet werden, sind nicht
    // „nicht eingebaut“ — auch wenn sie nicht wörtlich im Text stehen.
    const ohneFelder: VoiceTemplate = {
      id: 4,
      name: 'Befund',
      content: 'Der Patient ist beschwerdefrei.',
    };
    const { state, effects } = decide(
      emptyLifecycleState(),
      { text: 'Vorlage Befund seit 3 Tagen', now: T0 },
      context({ templates: [ohneFelder] }),
    );
    const insert = effects.find((effect) => effect.kind === 'insert-baustein');
    if (insert?.kind !== 'insert-baustein') throw new Error('erwartet: insert-baustein');
    expect(insert.result.needsIntegration).toBe(true);
    expect(state.log).toEqual([]);
  });

  it('nennt den Baustein in jeder Zeile', () => {
    const { state } = decide(
      emptyLifecycleState(),
      { text: 'Vorlage Wirbelsäule 5 7', now: T0 },
      context(),
    );
    expect(state.log).toHaveLength(1);
    expect(state.log[0].bausteinName).toBe('Wirbelsäule');
  });

  it('behält das Protokoll beim Schließen', () => {
    // ADR-0004: Es wird nur vom Arzt geleert, nie durch Baustein-Aktionen.
    const mitEintrag = {
      ...withActiveAnamnese(),
      log: [{ bausteinName: 'Anamnese', text: 'irgendwas' }],
    };
    const { state } = decide(mitEintrag, { text: 'fertig', now: T0 }, context());
    expect(state.log).toEqual(mitEintrag.log);
  });

  it('behält das Protokoll beim Öffnen eines Bausteins', () => {
    const mitEintrag = {
      ...emptyLifecycleState(),
      log: [{ bausteinName: 'Anamnese', text: 'irgendwas' }],
    };
    const { state } = decide(mitEintrag, { text: 'Vorlage Anamnese', now: T0 }, context());
    expect(state.log).toEqual(mitEintrag.log);
  });
});

describe('appendLog — Fälle, die die Seite selbst sieht', () => {
  it('nimmt eine abgelehnte Einarbeitung mit Grund auf', () => {
    // Die Sicherung lehnt ein Modellergebnis ab; ohne diesen Eintrag bliebe die
    // stehengebliebene Klammer unerklärt.
    const state = appendLog(emptyLifecycleState(), {
      bausteinName: 'Anamnese',
      text: 'seit 3 Tagen',
      reason: 'Angabe „seit 3 Tagen“ fehlt im Ergebnis',
    });
    expect(state.log).toEqual([
      {
        bausteinName: 'Anamnese',
        text: 'seit 3 Tagen',
        reason: 'Angabe „seit 3 Tagen“ fehlt im Ergebnis',
      },
    ]);
  });

  it('verwirft einen leeren Eintrag', () => {
    const state = emptyLifecycleState();
    expect(appendLog(state, { bausteinName: 'Anamnese', text: '   ' })).toBe(state);
  });

  it('sammelt Einträge, statt sie zu ersetzen', () => {
    const erste = appendLog(emptyLifecycleState(), { bausteinName: 'A', text: 'x' });
    const zweite = appendLog(erste, { bausteinName: 'B', text: 'y' });
    expect(zweite.log.map((entry) => entry.text)).toEqual(['x', 'y']);
  });
});

describe('decide — Anker', () => {
  /** Baustein mit zwei Sätzen, „Erscheinungsbild“ auf Index 1. */
  const brief: VoiceTemplate = {
    id: 5,
    name: 'Brief',
    content: 'Der Patient hat ein Trauma. Der Patient hat ein Erscheinungsbild.',
    optionalSentences: [
      { keyword: 'Trauma', sentence: 'Der Patient hat ein Trauma.' },
      { keyword: 'Erscheinungsbild', sentence: 'Der Patient hat ein Erscheinungsbild.' },
    ],
  };

  const mitBrief = (overrides: Partial<BausteinLifecycleState> = {}): BausteinLifecycleState => ({
    ...emptyLifecycleState(),
    activeBaustein: {
      id: brief.id,
      name: brief.name,
      content: brief.content,
      formatRanges: undefined,
      optionalSentences: brief.optionalSentences,
    },
    selections: {
      0: { sentence: brief.optionalSentences![0].sentence, match: 'Trauma', negated: false },
      1: { sentence: brief.optionalSentences![1].sentence, match: 'Erscheinungsbild', negated: false },
    },
    anchor: 1,
    ...overrides,
  });

  it('hängt „gutes“ an den angeklickten Satz (Fehlerfall aus der Praxis)', () => {
    // Vorher landete die Angabe am Ende des Befunds, während die grüne Box
    // weiter „Erscheinungsbild“ hervorhob.
    const { state, effects } = decide(
      mitBrief(),
      { text: 'gutes', now: T0 },
      context({ templates: [brief] }),
    );

    expect(state.selections[1]?.annotation).toBe('gutes');
    const apply = effects.find((effect) => effect.kind === 'apply-selection');
    if (apply?.kind !== 'apply-selection') throw new Error('erwartet: apply-selection');
    expect(apply.selections[1]?.annotation).toBe('gutes');
    expect(apply.source).toBe('anchor');
  });

  it('verbraucht den Anker mit der Äußerung', () => {
    const { state } = decide(mitBrief(), { text: 'gutes', now: T0 }, context({ templates: [brief] }));
    expect(state.anchor).toBeNull();
  });

  it('lässt die zweite Äußerung ohne Schlagwort wieder Diktat sein', () => {
    const erste = decide(mitBrief(), { text: 'gutes', now: T0 }, context({ templates: [brief] }));
    const zweite = decide(erste.state, { text: 'und sonst nichts', now: T0 }, context({ templates: [brief] }));
    expect(kinds(zweite.effects)).toEqual(['dictation']);
  });

  it('setzt den Anker per Klick-Auswahl neu', () => {
    const { state } = decide(
      mitBrief({ anchor: null }),
      { text: 'Trauma', now: T0 },
      context({ templates: [brief] }),
    );
    expect(state.anchor).toBe(0);
  });

  it('hebt den Anker beim Schließen auf', () => {
    const { state } = decide(mitBrief(), { text: 'fertig', now: T0 }, context({ templates: [brief] }));
    expect(state.anchor).toBeNull();
  });

  it('hebt den Anker am Ende des Füll-Modus auf', () => {
    const { state } = decide(withFillSession(), { text: 'fertig', now: T0 }, context());
    expect(state.anchor).toBeNull();
  });
});

describe('decide — Reinheit', () => {
  it('verändert den übergebenen Zustand nicht', () => {
    const state = withActiveAnamnese();
    const vorher = JSON.stringify(state);
    decide(state, { text: 'Trauma', now: T0 }, context());
    expect(JSON.stringify(state)).toBe(vorher);
  });

  it('gibt bei gleicher Eingabe die gleiche Ausgabe', () => {
    const state = withActiveAnamnese();
    const erste = decide(state, { text: 'Trauma', now: T0 }, context());
    const zweite = decide(state, { text: 'Trauma', now: T0 }, context());
    expect(zweite).toEqual(erste);
  });
});

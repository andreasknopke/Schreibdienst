/**
 * Tests für die optionalen Sätze (`lib/templateOptionalSentences`).
 *
 * Abgesichert wird das Checklisten-Konzept: Schlagwort → Satz, Varianten für
 * Verneinungen, tolerante Erkennung verhörter Wörter — und seit S4 das Einsetzen
 * **je Abschnitt** (ADR 0003) statt gesammelt am Ende.
 */
import {
  applyOptionalUtterance,
  appendOptionalSentenceBlock,
  buildOptionalSentenceBlocks,
  cycleOptionalSelection,
  findOptionalSentenceLine,
  groupOptionalSentences,
  insertOptionalSentenceBlocks,
  keywordSelection,
  matchAllOptionalSentences,
  matchOptionalSentence,
  optionalClickOptions,
  optionalSentenceInfos,
  optionalSentenceTriggers,
  parseOptionalSentences,
  patchOptionalSentenceLines,
  replaceOptionalSentenceBlocks,
  sanitizeOptionalSentences,
  selectedAnnotations,
  selectedClickOptionIndex,
  serializeOptionalSentences,
  triggerHint,
  type OptionalSelection,
  type OptionalSentence,
} from '@/lib/templateOptionalSentences';

/** Kürzel für eine Auswahl im Test (nur der Satz ist meist interessant). */
function selection(sentence: string, extra: Partial<OptionalSelection> = {}): OptionalSelection {
  return { sentence, match: '', negated: false, ...extra };
}

const anamnese: OptionalSentence[] = [
  { keyword: 'Trauma', sentence: 'Der Patient berichtet über ein vorausgegangenes Trauma.' },
  { keyword: 'Belastungsschmerz', sentence: 'Belastungsabhängige Beschwerden werden angegeben.' },
  {
    keyword: 'Allergien',
    sentence: 'Allergien sind bekannt.',
    variants: [{ match: 'keine Allergien', sentence: 'Allergien werden verneint.', negated: true }],
  },
];

describe('sanitizeOptionalSentences', () => {
  it('trimmt und zieht Leerzeichen zusammen', () => {
    const result = sanitizeOptionalSentences([
      { keyword: '  Keine   Allergien ', sentence: ' Allergien  werden  verneint. ' },
    ]);
    expect(result).toEqual([{ keyword: 'Keine Allergien', sentence: 'Allergien werden verneint.' }]);
  });

  it('verwirft Einträge ohne Schlagwort oder Satz', () => {
    expect(
      sanitizeOptionalSentences([
        { keyword: '', sentence: 'Satz' },
        { keyword: 'Trauma', sentence: '   ' },
        { keyword: 'Infekt', sentence: 'Infekt wird ausgeschlossen.' },
      ]),
    ).toEqual([{ keyword: 'Infekt', sentence: 'Infekt wird ausgeschlossen.' }]);
  });

  it('verwirft doppelte Schlagwörter (erstes gewinnt, Groß-/Kleinschreibung egal)', () => {
    const result = sanitizeOptionalSentences([
      { keyword: 'Trauma', sentence: 'A.' },
      { keyword: 'trauma', sentence: 'B.' },
    ]);
    expect(result).toEqual([{ keyword: 'Trauma', sentence: 'A.' }]);
  });

  it('bereinigt Varianten und verwirft sie, wenn der Auslöser dem Schlagwort entspricht', () => {
    const result = sanitizeOptionalSentences([
      {
        keyword: 'Allergien',
        sentence: 'Allergien sind bekannt.',
        variants: [
          { match: 'keine Allergien', sentence: 'Allergien werden verneint.' },
          { match: 'Allergien', sentence: 'Doppelt – verworfen.' },
          { match: '', sentence: 'Ohne Auslöser – verworfen.' },
          { match: 'keine allergien', sentence: 'Doppelt – verworfen.' },
        ],
      },
    ]);
    expect(result).toEqual([
      {
        keyword: 'Allergien',
        sentence: 'Allergien sind bekannt.',
        variants: [{ match: 'keine Allergien', sentence: 'Allergien werden verneint.' }],
      },
    ]);
  });

  it('liefert eine leere Liste für Nicht-Arrays', () => {
    expect(sanitizeOptionalSentences(null)).toEqual([]);
    expect(sanitizeOptionalSentences('Trauma')).toEqual([]);
    expect(sanitizeOptionalSentences({ keyword: 'Trauma' })).toEqual([]);
  });

  it('behält eine markierte Verneinung auch ohne Satz, andere Varianten nicht', () => {
    const result = sanitizeOptionalSentences([
      {
        keyword: 'Trauma',
        sentence: 'Der Patient berichtet über ein Trauma.',
        variants: [
          { match: 'kein Trauma', sentence: '', negated: true },
          { match: 'kein Unfall', sentence: '' },
        ],
      },
    ]);
    expect(result).toEqual([
      {
        keyword: 'Trauma',
        sentence: 'Der Patient berichtet über ein Trauma.',
        variants: [{ match: 'kein Trauma', sentence: '', negated: true }],
      },
    ]);
  });

  it('behält je Eintrag nur die erste Verneinungs-Markierung', () => {
    const result = sanitizeOptionalSentences([
      {
        keyword: 'Trauma',
        sentence: 'Satz.',
        variants: [
          { match: 'kein Trauma', sentence: 'A.', negated: true },
          { match: 'ohne Trauma', sentence: 'B.', negated: true },
        ],
      },
    ]);
    expect(result[0].variants).toEqual([
      { match: 'kein Trauma', sentence: 'A.', negated: true },
      { match: 'ohne Trauma', sentence: 'B.' },
    ]);
  });

  it('ignoriert ein falsches `negated`-Flag', () => {
    const result = sanitizeOptionalSentences([
      {
        keyword: 'Trauma',
        sentence: 'Satz.',
        variants: [{ match: 'kein Trauma', sentence: 'A.', negated: 'ja' }],
      },
    ]);
    expect(result[0].variants).toEqual([{ match: 'kein Trauma', sentence: 'A.' }]);
  });
});

describe('parse / serialize', () => {
  it('überlebt einen JSON-Round-Trip', () => {
    const json = serializeOptionalSentences(anamnese)!;
    expect(parseOptionalSentences(json)).toEqual(anamnese);
  });

  it('liefert null für eine leere Liste', () => {
    expect(serializeOptionalSentences([])).toBeNull();
    expect(serializeOptionalSentences([{ keyword: '', sentence: '' }])).toBeNull();
  });

  it('verträgt kaputtes JSON und fehlende Werte', () => {
    expect(parseOptionalSentences('{nicht json')).toEqual([]);
    expect(parseOptionalSentences(null)).toEqual([]);
    expect(parseOptionalSentences(undefined)).toEqual([]);
  });
});

describe('optionalSentenceTriggers', () => {
  it('nennt das Schlagwort zuerst, dann die Varianten', () => {
    expect(optionalSentenceTriggers(anamnese[2]).map((t) => t.match)).toEqual([
      'Allergien',
      'keine Allergien',
    ]);
  });
});

describe('matchOptionalSentence', () => {
  it('erkennt ein einzelnes Schlagwort', () => {
    expect(matchOptionalSentence(anamnese, 'Trauma')).toEqual({
      index: 0,
      sentence: 'Der Patient berichtet über ein vorausgegangenes Trauma.',
      match: 'Trauma',
      negated: false,
    });
  });

  it('ignoriert Groß-/Kleinschreibung und Satzzeichen', () => {
    expect(matchOptionalSentence(anamnese, 'trauma.')?.index).toBe(0);
  });

  it('erkennt einen längeren Satz, der das Schlagwort enthält', () => {
    expect(matchOptionalSentence(anamnese, 'Der Patient hatte ein Trauma')?.index).toBe(0);
  });

  it('bevorzugt den spezifischeren Auslöser (Variante schlägt Schlagwort)', () => {
    const hit = matchOptionalSentence(anamnese, 'Keine Allergien');
    expect(hit?.index).toBe(2);
    expect(hit?.sentence).toBe('Allergien werden verneint.');
    expect(hit?.match).toBe('keine Allergien');
  });

  it('meldet die Herkunft des Treffers (Verneinung, Variantennummer)', () => {
    const hit = matchOptionalSentence(anamnese, 'keine Allergien');
    expect(hit?.negated).toBe(true);
    expect(hit?.variantNumber).toBe(1);
    // Das reine Schlagwort ist keine Verneinung und trägt keine Nummer.
    expect(matchOptionalSentence(anamnese, 'Allergien')?.negated).toBe(false);
    expect(matchOptionalSentence(anamnese, 'Allergien')?.variantNumber).toBeUndefined();
  });

  it('nimmt bei alleiniger Nennung den Standardsatz', () => {
    expect(matchOptionalSentence(anamnese, 'Allergien')?.sentence).toBe('Allergien sind bekannt.');
  });

  it('erkennt Plural/Beugung über den Wortstamm', () => {
    expect(matchOptionalSentence(anamnese, 'Belastungsschmerzen')?.index).toBe(1);
  });

  it('bevorzugt bei Beugungs-Gleichstand den längeren Auslöser', () => {
    // „Schmerz“ und „Schmerzen“ passen gegenseitig aufeinander; ohne dieses
    // Kriterium entschied die Listenreihenfolge (hier käme „Schmerz“).
    const beugung: OptionalSentence[] = [
      { keyword: 'Schmerz', sentence: 'Es besteht ein Schmerz.' },
      { keyword: 'Schmerzen', sentence: 'Es bestehen Schmerzen.' },
    ];
    expect(matchOptionalSentence(beugung, 'Schmerzen')?.sentence).toBe('Es bestehen Schmerzen.');
    expect(matchOptionalSentence(beugung, 'Schmerz')?.sentence).toBe('Es besteht ein Schmerz.');
  });

  it('toleriert ein verhörtes Wort', () => {
    // „Trama“ statt „Trauma“ – eine Editier-Operation.
    expect(matchOptionalSentence(anamnese, 'Trama')?.index).toBe(0);
  });

  it('liefert null, wenn nichts passt', () => {
    expect(matchOptionalSentence(anamnese, 'der Patient ist stabil')).toBeNull();
    expect(matchOptionalSentence(anamnese, '')).toBeNull();
    expect(matchOptionalSentence([], 'Trauma')).toBeNull();
  });

  it('stimmt mit der Einzel-Auswertung der Mehrfach-Suche überein', () => {
    // Zwei Funktionen, eine Regel: Wenn sie auseinanderlaufen, ist hier Alarm.
    for (const utterance of [
      'Trauma',
      'Keine Allergien',
      'Der Patient hatte ein Trauma',
      'Belastungsschmerzen',
    ]) {
      const single = matchOptionalSentence(anamnese, utterance);
      const all = matchAllOptionalSentences(anamnese, utterance);
      expect(all).toHaveLength(1);
      expect(all[0].index).toBe(single?.index);
      expect(all[0].match).toBe(single?.match);
    }
  });
});

/**
 * Schnelles Diktat: mehrere Sprechweisen in einer Äußerung. Die Einzel-Suche
 * liefert bewusst nur den spezifischsten Treffer und verschluckt den Rest.
 */
describe('applyOptionalUtterance / matchAllOptionalSentences', () => {
  const liste: OptionalSentence[] = [
    { keyword: 'Schlafstörungen', sentence: 'Es bestehen Schlafstörungen.' },
    {
      keyword: 'Allergien',
      sentence: 'Allergien sind bekannt.',
      variants: [{ match: 'keine Allergien', sentence: 'Allergien werden verneint.', negated: true }],
    },
    { keyword: 'Trauma', sentence: 'Der Patient berichtet über ein Trauma.' },
  ];

  it('findet alle Sprechweisen einer Äußerung', () => {
    const matches = matchAllOptionalSentences(liste, 'Schlafstörungen keine allergien Trauma');
    expect(matches.map((match) => match.index)).toEqual([0, 1, 2]);
    expect(matches.map((match) => match.match)).toEqual([
      'Schlafstörungen',
      'keine Allergien',
      'Trauma',
    ]);
  });

  it('liefert die Treffer in Ansage-Reihenfolge, nicht in Listenreihenfolge', () => {
    const matches = matchAllOptionalSentences(liste, 'Trauma keine allergien Schlafstörungen');
    expect(matches.map((match) => match.index)).toEqual([2, 1, 0]);
  });

  it('nimmt einen abgetrennten Befehl aus dem Rest heraus', () => {
    const result = applyOptionalUtterance(
      liste,
      {},
      'Schlafstörungen keine allergien Trauma fertig',
      { isCommand: (text) => text === 'fertig' },
    );
    expect(result.remainder).toBe('fertig');
    // „fertig“ darf NICHT als Zusatzangabe am Trauma-Satz landen.
    expect(result.matches[2].annotation).toBeUndefined();
  });

  it('trennt die Zusatzangabe vom Befehl davor', () => {
    const result = applyOptionalUtterance(liste, {}, 'Trauma seit 3 Tagen fertig', {
      isCommand: (text) => text === 'fertig',
    });
    expect(result.matches[0].annotation).toBe('seit 3 Tagen');
    expect(result.remainder).toBe('fertig');
  });

  it('hängt Text nach dem Schlagwort an dessen Treffer', () => {
    // Der Kern: „seit 3 Wochen“ gehört zu „Trauma“, nicht ans Ende.
    const result = applyOptionalUtterance(liste, {}, 'Trauma seit 3 Wochen');
    expect(result.matches[0].annotation).toBe('seit 3 Wochen');
    expect(result.remainder).toBe('');
    expect(result.selections[2].annotation).toBe('seit 3 Wochen');
  });

  it('entfernt die Trenn-Satzzeichen aus der Angabe', () => {
    const result = applyOptionalUtterance(liste, {}, 'Trauma seit 3 Wochen, keine allergien');
    expect(result.matches[0].annotation).toBe('seit 3 Wochen');
    expect(result.matches[1].annotation).toBeUndefined();
  });

  it('gibt jedem Treffer seine eigene Angabe', () => {
    const result = applyOptionalUtterance(
      liste,
      {},
      'Schlafstörungen seit 3 wochen keine allergien Trauma seit 3 tagen',
    );
    expect(result.matches.map((match) => match.annotation)).toEqual([
      'seit 3 wochen',
      undefined,
      'seit 3 tagen',
    ]);
  });

  it('lässt Text vor dem ersten Auslöser im Rest', () => {
    const result = applyOptionalUtterance(liste, {}, 'und der Patient ist stabil Trauma');
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].annotation).toBeUndefined();
    expect(result.remainder).toBe('und der Patient ist stabil');
  });

  /**
   * Vorangestellte Angaben („**gutes** Erscheinungsbild“).
   *
   * Fehlerbild: Der Text zwischen zwei Auslösern ging komplett an den
   * **vorangehenden**. Bei „kein Trauma, gutes Erscheinungsbild“ klebte „gutes“
   * damit am Trauma-Satz — der Bild-Satz bekam gar nichts.
   *
   * Signal ist das Komma: Was davor steht, gehört zum vorangehenden Satz („Trauma
   * seit 3 Tagen“), was dahinter steht, zum **nächsten** („gutes“).
   */
  describe('vorangestellte Angabe', () => {
    const brief: OptionalSentence[] = [
      {
        keyword: 'Trauma',
        sentence: 'Der Patient hat ein Trauma.',
        variants: [
          { match: 'kein Trauma', sentence: 'Der Patient hat kein Trauma.', negated: true },
        ],
      },
      { keyword: 'Erscheinungsbild', sentence: 'Der Patient hat ein Erscheinungsbild.' },
    ];

    it('hängt sie an den Satz, zu dem sie gehört (der Fall aus der Praxis)', () => {
      const result = applyOptionalUtterance(brief, {}, 'kein trauma, gutes erscheinungsbild');
      expect(result.matches.map((match) => match.annotation)).toEqual([undefined, 'gutes']);
      expect(result.selections[1].annotation).toBe('gutes');
    });

    it('trennt nachgestellte und vorangestellte Angabe korrekt', () => {
      const result = applyOptionalUtterance(
        brief,
        {},
        'trauma seit 3 tagen, gutes erscheinungsbild',
      );
      expect(result.matches.map((match) => match.annotation)).toEqual(['seit 3 tagen', 'gutes']);
    });

    it('führt beide Angaben eines Satzes in der Reihenfolge des Gesagten zusammen', () => {
      const result = applyOptionalUtterance(
        brief,
        {},
        'trauma, gutes erscheinungsbild, seit 2 jahren',
      );
      expect(result.matches[0].annotation).toBeUndefined();
      expect(result.matches[1].annotation).toBe('gutes seit 2 jahren');
    });

    it('behält die nachgestellte Angabe ohne Komma (bisheriges Verhalten)', () => {
      // Ohne Trennzeichen ist nicht entscheidbar, wem der Text gehört. Es bleibt
      // beim vorangehenden Satz — das ist das langjährige Verhalten.
      const result = applyOptionalUtterance(brief, {}, 'kein trauma gutes erscheinungsbild');
      expect(result.matches.map((match) => match.annotation)).toEqual(['gutes', undefined]);
    });

    it('behält eine Angabe vor dem ersten Auslöser im Rest', () => {
      // Bewusst nicht als vorangestellte Angabe gewertet: Sonst würde „und der
      // Patient ist stabil“ vor einem Schlagwort zur Klammer-Angabe.
      const result = applyOptionalUtterance(brief, {}, 'gutes erscheinungsbild, kein trauma');
      expect(result.matches[0].annotation).toBeUndefined();
      expect(result.remainder).toBe('gutes');
    });
  });

  it('verbraucht jedes Wort nur einmal (spezifischster Auslöser zuerst)', () => {
    // Die Verneinung belegt beide Wörter, das Schlagwort „Allergien“ bleibt leer.
    const result = applyOptionalUtterance(liste, {}, 'keine allergien');
    expect(result.matches).toHaveLength(1);
    expect(result.matches[0].match).toBe('keine Allergien');
    expect(result.matches[0].negated).toBe(true);
    expect(result.remainder).toBe('');
  });

  it('nimmt die spezifischere Sprechweise, wenn beide daneben stehen', () => {
    const result = applyOptionalUtterance(liste, {}, 'Allergien keine allergien Trauma');
    expect(result.matches.map((match) => match.match)).toEqual([
      'Allergien',
      'keine Allergien',
      'Trauma',
    ]);
    // Letzte Ansage gewinnt: Der Punkt steht auf „verneint“.
    expect(result.selections[1]).toMatchObject({ negated: true, variantNumber: 1 });
  });

  it('erhält eine bereits gesetzte Auswahl', () => {
    const before = { 2: keywordSelection(liste[2]) };
    const result = applyOptionalUtterance(liste, before, 'Schlafstörungen');
    expect(result.selections[2]).toEqual(before[2]);
    expect(result.selections[0]).toMatchObject({ match: 'Schlafstörungen' });
  });

  it('liefert Positionen, die auf den Originaltext zeigen', () => {
    const utterance = 'Trauma seit 3 Wochen';
    const [match] = matchAllOptionalSentences(liste, utterance);
    expect(utterance.slice(match.start, match.end)).toBe('Trauma');
  });

  it('verträgt leere Äußerungen und leere Listen', () => {
    expect(applyOptionalUtterance(liste, {}, '   ').matches).toEqual([]);
    expect(applyOptionalUtterance([], {}, 'Trauma').matches).toEqual([]);
    expect(applyOptionalUtterance([], {}, 'Trauma').remainder).toBe('Trauma');
  });

  it('verwechselt eine Beugung nicht mit einem anderen Punkt', () => {
    // „Schlafstörungen“ ist Präfix von „Schlafstörungen“; „Schlafstörung“ soll
    // denselben Punkt treffen, „Schlafzimmer“ nicht.
    expect(matchAllOptionalSentences(liste, 'Schlafstörung').map((m) => m.index)).toEqual([0]);
    expect(matchAllOptionalSentences(liste, 'Schlafzimmer')).toEqual([]);
  });
});

/**
 * Mehrdeutigkeit durch **Beugung**.
 *
 * Stehen ein Grundwort und seine Beugung beide in der Liste („Schmerz“ und
 * „Schmerzen“), passen die Schlagwörter gegenseitig auf beide Ansagen: „Schmerz“
 * ist Präfix von „schmerzen“, also trifft der Auslöser „Schmerz“ die Ansage
 * „Schmerzen“ ebenfalls — und umgekehrt.
 *
 * Vorher entschied dann allein die **Listenreihenfolge**: Wer zuerst eingetragen
 * war, gewann (meist das kürzere, allgemeinere Wort). Gemessen an 12 typischen
 * Paaren war das in **allen** Fällen der erste Eintrag. Sagte der Arzt also
 * „Schmerzen“, kam der Satz von „Schmerz“ — ein stiller Falschtreffer.
 *
 * Jetzt entscheidet die **Länge des Auslösers**: Der spezifischere gewinnt.
 */
describe('Beugungs-Mehrdeutigkeit: der spezifischere Auslöser gewinnt', () => {
  /** Grundwort zuerst — genau die Reihenfolge, die den Fehler ausgelöst hat. */
  const beugung: OptionalSentence[] = [
    { keyword: 'Schmerz', sentence: 'Es besteht ein Schmerz.' },
    { keyword: 'Schmerzen', sentence: 'Es bestehen Schmerzen.' },
  ];

  it('setzt bei „Schmerzen“ den Satz von „Schmerzen“', () => {
    const [single] = matchAllOptionalSentences(beugung, 'Schmerzen');
    expect(single.match).toBe('Schmerzen');
    expect(single.sentence).toBe('Es bestehen Schmerzen.');
  });

  it('setzt bei „Schmerz“ weiterhin den Satz von „Schmerz“', () => {
    const [single] = matchAllOptionalSentences(beugung, 'Schmerz');
    expect(single.match).toBe('Schmerz');
    expect(single.sentence).toBe('Es besteht ein Schmerz.');
  });

  it('löst es auch, wenn das längere Wort zuerst eingetragen ist', () => {
    const umgekehrt: OptionalSentence[] = [
      { keyword: 'Allergien', sentence: 'Es bestehen Allergien.' },
      { keyword: 'Allergie', sentence: 'Es besteht eine Allergie.' },
    ];
    expect(matchAllOptionalSentences(umgekehrt, 'Allergie')[0].sentence).toBe('Es besteht eine Allergie.');
    expect(matchAllOptionalSentences(umgekehrt, 'Allergien')[0].sentence).toBe('Es bestehen Allergien.');
  });

  it('nimmt bei Gleichstand weiterhin die Listenreihenfolge', () => {
    // Gleiche Länge und gleiche Wortzahl → die Liste entscheidet (wie bisher).
    const gleichstand: OptionalSentence[] = [
      { keyword: 'Trauma', sentence: 'Erster Eintrag.' },
      { keyword: 'Traumen', sentence: 'Zweiter Eintrag.' },
    ];
    expect(matchAllOptionalSentences(gleichstand, 'Trauma')[0].sentence).toBe('Erster Eintrag.');
  });

  it('bevorzugt weiterhin den Auslöser mit mehr Wörtern', () => {
    // Die Wortzahl bleibt das erste Kriterium: „keine Allergien“ schlägt
    // „Allergien“, auch wenn letzteres länger eingetragen wäre.
    const gemischt: OptionalSentence[] = [
      { keyword: 'Allergien', sentence: 'Allergien sind bekannt.' },
      { keyword: 'Allergie', sentence: 'Allergie ist bekannt.' },
      {
        keyword: 'Keine Allergie',
        sentence: 'Allergien werden verneint.',
        variants: [{ match: 'keine Allergien', sentence: 'Allergien werden verneint.', negated: true }],
      },
    ];
    const hit = matchAllOptionalSentences(gemischt, 'keine Allergien')[0];
    expect(hit.negated).toBe(true);
  });

  it('haben zwei Punkte denselben Auslöser, gewinnt der erste (wie bisher)', () => {
    // Echte Gleichheit ist ein Eingabefehler; der Sanitizer lässt sie bei
    // Schlagwörtern nicht zu, bei Varianten schon (verschiedene Punkte).
    const doppelt: OptionalSentence[] = [
      { keyword: 'Trauma', sentence: 'Punkt A.' },
      { keyword: 'Trauma', sentence: 'Punkt B.' },
    ];
    expect(matchAllOptionalSentences(doppelt, 'Trauma')[0].sentence).toBe('Punkt A.');
  });
});

/**
 * Der Kern von S4: **ein Block je Abschnitt** (ADR 0003). Die Sätze eines
 * Abschnitts gehören zusammen an dessen Ende — nicht alle ans Ende des Briefs.
 */
describe('buildOptionalSentenceBlocks', () => {
  /** Reihenfolge und Verneinungs-Markierung — ohne Abschnitte, wie bisher. */
  it('gibt die gewählten Sätze in Listenreihenfolge aus', () => {
    const blocks = buildOptionalSentenceBlocks(anamnese, {
      2: selection('Allergien werden verneint.', { negated: true, variantNumber: 1 }),
      0: selection('Der Patient berichtet über ein vorausgegangenes Trauma.'),
    });
    expect(blocks).toEqual([
      {
        section: null,
        text:
          'Der Patient berichtet über ein vorausgegangenes Trauma.\n\n' +
          'Allergien werden verneint.',
      },
    ]);
  });

  it('trägt bei einer reinen Verneinungs-Markierung nichts bei', () => {
    expect(
      buildOptionalSentenceBlocks(anamnese, { 0: selection('', { match: 'kein Trauma', negated: true }) }),
    ).toEqual([]);
  });

  const mitAbschnitten: OptionalSentence[] = [
    { keyword: 'Trauma', sentence: 'Trauma berichtet.', section: 'Anamnese' },
    { keyword: 'Labor', sentence: 'Labor unauffällig.', section: 'Testergebnisse' },
    { keyword: 'Allergien', sentence: 'Allergien bekannt.', section: 'Anamnese' },
    { keyword: 'Röntgen', sentence: 'Röntgen unauffällig.' },
  ];

  it('bildet einen Block je Abschnitt, in Reihenfolge des ersten Vorkommens', () => {
    const blocks = buildOptionalSentenceBlocks(mitAbschnitten, {
      0: selection('Trauma berichtet.'),
      1: selection('Labor unauffällig.'),
      2: selection('Allergien bekannt.'),
      3: selection('Röntgen unauffällig.'),
    });
    expect(blocks).toEqual([
      { section: 'Anamnese', text: 'Trauma berichtet.\n\nAllergien bekannt.' },
      { section: 'Testergebnisse', text: 'Labor unauffällig.' },
      { section: null, text: 'Röntgen unauffällig.' },
    ]);
  });

  it('lässt Abschnitte ohne Auswahl weg', () => {
    const blocks = buildOptionalSentenceBlocks(mitAbschnitten, { 1: selection('Labor unauffällig.') });
    expect(blocks).toEqual([{ section: 'Testergebnisse', text: 'Labor unauffällig.' }]);
  });

  it('liefert eine leere Liste ohne Auswahl', () => {
    expect(buildOptionalSentenceBlocks(mitAbschnitten, {})).toEqual([]);
  });

  it('nimmt die Klammer-Angabe in den Block auf', () => {
    const blocks = buildOptionalSentenceBlocks(mitAbschnitten, {
      0: selection('Trauma berichtet.', { annotation: 'seit 3 Tagen' }),
    });
    expect(blocks[0].text).toBe('Trauma berichtet. (seit 3 Tagen)');
  });

  it('gruppiert Sätze ohne Abschnitt zusammen und stellt sie ans Ende', () => {
    const gemischt: OptionalSentence[] = [
      { keyword: 'A', sentence: 'A.' },
      { keyword: 'B', sentence: 'B.', section: 'Befund' },
      { keyword: 'C', sentence: 'C.' },
    ];
    const blocks = buildOptionalSentenceBlocks(gemischt, {
      0: selection('A.'),
      1: selection('B.'),
      2: selection('C.'),
    });
    expect(blocks).toEqual([
      { section: 'Befund', text: 'B.' },
      { section: null, text: 'A.\n\nC.' },
    ]);
  });
});

describe('triggerHint', () => {
  it('entfernt das Schlagwort aus dem Auslöser und schreibt klein', () => {
    expect(triggerHint('kein Trauma', 'Trauma')).toBe('kein');
    expect(triggerHint('Schmerzen Unterleib', 'Schmerzen')).toBe('unterleib');
    expect(triggerHint('keine Allergien', 'Allergien')).toBe('keine');
  });

  it('lässt den Auslöser stehen, wenn er das Schlagwort nicht enthält', () => {
    expect(triggerHint('unterleib', 'Schmerzen')).toBe('unterleib');
  });

  it('liefert einen leeren Hinweis, wenn der Auslöser das Schlagwort ist', () => {
    expect(triggerHint('Trauma', 'Trauma')).toBe('');
  });
});

describe('optionalSentenceInfos', () => {
  const liste: OptionalSentence[] = [
    {
      keyword: 'Trauma',
      sentence: 'Der Patient berichtet über ein Trauma.',
      variants: [{ match: 'kein Trauma', sentence: '', negated: true }],
    },
    {
      keyword: 'Schmerzen',
      sentence: 'Es bestehen Schmerzen.',
      variants: [
        { match: 'Schmerzen Unterleib', sentence: 'Schmerzen im Unterleib.' },
        { match: 'Schmerzen Hüfte', sentence: 'Schmerzen in der Hüfte.' },
      ],
    },
  ];

  it('zeigt ohne Auswahl überall ein offenes Kästchen', () => {
    const infos = optionalSentenceInfos(liste);
    expect(infos.map((info) => info.state)).toEqual(['open', 'open']);
    expect(infos.every((info) => !info.selected)).toBe(true);
  });

  it('stellt den Verneinungs-Hinweis vor das Schlagwort', () => {
    // Vorschau: „(kein) Trauma“.
    expect(optionalSentenceInfos(liste)[0].negationHint).toBe('kein');
  });

  it('zeigt die Verneinung nur einmal – nicht zusätzlich als Varianten-Hinweis', () => {
    // Regression: Sonst stand „(kein) Trauma (kein)“ in der Liste.
    expect(optionalSentenceInfos(liste)[0].variantHints).toEqual([]);
  });

  it('behält neben der Verneinung die anderen Varianten (mit ihrer Nummer)', () => {
    const gemischt: OptionalSentence[] = [
      {
        keyword: 'Allergien',
        sentence: 'Allergien sind bekannt.',
        variants: [
          { match: 'keine Allergien', sentence: '', negated: true },
          { match: 'Allergien Milch', sentence: 'Milchallergie.' },
        ],
      },
    ];
    const [info] = optionalSentenceInfos(gemischt);
    expect(info.negationHint).toBe('keine');
    // Die Verneinung fehlt, die Nummer der anderen Variante bleibt die 2.
    expect(info.variantHints).toEqual([{ number: 2, hint: 'milch', matched: false }]);
  });

  it('stellt die Varianten-Auslöser ohne Schlagwort dahinter', () => {
    // Vorschau: „Schmerzen (unterleib)“ / „Schmerzen (hüfte)“.
    expect(optionalSentenceInfos(liste)[1].variantHints).toEqual([
      { number: 1, hint: 'unterleib', matched: false },
      { number: 2, hint: 'hüfte', matched: false },
    ]);
  });

  it('meldet ✓, wenn das Schlagwort angesagt wurde', () => {
    const [trauma] = optionalSentenceInfos(liste, {
      0: selection('Der Patient berichtet über ein Trauma.', { match: 'Trauma' }),
    });
    expect(trauma.state).toBe('affirmed');
    expect(trauma.selected).toBe(true);
    expect(trauma.sentence).toBe('Der Patient berichtet über ein Trauma.');
  });

  it('meldet ✗, wenn die Verneinung angesagt wurde – auch ohne Satz', () => {
    const [trauma] = optionalSentenceInfos(liste, {
      0: selection('', { match: 'kein Trauma', negated: true, variantNumber: 1 }),
    });
    expect(trauma.state).toBe('negated');
    expect(trauma.selected).toBe(true);
    expect(trauma.sentence).toBeUndefined();
    // ✗ hat Vorrang vor der Variantennummer.
    expect(trauma.variantNumber).toBeUndefined();
  });

  it('zeigt bei einer getroffenen Variante deren Nummer', () => {
    const [, schmerzen] = optionalSentenceInfos(liste, {
      1: selection('Schmerzen im Unterleib.', { match: 'Schmerzen Unterleib', variantNumber: 1 }),
    });
    expect(schmerzen.state).toBe('variant');
    expect(schmerzen.variantNumber).toBe(1);
    expect(schmerzen.variantHints.map((hint) => hint.matched)).toEqual([true, false]);
  });
});

describe('appendOptionalSentenceBlock', () => {
  it('trennt mit einer Leerzeile', () => {
    expect(appendOptionalSentenceBlock('Anamnese:', 'Der Patient hatte ein Trauma.')).toBe(
      'Anamnese:\n\nDer Patient hatte ein Trauma.',
    );
  });

  it('verdoppelt keine vorhandene Leerzeile', () => {
    expect(appendOptionalSentenceBlock('Anamnese:\n\n', 'Satz.')).toBe('Anamnese:\n\nSatz.');
    expect(appendOptionalSentenceBlock('Anamnese:\n', 'Satz.')).toBe('Anamnese:\n\nSatz.');
  });

  it('lässt den Inhalt unverändert, wenn kein Satz gewählt ist', () => {
    expect(appendOptionalSentenceBlock('Anamnese:', '')).toBe('Anamnese:');
  });

  it('liefert nur den Block, wenn der Inhalt leer ist', () => {
    expect(appendOptionalSentenceBlock('  ', 'Satz.')).toBe('Satz.');
  });
});

/**
 * Der Kern von S4: Einsetzen **am Ende des jeweiligen Abschnitts** (ADR 0003).
 *
 * Ohne Abschnitt am Block — oder wenn der Marker im Text fehlt — wird angehängt.
 * Es wird **kein** Abschnitt erfunden.
 */
describe('insertOptionalSentenceBlocks', () => {
  const brief = 'Anamnese:\nA.\n\nBefund:\nB.';

  it('setzt den Block ans Ende seines Abschnitts', () => {
    const result = insertOptionalSentenceBlocks(brief, [
      { section: 'Anamnese', text: 'X.' },
    ]);
    // Der Anamnese-Block steht vor dem Befund-Marker, nicht am Briefende.
    expect(result).toBe('Anamnese:\nA.\n\nX.\n\nBefund:\nB.');
  });

  it('setzt mehrere Abschnitte unabhängig voneinander ein', () => {
    const result = insertOptionalSentenceBlocks(brief, [
      { section: 'Anamnese', text: 'X.' },
      { section: 'Befund', text: 'Y.' },
    ]);
    expect(result).toBe('Anamnese:\nA.\n\nX.\n\nBefund:\nB.\n\nY.');
  });

  it('hängt einen Block ohne Abschnitt ans Ende', () => {
    const result = insertOptionalSentenceBlocks(brief, [{ section: null, text: 'X.' }]);
    expect(result).toBe(`${brief}\n\nX.`);
  });

  it('hängt an, wenn der Abschnitt im Text fehlt (kein Abschnitt erfunden)', () => {
    const result = insertOptionalSentenceBlocks(brief, [
      { section: 'Gibt es nicht', text: 'X.' },
    ]);
    expect(result).toBe(`${brief}\n\nX.`);
  });

  it('hängt an, wenn der Text gar keine Marker hat', () => {
    const result = insertOptionalSentenceBlocks('Nur Fließtext.', [
      { section: 'Anamnese', text: 'X.' },
    ]);
    expect(result).toBe('Nur Fließtext.\n\nX.');
  });

  it('nimmt beim doppelten Marker den ersten', () => {
    // Ein doppelter Abschnittsname ist ein Eingabefehler; hier wird nicht geraten.
    const result = insertOptionalSentenceBlocks('Befund:\nA.\n\nBefund:\nB.', [
      { section: 'Befund', text: 'X.' },
    ]);
    expect(result).toBe('Befund:\nA.\n\nX.\n\nBefund:\nB.');
  });

  it('verdoppelt vorhandene Trenn-Absätze nicht', () => {
    const result = insertOptionalSentenceBlocks('Anamnese:\nA.\n\n', [
      { section: 'Anamnese', text: 'X.' },
    ]);
    expect(result).toBe('Anamnese:\nA.\n\nX.');
  });

  it('rührt Text vor dem ersten Marker nicht an', () => {
    const result = insertOptionalSentenceBlocks('Briefkopf\n\nAnamnese:\nA.', [
      { section: 'Anamnese', text: 'X.' },
    ]);
    expect(result).toBe('Briefkopf\n\nAnamnese:\nA.\n\nX.');
  });

  it('behandelt einen leeren Abschnitt', () => {
    const result = insertOptionalSentenceBlocks('Anamnese:\nBefund:\nB.', [
      { section: 'Anamnese', text: 'X.' },
    ]);
    expect(result).toBe('Anamnese:\n\nX.\n\nBefund:\nB.');
  });

  it('lässt den Text in Ruhe, wenn nichts zu setzen ist', () => {
    expect(insertOptionalSentenceBlocks(brief, [])).toBe(brief);
    expect(insertOptionalSentenceBlocks(brief, [{ section: 'Anamnese', text: '   ' }])).toBe(brief);
  });

  it('füllt einen leeren Text mit den Blöcken', () => {
    expect(
      insertOptionalSentenceBlocks('', [
        { section: null, text: 'A.' },
        { section: 'X', text: 'B.' },
      ]),
    ).toBe('A.\n\nB.');
  });

  it('überlebt Windows-Zeilenenden', () => {
    const result = insertOptionalSentenceBlocks('Anamnese:\r\nA.\r\n\r\nBefund:\r\nB.', [
      { section: 'Anamnese', text: 'X.' },
    ]);
    expect(result).toContain('X.');
    // Der Block steht vor dem Befund-Marker.
    expect(result.indexOf('X.')).toBeLessThan(result.indexOf('Befund:'));
  });
});

/**
 * Die Textoperation hinter dem An-/Abwählen **nach** dem Einsetzen (Klick-Pfad).
 * Ohne sie bliebe ein abgewählter Satz stehen und ein neuer würde ans Ende
 * geschrieben statt in seinen Abschnitt.
 */
describe('replaceOptionalSentenceBlocks', () => {
  it('tauscht einen Block mitten im Text gegen einen neuen', () => {
    const result = replaceOptionalSentenceBlocks(
      'Anamnese:\nA.\n\nTrauma.',
      [{ section: 'Anamnese', text: 'Trauma.' }],
      [{ section: 'Anamnese', text: 'Allergien.' }],
    );
    expect(result).toBe('Anamnese:\nA.\n\nAllergien.');
  });

  it('entfernt alle Blöcke, wenn nichts mehr gewählt ist', () => {
    const result = replaceOptionalSentenceBlocks(
      'Anamnese:\nA.\n\nX.\n\nBefund:\nB.\n\nY.',
      [
        { section: 'Anamnese', text: 'X.' },
        { section: 'Befund', text: 'Y.' },
      ],
      [],
    );
    expect(result).toBe('Anamnese:\nA.\n\nBefund:\nB.');
  });

  it('rührt den Grundtext nicht an', () => {
    const result = replaceOptionalSentenceBlocks(
      'Anamnese:\nA.\n\nBefund:\nB.\n\nX.',
      [{ section: null, text: 'X.' }],
      [{ section: null, text: 'Z.' }],
    );
    expect(result).toBe('Anamnese:\nA.\n\nBefund:\nB.\n\nZ.');
  });

  it('überspringt einen nicht mehr auffindbaren alten Block (KI-Umschreibung)', () => {
    // Lieber ein doppelter Satz als ein falsch platziertes Löschen.
    const result = replaceOptionalSentenceBlocks(
      'Anamnese: umgeschrieben.',
      [{ section: 'Anamnese', text: 'Trauma.' }],
      [{ section: 'Anamnese', text: 'Allergien.' }],
    );
    expect(result).toBe('Anamnese: umgeschrieben.\n\nAllergien.');
  });

  it('verschiebt einen Satz in einen anderen Abschnitt', () => {
    const result = replaceOptionalSentenceBlocks(
      'Anamnese:\nA.\n\nBefund:\nX.',
      [{ section: 'Befund', text: 'X.' }],
      [{ section: 'Anamnese', text: 'X.' }],
    );
    expect(result).toBe('Anamnese:\nA.\n\nX.\n\nBefund:');
  });

  it('lässt den Text in Ruhe, wenn nichts gewählt war und nichts gewählt wird', () => {
    expect(replaceOptionalSentenceBlocks('Anamnese:', [], [])).toBe('Anamnese:');
  });
});

/**
 * Regression 19.10.2026: Nachdem die KI Werte in die Zeilen eingearbeitet hatte,
 * fand `replaceOptionalSentenceBlocks` den alten Block nicht mehr und hängte den
 * ganzen Block ein zweites Mal an. Zusätzlich blieben weitere Klammer-Angaben
 * stehen. `patchOptionalSentenceLines` arbeitet deshalb zeilenweise.
 */
describe('patchOptionalSentenceLines', () => {
  const scores: OptionalSentence[] = [
    { keyword: 'Schmerzintensität', sentence: 'Schmerzintensität gemessen an VAS: Bei Aufnahme [Wert], vor Entlassung [Wert].' },
    { keyword: 'BASDAI', sentence: 'BASDAI: Bei Aufnahme [Wert], vor Entlassung [Wert].' },
    { keyword: 'SLEDAI', sentence: 'SLEDAI: Bei Aufnahme [Wert], vor Entlassung [Wert].' },
  ];

  const allSelected = (): Record<number, OptionalSelection> => ({
    0: selection(scores[0].sentence, { match: 'Schmerzintensität' }),
    1: selection(scores[1].sentence, { match: 'BASDAI' }),
    2: selection(scores[2].sentence, { match: 'SLEDAI' }),
  });

  const templateWithValues = [
    '**Krankheitsaktivitäts-Scores:**',
    '',
    scores[0].sentence,
    '',
    'BASDAI: Bei Aufnahme 15, vor Entlassung 38.',
    '',
    scores[2].sentence,
  ].join('\n');

  it('hängt eine Zusatzangabe an die Zeile, ohne eingearbeitete Werte zu verlieren', () => {
    const previous = allSelected();
    const next = {
      ...previous,
      0: { ...previous[0], annotation: '50 auf 15' },
    };
    const result = patchOptionalSentenceLines(templateWithValues, scores, previous, next);

    expect(result).toContain(
      'Schmerzintensität gemessen an VAS: Bei Aufnahme [Wert], vor Entlassung [Wert]. (50 auf 15)',
    );
    // Keine zweite Fassung des Satzes, und der KI-Wert bleibt stehen.
    expect(result.match(/Schmerzintensität/g)).toHaveLength(1);
    expect(result).toContain('BASDAI: Bei Aufnahme 15, vor Entlassung 38.');
    expect(result.match(/BASDAI/g)).toHaveLength(1);
  });

  it('ersetzt eine vorhandene Angabe statt sie zu verdoppeln', () => {
    const previous = {
      ...allSelected(),
      0: { ...selection(scores[0].sentence), annotation: '50 auf 15' },
    };
    const next = {
      ...previous,
      0: { ...previous[0], annotation: '50 auf 20' },
    };
    const added = patchOptionalSentenceLines(templateWithValues, scores, {
      ...allSelected(),
      0: { ...selection(scores[0].sentence), annotation: '50 auf 15' },
    }, previous);
    const result = patchOptionalSentenceLines(added, scores, previous, next);
    expect(result).toContain('... (50 auf 20)'.replace('...', 'vor Entlassung [Wert].'));
    expect(result).not.toContain('50 auf 15');
  });

  it('entfernt eine abgewählte, von der KI umgeschriebene Zeile', () => {
    const previous = allSelected();
    const next = { ...previous };
    delete next[1];
    const result = patchOptionalSentenceLines(templateWithValues, scores, previous, next);

    expect(result).not.toContain('BASDAI');
    // Die übrigen Sätze bleiben stehen.
    expect(result).toContain('Schmerzintensität');
    expect(result).toContain('SLEDAI');
  });

  it('setzt einen neu gewählten Satz nur einmal ein', () => {
    const previous = { 0: allSelected()[0] };
    const next = allSelected();
    const once = patchOptionalSentenceLines(templateWithValues, scores, previous, next);
    const twice = patchOptionalSentenceLines(once, scores, previous, next);
    expect(once.match(/BASDAI/g)).toHaveLength(1);
    expect(twice.match(/BASDAI/g)).toHaveLength(1);
    expect(twice).toBe(once);
  });

  it('ersetzt bei einer anderen Sprechweise die vorhandene Zeile', () => {
    const previous = { 2: allSelected()[2] };
    const next = { 2: selection('Kein SLEDAI erhoben.', { match: 'kein SLEDAI' }) };
    const result = patchOptionalSentenceLines(templateWithValues, scores, previous, next);
    expect(result).toContain('Kein SLEDAI erhoben.');
    expect(result).not.toContain('SLEDAI: Bei Aufnahme [Wert]');
  });

  it('findet eine Zeile auch nach einer KI-Umschreibung wieder', () => {
    const found = findOptionalSentenceLine(
      templateWithValues,
      scores[1].sentence,
    );
    expect(found?.text).toBe('BASDAI: Bei Aufnahme 15, vor Entlassung 38.');
  });

  it('hängt im Sprach-Pfad nur an und ersetzt nie (Direkt-Diktat)', () => {
    const previous = { 2: allSelected()[2] };
    // Andere Sprechweise desselbe Punktes: Beim Anhängen bleibt die alte Zeile
    // stehen, die neue kommt dazu.
    const next = { 2: selection('Kein SLEDAI erhoben.', { match: 'kein SLEDAI' }) };
    const result = patchOptionalSentenceLines(templateWithValues, scores, previous, next, { appendOnly: true });
    expect(result).toContain('SLEDAI: Bei Aufnahme [Wert], vor Entlassung [Wert].');
    expect(result).toContain('Kein SLEDAI erhoben.');
  });

  it('entfernt im Sprach-Pfad keine abgewählte Zeile', () => {
    const previous = allSelected();
    const next = { ...previous };
    delete next[1];
    const result = patchOptionalSentenceLines(templateWithValues, scores, previous, next, { appendOnly: true });
    expect(result).toBe(templateWithValues);
  });
});

describe('optionalClickOptions', () => {
  it('nennt erst das Schlagwort, dann die Varianten in Listenreihenfolge', () => {
    const options = optionalClickOptions(anamnese[2]);
    expect(options.map((option) => option.state)).toEqual(['affirmed', 'negated']);
    expect(options.map((option) => option.match)).toEqual(['Allergien', 'keine Allergien']);
    // Klammer-Beschriftungen wie in der Anzeige.
    expect(options.map((option) => option.label)).toEqual(['Allergien', '(keine)']);
  });

  it('markiert eine Verneinung als `negated` und trägt ihre Variantennummer', () => {
    const [, negation] = optionalClickOptions(anamnese[2]);
    expect(negation.selection).toEqual({
      sentence: 'Allergien werden verneint.',
      match: 'keine Allergien',
      negated: true,
      variantNumber: 1,
    });
  });

  it('bietet bei einem Punkt ohne Varianten nur das Schlagwort', () => {
    expect(optionalClickOptions(anamnese[0])).toHaveLength(1);
  });
});

describe('selectedClickOptionIndex', () => {
  it('findet die gewählte Sprechweise unabhängig von der Schreibweise', () => {
    expect(selectedClickOptionIndex(anamnese[2], selection('X.', { match: 'keine allergien' }))).toBe(1);
    expect(selectedClickOptionIndex(anamnese[2], keywordSelection(anamnese[2]))).toBe(0);
  });

  it('liefert -1 ohne Auswahl', () => {
    expect(selectedClickOptionIndex(anamnese[2], undefined)).toBe(-1);
  });
});

/**
 * Klick in der Liste: offen → Schlagwort → Varianten … → offen. Damit ist auch
 * die markierte Verneinung per Klick erreichbar (sie ist eine Variante).
 */
describe('cycleOptionalSelection (Klick in der Liste)', () => {
  it('setzt beim ersten Klick den Standardsatz des Schlagworts', () => {
    const next = cycleOptionalSelection(anamnese, {}, 0);
    expect(next[0]).toEqual({
      sentence: 'Der Patient berichtet über ein vorausgegangenes Trauma.',
      match: 'Trauma',
      negated: false,
    });
  });

  it('erreicht nach dem Schlagwort die Verneinung', () => {
    // Index 2 = „Allergien“ mit markierter Verneinung (Variante 1).
    const keyword = cycleOptionalSelection(anamnese, {}, 2);
    expect(optionalSentenceInfos(anamnese, keyword)[2].state).toBe('affirmed');

    const negated = cycleOptionalSelection(anamnese, keyword, 2);
    const info = optionalSentenceInfos(anamnese, negated)[2];
    expect(info.state).toBe('negated');
    expect(info.sentence).toBe('Allergien werden verneint.');
  });

  it('läuft durch mehrere Varianten und danach wieder auf offen', () => {
    const gemischt: OptionalSentence[] = [
      {
        keyword: 'Schmerzen',
        sentence: 'Es bestehen Schmerzen.',
        variants: [
          { match: 'kein Schmerz', sentence: '', negated: true },
          { match: 'Schmerzen Unterleib', sentence: 'Schmerzen im Unterleib.' },
        ],
      },
    ];
    let selections = cycleOptionalSelection(gemischt, {}, 0);
    expect(selections[0].match).toBe('Schmerzen');
    selections = cycleOptionalSelection(gemischt, selections, 0);
    expect(selections[0]).toMatchObject({ match: 'kein Schmerz', negated: true, variantNumber: 1 });
    selections = cycleOptionalSelection(gemischt, selections, 0);
    expect(selections[0]).toMatchObject({ match: 'Schmerzen Unterleib', variantNumber: 2 });
    // Zuletzt zurück auf offen.
    expect(cycleOptionalSelection(gemischt, selections, 0)).toEqual({});
  });

  it('nimmt einen Punkt ohne Varianten beim zweiten Klick wieder weg', () => {
    const once = cycleOptionalSelection(anamnese, {}, 0);
    expect(cycleOptionalSelection(anamnese, once, 0)).toEqual({});
  });

  it('lässt die übrigen Punkte unberührt', () => {
    const next = cycleOptionalSelection(anamnese, { 1: selection('B.') }, 0);
    expect(Object.keys(next).sort()).toEqual(['0', '1']);
    expect(next[1].sentence).toBe('B.');
  });

  it('ist bei einem unbekannten Index wirkungslos', () => {
    const selections = { 0: selection('A.') };
    expect(cycleOptionalSelection(anamnese, selections, 99)).toBe(selections);
  });
});

describe('keywordSelection', () => {
  it('liefert den Standardsatz mit dem Schlagwort als Auslöser', () => {
    expect(keywordSelection(anamnese[1])).toEqual({
      sentence: 'Belastungsabhängige Beschwerden werden angegeben.',
      match: 'Belastungsschmerz',
      negated: false,
    });
  });
});

/**
 * Die Klammer-Einschübe werden der nachträglichen LLM-Einarbeitung **übergeben**,
 * statt aus dem Text geraten zu werden: Die Vorlage darf selbst echte Klammern
 * enthalten (Eingabefelder wie `(Schober)`), die nicht angefasst werden dürfen.
 */
describe('selectedAnnotations', () => {
  it('liefert die Angaben in Listenreihenfolge', () => {
    const selections = {
      2: selection('Allergien werden verneint.', { annotation: 'seit 3 Wochen' }),
      0: selection('Trauma.', { annotation: 'seit 3 Tagen' }),
    };
    expect(selectedAnnotations(anamnese, selections)).toEqual(['seit 3 Tagen', 'seit 3 Wochen']);
  });

  it('liefert eine leere Liste, wenn niemand eine Angabe gemacht hat', () => {
    expect(selectedAnnotations(anamnese, {})).toEqual([]);
    expect(selectedAnnotations(anamnese, { 0: selection('Trauma.') })).toEqual([]);
  });

  it('nennt eine Angabe nur einmal, auch wenn sie zweimal vorkommt', () => {
    const selections = {
      0: selection('A.', { annotation: 'seit 3 Tagen' }),
      1: selection('B.', { annotation: 'seit 3 tagen' }),
    };
    expect(selectedAnnotations(anamnese, selections)).toEqual(['seit 3 Tagen']);
  });

  it('ignoriert leere Angaben', () => {
    expect(selectedAnnotations(anamnese, { 0: selection('A.', { annotation: '   ' }) })).toEqual([]);
  });
});

/**
 * Der **Abschnitt** eines Satzes (`docs/adr/0001`): ein Name, der als Marker im
 * Vorlagentext steht. Damit weiß das Einsetzen (S4), wohin der Satz gehört.
 */
describe('section am Satz', () => {
  const mitAbschnitt: OptionalSentence[] = [
    { keyword: 'Trauma', sentence: 'Trauma berichtet.', section: 'Anamnese' },
    { keyword: 'Allergien', sentence: 'Allergien bekannt.', section: 'Anamnese' },
    { keyword: 'Labor', sentence: 'Labor unauffällig.', section: 'Testergebnisse' },
    { keyword: 'Röntgen', sentence: 'Röntgen unauffällig.' },
  ];

  it('überlebt den Sanitizer unverändert', () => {
    expect(sanitizeOptionalSentences(mitAbschnitt)).toEqual(mitAbschnitt);
  });

  it('überlebt einen JSON-Round-Trip', () => {
    const json = serializeOptionalSentences(mitAbschnitt)!;
    expect(parseOptionalSentences(json)).toEqual(mitAbschnitt);
  });

  it('wird getrimmt und bei leerem Wert weggelassen', () => {
    const [only] = sanitizeOptionalSentences([
      { keyword: 'Trauma', sentence: 'Satz.', section: '  Anamnese  ' },
      { keyword: 'Allergien', sentence: 'Satz.', section: '   ' },
    ]);
    expect(only.section).toBe('Anamnese');
    const [, zweiter] = sanitizeOptionalSentences([
      { keyword: 'Trauma', sentence: 'Satz.', section: 'Anamnese' },
      { keyword: 'Allergien', sentence: 'Satz.', section: '   ' },
    ]);
    expect(zweiter.section).toBeUndefined();
  });

  it('nimmt einen unbekannten Abschnittsnamen hin', () => {
    // Ob der Abschnitt im Text existiert, weiß nur der Aufrufer (er hat den Text).
    const [only] = sanitizeOptionalSentences([
      { keyword: 'Trauma', sentence: 'Satz.', section: 'Gibt es nicht' },
    ]);
    expect(only.section).toBe('Gibt es nicht');
  });

  it('kommt ohne Abschnitt aus (Rückwärtskompatibilität)', () => {
    const [only] = sanitizeOptionalSentences([{ keyword: 'Trauma', sentence: 'Satz.' }]);
    expect(only.section).toBeUndefined();
  });

  it('wird in der Anzeige-Sicht mitgeführt', () => {
    const infos = optionalSentenceInfos(mitAbschnitt);
    expect(infos.map((info) => info.section)).toEqual([
      'Anamnese',
      'Anamnese',
      'Testergebnisse',
      undefined,
    ]);
  });
});

describe('groupOptionalSentences', () => {
  const items: OptionalSentence[] = [
    { keyword: 'Trauma', sentence: 'A.', section: 'Anamnese' },
    { keyword: 'Allergien', sentence: 'B.', section: 'Befund' },
    { keyword: 'Labor', sentence: 'C.', section: 'Anamnese' },
    { keyword: 'Röntgen', sentence: 'D.' },
  ];

  it('gruppiert nach Abschnitt, in Reihenfolge des ersten Vorkommens', () => {
    expect(groupOptionalSentences(items)).toEqual([
      { section: 'Anamnese', indexes: [0, 2] },
      { section: 'Befund', indexes: [1] },
      { section: null, indexes: [3] },
    ]);
  });

  it('stellt Sätze ohne Abschnitt immer ans Ende', () => {
    const ohneZuerst: OptionalSentence[] = [
      { keyword: 'Röntgen', sentence: 'D.' },
      { keyword: 'Trauma', sentence: 'A.', section: 'Anamnese' },
    ];
    expect(groupOptionalSentences(ohneZuerst).map((g) => g.section)).toEqual(['Anamnese', null]);
  });

  it('hält die Reihenfolge innerhalb eines Abschnitts (= Einsetz-Reihenfolge)', () => {
    const [anamnese] = groupOptionalSentences(items);
    expect(anamnese.indexes).toEqual([0, 2]);
  });

  it('liefert eine leere Liste ohne Sätze', () => {
    expect(groupOptionalSentences([])).toEqual([]);
  });

  it('liefert nur die Gruppe ohne Abschnitt, wenn nichts zugeordnet ist', () => {
    expect(groupOptionalSentences([{ keyword: 'A', sentence: 'B.' }])).toEqual([
      { section: null, indexes: [0] },
    ]);
  });

  it('behandelt gleiche Abschnitte mit unterschiedlicher Schreibweise getrennt', () => {
    // Bewusst so: Der Name ist der Schlüssel, und die Oberfläche meldet
    // Abweichungen (S6) statt sie hier stillschweigend zu vereinheitlichen.
    const gemischt: OptionalSentence[] = [
      { keyword: 'A', sentence: 'A.', section: 'Anamnese' },
      { keyword: 'B', sentence: 'B.', section: 'anamnese' },
    ];
    expect(groupOptionalSentences(gemischt).map((g) => g.section)).toEqual(['Anamnese', 'anamnese']);
  });
});


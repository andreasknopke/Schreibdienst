/**
 * Tests für die optionalen Sätze (`lib/templateOptionalSentences`).
 *
 * Abgesichert wird das Checklisten-Konzept: Schlagwort → Satz, Varianten für
 * Verneinungen, tolerante Erkennung verhörter Wörter und das Anhängen hinten.
 */
import {
  appendOptionalSentenceBlock,
  buildOptionalSentenceBlock,
  matchOptionalSentence,
  optionalSentenceInfos,
  optionalSentenceTriggers,
  parseOptionalSentences,
  sanitizeOptionalSentences,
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

  it('toleriert ein verhörtes Wort', () => {
    // „Trama“ statt „Trauma“ – eine Editier-Operation.
    expect(matchOptionalSentence(anamnese, 'Trama')?.index).toBe(0);
  });

  it('liefert null, wenn nichts passt', () => {
    expect(matchOptionalSentence(anamnese, 'der Patient ist stabil')).toBeNull();
    expect(matchOptionalSentence(anamnese, '')).toBeNull();
    expect(matchOptionalSentence([], 'Trauma')).toBeNull();
  });
});

describe('buildOptionalSentenceBlock', () => {
  it('gibt die gewählten Sätze in Listenreihenfolge aus', () => {
    const block = buildOptionalSentenceBlock(anamnese, {
      2: selection('Allergien werden verneint.', { negated: true, variantNumber: 1 }),
      0: selection('Der Patient berichtet über ein vorausgegangenes Trauma.'),
    });
    expect(block).toBe(
      'Der Patient berichtet über ein vorausgegangenes Trauma.\n\nAllergien werden verneint.',
    );
  });

  it('liefert einen leeren String ohne Auswahl', () => {
    expect(buildOptionalSentenceBlock(anamnese, {})).toBe('');
  });

  it('trägt bei einer reinen Verneinungs-Markierung nichts bei', () => {
    const block = buildOptionalSentenceBlock(anamnese, {
      0: selection('', { match: 'kein Trauma', negated: true }),
    });
    expect(block).toBe('');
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

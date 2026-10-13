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
  optionalSentenceTriggers,
  parseOptionalSentences,
  sanitizeOptionalSentences,
  serializeOptionalSentences,
  type OptionalSentence,
} from '@/lib/templateOptionalSentences';

const anamnese: OptionalSentence[] = [
  { keyword: 'Trauma', sentence: 'Der Patient berichtet über ein vorausgegangenes Trauma.' },
  { keyword: 'Belastungsschmerz', sentence: 'Belastungsabhängige Beschwerden werden angegeben.' },
  {
    keyword: 'Allergien',
    sentence: 'Allergien sind bekannt.',
    variants: [{ match: 'keine Allergien', sentence: 'Allergien werden verneint.' }],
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
      2: 'Allergien werden verneint.',
      0: 'Der Patient berichtet über ein vorausgegangenes Trauma.',
    });
    expect(block).toBe(
      'Der Patient berichtet über ein vorausgegangenes Trauma.\n\nAllergien werden verneint.',
    );
  });

  it('liefert einen leeren String ohne Auswahl', () => {
    expect(buildOptionalSentenceBlock(anamnese, {})).toBe('');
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

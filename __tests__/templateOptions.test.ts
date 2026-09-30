import {
  parseTemplateOptionBrackets,
  resolveTemplateOptions,
  convertTemplateMarkdownBold,
  parseTemplateVoiceCommand,
  type VoiceTemplate,
} from '@/lib/templateVoiceCommand';

const mammakarzinom: VoiceTemplate = {
  id: 1,
  name: 'Mammakarzinom',
  content: '**Beschreibung:**\nPosition: [links/rechts]\nDurchmesser: [Wert]',
};

describe('parseTemplateOptionBrackets', () => {
  it('erkennt Einfach- und Mehrfachauswahl', () => {
    const content = 'A [links/rechts] B [[morgens/abends]] C [Wert]';
    const brackets = parseTemplateOptionBrackets(content);
    expect(brackets.map((b) => b.multiple)).toEqual([false, true]);
    expect(brackets[0].options.map((o) => o.name)).toEqual(['links', 'rechts']);
    expect(brackets[1].options.map((o) => o.name)).toEqual(['morgens', 'abends']);
  });

  it('behandelt | wie / und ignoriert Eingabefelder ohne Trenner', () => {
    expect(parseTemplateOptionBrackets('X [a|b]').at(0)?.options.map((o) => o.name)).toEqual(['a', 'b']);
    expect(parseTemplateOptionBrackets('X [Wert]')).toHaveLength(0);
  });

  it('liefert eine doppelte Klammer nicht zusätzlich als einfache', () => {
    const brackets = parseTemplateOptionBrackets('X [[morgens/abends]] Y [links/rechts]');
    expect(brackets).toHaveLength(2);
    expect(brackets.every((b, i) => (i === 0 ? b.multiple : !b.multiple))).toBe(true);
  });
});

describe('resolveTemplateOptions', () => {
  it('ersetzt eine Einfachauswahl bei exaktem Treffer', () => {
    const result = resolveTemplateOptions('Position: [links/rechts]', ['links']);
    expect(result.content).toBe('Position: links');
    expect(result.remaining).toEqual([]);
  });

  it('trennt einen Optionsteil von einem folgenden Wert ab', () => {
    const result = resolveTemplateOptions('Position: [links/rechts]', ['links 5 cm']);
    expect(result.content).toBe('Position: links');
    expect(result.remaining).toEqual(['5 cm']);
  });

  it('lässt die Klammer stehen, wenn mehrere Optionen passen (Einfachauswahl)', () => {
    const result = resolveTemplateOptions('Position: [links/rechts]', ['links', 'rechts']);
    expect(result.content).toBe('Position: [links/rechts]');
    expect(result.remaining).toEqual(['links', 'rechts']);
  });

  it('nimmt bei Mehrfachauswahl alle passenden Optionen', () => {
    const result = resolveTemplateOptions('Beschwerden [[morgens/abends/nachts]]', ['morgens', 'abends']);
    expect(result.content).toBe('Beschwerden morgens und abends');
    expect(result.remaining).toEqual([]);
  });

  it('lässt die Klammer ohne Treffer unverändert', () => {
    const result = resolveTemplateOptions('Position: [links/rechts]', ['5 cm']);
    expect(result.content).toBe('Position: [links/rechts]');
    expect(result.remaining).toEqual(['5 cm']);
  });

  it('löst mehrere Klammern nacheinander auf', () => {
    const result = resolveTemplateOptions('[links/rechts] und [oben/unten]', ['rechts', 'unten']);
    expect(result.content).toBe('rechts und unten');
    expect(result.remaining).toEqual([]);
  });
});

describe('convertTemplateMarkdownBold', () => {
  it('entfernt Sternchen und liefert Fett-Bereiche', () => {
    const result = convertTemplateMarkdownBold('**Beschreibung:**\nRest');
    expect(result.text).toBe('Beschreibung:\nRest');
    expect(result.ranges).toEqual([
      { start: 0, end: 13, bold: true, italic: false, underline: false },
    ]);
  });

  it('lässt Text ohne Markdown unverändert', () => {
    const ranges = [{ start: 0, end: 3, bold: true, italic: false, underline: false }];
    const result = convertTemplateMarkdownBold('Rest', ranges);
    expect(result.text).toBe('Rest');
    expect(result.ranges).toEqual(ranges);
  });
});

describe('parseTemplateVoiceCommand – Mammakarzinom', () => {
  it('füllt Optionsklammer und Feld aus einer Ansage', () => {
    const result = parseTemplateVoiceCommand('Vorlage Mammakarzinom links 5 cm', [mammakarzinom]);
    expect(result).not.toBeNull();
    expect(result!.filledContent).toBe('Beschreibung:\nPosition: links\nDurchmesser: 5 cm');
    expect(result!.unused).toBe('');
    expect(result!.needsIntegration).toBe(false);
    expect(result!.values).toEqual({ wert: '5 cm' });
  });

  it('macht aus dem Markdown-Fett einen echten Fett-Bereich', () => {
    const result = parseTemplateVoiceCommand('Vorlage Mammakarzinom links 5 cm', [mammakarzinom]);
    expect(result!.filledContent).not.toContain('**');
    expect(result!.formatRanges).toEqual([
      { start: 0, end: 13, bold: true, italic: false, underline: false },
    ]);
  });

  it('meldet nicht zuordenbare Werte statt sie einzutragen', () => {
    const result = parseTemplateVoiceCommand('Vorlage Mammakarzinom 7 mm', [mammakarzinom]);
    // Ohne passende Option bleibt die Klammer stehen, der Wert geht ins Feld.
    expect(result!.filledContent).toBe('Beschreibung:\nPosition: [links/rechts]\nDurchmesser: 7 mm');
    expect(result!.values).toEqual({ wert: '7 mm' });
  });
});

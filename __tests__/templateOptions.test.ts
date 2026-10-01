import {
  parseTemplateOptionBrackets,
  parseTemplatePlaceholders,
  placeholderValueKey,
  resolveTemplateOptions,
  convertTemplateMarkdownBold,
  fillTemplateContent,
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

  it('liest die Beschriftung vor der Klammer als Kontext', () => {
    const brackets = parseTemplateOptionBrackets('Mennell-Zeichen: [positiv/negativ]');
    expect(brackets[0].label).toBe('Mennell-Zeichen');
  });

  it('liefert ohne Doppelpunkt keine Beschriftung', () => {
    const brackets = parseTemplateOptionBrackets('Schwellung [links/rechts]');
    expect(brackets[0].label).toBeUndefined();
  });

  it('nutzt eine mit Doppelpunkt endende Vorzeile als Beschriftung', () => {
    const brackets = parseTemplateOptionBrackets('Mennell-Zeichen:\n[positiv/negativ]');
    expect(brackets[0].label).toBe('Mennell-Zeichen');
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

  it('erkennt eine Option auch HINTER dem Wert (Reihenfolge beim Ansagen egal)', () => {
    const result = resolveTemplateOptions('Position: [links/rechts]', ['15 rechts']);
    expect(result.content).toBe('Position: rechts');
    expect(result.remaining).toEqual(['15']);
  });

  it('trennt ein Optionswort aus der Mitte des Werts ab', () => {
    const result = resolveTemplateOptions('Position: [links/rechts]', ['5 cm rechts']);
    expect(result.content).toBe('Position: rechts');
    expect(result.remaining).toEqual(['5 cm']);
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

describe('Mehrere Werte in einer Vorlage', () => {
  const basfi: VoiceTemplate = {
    id: 20,
    name: 'BASFI',
    content: '**BASFI:**\nBei Aufnahme [Wert], vor Entlassung [Wert].',
  };

  const wirbelsaeule: VoiceTemplate = {
    id: 21,
    name: 'Funktionswerte',
    content: [
      '**Funktionswerte Wirbelsäule:**',
      'Schober: [Schober] cm',
      'Ott: [Ott] cm',
      'Atembreite: [Atembreite] cm.',
      'Kinn-Jugulum-Abstand: [Kinn-Jugulum] cm.',
      'Mennell-Zeichen: [positiv/negativ]',
    ].join('\n'),
  };

  it('zählt mehrfach verwendete Feldnamen als Vorkommen', () => {
    const placeholders = parseTemplatePlaceholders('A [Wert] B [Wert]', { duplicates: true });
    expect(placeholders.map((p) => placeholderValueKey(p))).toEqual(['wert', 'wert#2']);
    // Standard (ohne duplicates) liefert nur das erste Vorkommen.
    expect(parseTemplatePlaceholders('A [Wert] B [Wert]').map((p) => p.name)).toEqual(['wert']);
  });

  it('setzt mehrere Vorkommen des gleichen Feldes der Reihe nach', () => {
    const result = parseTemplateVoiceCommand('Vorlage BASFI 8 9', [basfi]);
    expect(result!.filledContent).toBe('BASFI:\nBei Aufnahme 8, vor Entlassung 9.');
    expect(result!.values).toEqual({ wert: '8', 'wert#2': '9' });
    expect(result!.unused).toBe('');
  });

  it('füllt benannte Felder unabhängig von der Reihenfolge', () => {
    const result = parseTemplateVoiceCommand(
      'Vorlage Funktionswerte Ott 7, Schober 5, Atembreite 14',
      [wirbelsaeule],
    );
    expect(result!.filledContent).toContain('Schober: 5 cm');
    expect(result!.filledContent).toContain('Ott: 7 cm');
    expect(result!.filledContent).toContain('Atembreite: 14 cm.');
  });

  it('findet Feldnamen auch mit Bindestrich oder getrennt geschrieben', () => {
    const mitBindestrich = parseTemplateVoiceCommand(
      'Vorlage Funktionswerte Kinn-Jugulum 12',
      [wirbelsaeule],
    );
    expect(mitBindestrich!.filledContent).toContain('Kinn-Jugulum-Abstand: 12 cm.');

    const getrennt = parseTemplateVoiceCommand(
      'Vorlage Funktionswerte kinn jugulum 12',
      [wirbelsaeule],
    );
    expect(getrennt!.filledContent).toContain('Kinn-Jugulum-Abstand: 12 cm.');
  });

  it('lässt den Wert eines erkannten Feldes nicht bis zum Textende laufen, wenn ein folgender Name verhört wird', () => {
    // "Kinnjugulumabstand" (ohne Bindestriche) wird nicht als "Kinn-Jugulum"
    // erkannt – früher landete der Rest dann komplett im Wert von "Atembreite".
    const result = parseTemplateVoiceCommand(
      'Vorlage Funktionswerte Schober 5, Ott 7, Atembreite 13, Kinnjugulumabstand 16',
      [wirbelsaeule],
    );
    expect(result!.filledContent).toContain('Atembreite: 13 cm.');
    expect(result!.filledContent).not.toContain('Kinnjugulumabstand');
    // Der abgetrennte Rest wird der Reihe nach dem nächsten offenen Feld zugeordnet.
    expect(result!.filledContent).toContain('Kinn-Jugulum-Abstand: 16 cm.');
  });

  it('verwirft ein zu stark verhörtes Beschriftungswort vor einer Ziffer, statt es in den Befund zu übernehmen', () => {
    // "Schrauber" statt "Schober" ist zu weit entfernt für die Ähnlichkeitsprüfung
    // (mehr als eine Editier-Operation) – darf aber nicht als Text landen.
    const result = parseTemplateVoiceCommand('Vorlage Funktionswerte Schrauber 5', [wirbelsaeule]);
    expect(result!.filledContent).toContain('Schober: 5 cm');
    expect(result!.filledContent).not.toContain('Schrauber');
  });

  it('kombiniert benannte Felder mit einer Optionsklammer', () => {
    const result = parseTemplateVoiceCommand(
      'Vorlage Funktionswerte Kinn-Jugulum 12, Mennell-Zeichen positiv',
      [wirbelsaeule],
    );
    expect(result!.filledContent).toContain('Mennell-Zeichen: positiv');
    expect(result!.filledContent).not.toContain('[positiv/negativ]');
  });

  it('setzt Wert und Einheit aus dem Diktat zusammen', () => {
    const result = parseTemplateVoiceCommand('Vorlage Funktionswerte Schober 5', [wirbelsaeule]);
    expect(result!.filledContent).toContain('Schober: 5 cm');
  });

  it('gibt die Beschriftung der Optionsklammer für die Anzeige mit', () => {
    const offen = parseTemplateVoiceCommand('Vorlage Funktionswerte Schober 5', [wirbelsaeule]);
    expect(offen!.optionGroups).toMatchObject([
      { options: ['positiv', 'negativ'], multiple: false, open: true, label: 'Mennell-Zeichen' },
    ]);

    const gefuellt = parseTemplateVoiceCommand(
      'Vorlage Funktionswerte Mennell-Zeichen positiv',
      [wirbelsaeule],
    );
    expect(gefuellt!.optionGroups).toMatchObject([{ open: false, label: 'Mennell-Zeichen' }]);
  });

  it('lässt ungefüllte Felder sichtbar stehen', () => {
    const result = parseTemplateVoiceCommand('Vorlage Funktionswerte Schober 5', [wirbelsaeule]);
    expect(result!.filledContent).toContain('Ott: [Ott] cm');
    expect(result!.filledContent).toContain('Mennell-Zeichen: [positiv/negativ]');
  });
});

describe('fillTemplateContent – Vorkommen', () => {
  it('nutzt vorkommensspezifische Schlüssel und fällt auf den einfachen zurück', () => {
    expect(fillTemplateContent('[Wert]/[Wert]', { wert: '1', 'wert#2': '2' })).toBe('1/2');
    expect(fillTemplateContent('[Wert]/[Wert]', { wert: '1' })).toBe('1/1');
  });
});

describe('Leere Zeilen am Vorlagenanfang', () => {
  // Regression: Beim Einsetzen wurde der Bausteininhalt mit `.trim()` beschnitten,
  // wodurch bewusst definierte leere Zeilen am Anfang verloren gingen – die Vorlage
  // begann dann nicht (wie vom Nutzer beabsichtigt) mit einer neuen Zeile/Absatz.
  const mitAbsatz: VoiceTemplate = {
    id: 40,
    name: 'Röntgen',
    content: '\n\nRöntgen-Thorax: [Wert]',
  };

  const mitZeilenumbruch: VoiceTemplate = {
    id: 41,
    name: 'Zusatz',
    content: '\nZusatzbefund: [Wert]',
  };

  it('behält einen führenden Absatz (zwei Umbrüche)', () => {
    const result = parseTemplateVoiceCommand('Vorlage Röntgen unauffällig', [mitAbsatz]);
    expect(result!.filledContent).toBe('\n\nRöntgen-Thorax: unauffällig');
  });

  it('behält einen führenden Zeilenumbruch', () => {
    const result = parseTemplateVoiceCommand('Vorlage Zusatz ohne Befund', [mitZeilenumbruch]);
    expect(result!.filledContent).toBe('\nZusatzbefund: ohne Befund');
  });

  it('entfernt weiterhin horizontale Einrückung an den Rändern', () => {
    const eingerückt: VoiceTemplate = {
      id: 42,
      name: 'Eingerückt',
      content: '  \nBefund: [Wert]  ',
    };
    const result = parseTemplateVoiceCommand('Vorlage Eingerückt stabil', [eingerückt]);
    expect(result!.filledContent).toBe('\nBefund: stabil');
  });
});

describe('Anzeige-Reihenfolge und Optionsstellung', () => {
  const mammakarzinom: VoiceTemplate = {
    id: 50,
    name: 'Mammakarzinom',
    content: '**Mammakarzinom:**\nPosition: [links/rechts]\nDurchmesser: [Durchmesser] cm',
  };

  it('füllt eine Option auch, wenn der Wert davor gesagt wird ("15 rechts")', () => {
    const result = parseTemplateVoiceCommand('Vorlage Mammakarzinom 15 rechts', [mammakarzinom]);
    expect(result).not.toBeNull();
    expect(result!.filledContent).toBe('Mammakarzinom:\nPosition: rechts\nDurchmesser: 15 cm');
    expect(result!.unused).toBe('');
  });

  it('füllt genauso bei "rechts 15"', () => {
    const result = parseTemplateVoiceCommand('Vorlage Mammakarzinom rechts 15', [mammakarzinom]);
    expect(result!.filledContent).toBe('Mammakarzinom:\nPosition: rechts\nDurchmesser: 15 cm');
    expect(result!.unused).toBe('');
  });

  it('liefert Felder und Optionsklammern mit Position in Vorlagen-Reihenfolge', () => {
    const result = parseTemplateVoiceCommand('Vorlage Mammakarzinom', [mammakarzinom]);
    const ordered = [
      ...result!.fields.map((f) => ({ kind: 'field' as const, position: f.position })),
      ...result!.optionGroups.map((g) => ({ kind: 'option' as const, position: g.position })),
    ].sort((a, b) => a.position - b.position);

    // Option "Position" steht in der Vorlage VOR dem Feld "Durchmesser".
    expect(ordered.map((item) => item.kind)).toEqual(['option', 'field']);
  });
});

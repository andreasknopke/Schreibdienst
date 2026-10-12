/**
 * Tests für den Vorlagen-Sprachbefehl (deterministisch, ohne LLM).
 */
import {
  parseTemplatePlaceholders,
  hasTemplatePlaceholders,
  fillTemplateContent,
  splitTemplateValues,
  parseTemplateVoiceCommand,
  templateVoiceBlockText,
  isTemplateBlockAtTail,
  parseTemplateOptionalBlocks,
  resolveTemplateOptionalBlocks,
  resolveTemplateOptionalPreview,
  spokenWordsOutsideTemplate,
  optionalBlockKeywords,
  matchesOptionalBlock,
  type VoiceTemplate,
} from '@/lib/templateVoiceCommand';

const blutdruck: VoiceTemplate = {
  id: 1,
  name: 'Blutdruck',
  content: 'Blutdruck [systolisch]/[diastolisch] mmHg.',
};

const puls: VoiceTemplate = {
  id: 2,
  name: 'Puls',
  content: 'Puls [puls=72]/min.',
};

const standard: VoiceTemplate = { id: 3, name: 'Standardbefund', content: 'Unauffälliger Befund.' };

const blutdruckKontrolle: VoiceTemplate = {
  id: 4,
  name: 'Blutdruck Kontrolle',
  content: 'RR-Kontrolle: [systolisch]/[diastolisch] mmHg.',
};

const templates = [blutdruck, puls, standard, blutdruckKontrolle];

describe('parseTemplatePlaceholders', () => {
  it('liest benannte Platzhalter in Reihenfolge', () => {
    const result = parseTemplatePlaceholders('RR [systolisch]/[diastolisch] mmHg');
    expect(result.map((p) => p.name)).toEqual(['systolisch', 'diastolisch']);
    expect(result[0].defaultValue).toBeUndefined();
  });

  it('liest Standardwerte', () => {
    const result = parseTemplatePlaceholders('Puls [puls=72]/min');
    expect(result[0].defaultValue).toBe('72');
  });

  it('normalisiert Namen (Groß-/Kleinschreibung, Satzzeichen)', () => {
    const result = parseTemplatePlaceholders('[Systolischer-Wert]');
    expect(result[0].name).toBe('systolischer wert');
    expect(result[0].rawName).toBe('Systolischer-Wert');
  });

  it('ignoriert Optionsklammern (mit Schrägstrich oder |)', () => {
    expect(hasTemplatePlaceholders('Befund [a/b]')).toBe(false);
    expect(hasTemplatePlaceholders('Befund [a|b]')).toBe(false);
    expect(hasTemplatePlaceholders('Befund [[a/b/c]]')).toBe(false);
    expect(hasTemplatePlaceholders('Befund [[ab]]')).toBe(false);
  });

  it('ignoriert leere Klammern', () => {
    expect(hasTemplatePlaceholders('Befund []')).toBe(false);
    expect(hasTemplatePlaceholders('Befund [wert]')).toBe(true);
  });

  it('liest runde Klammern als Feld, wenn sie die eigene Beschriftung wiederholen', () => {
    const result = parseTemplatePlaceholders('Schober: (Schober) cm\nOtt: (Ott) cm');
    expect(result.map((p) => p.rawName)).toEqual(['Schober', 'Ott']);
    expect(result[0].start).toBe(9);
    expect(result[0].end).toBe(18);
  });

  it('lässt normale Klammerzusätze unangetastet', () => {
    expect(hasTemplatePlaceholders('Befund (unauffällig) erhoben')).toBe(false);
    expect(hasTemplatePlaceholders('MRT (nativ) ohne Kontrastmittel')).toBe(false);
    expect(hasTemplatePlaceholders('Befund:\n(Schober) cm')).toBe(false);
  });

  it('erkennt runde Klammern auch nach Komma und ohne Doppelpunkt', () => {
    expect(parseTemplatePlaceholders('Schober (Schober) cm').map((p) => p.name)).toEqual(['schober']);
    expect(
      parseTemplatePlaceholders('Schober: (Schober) cm, Ott: (Ott) cm').map((p) => p.name),
    ).toEqual(['schober', 'ott']);
  });
});

describe('fillTemplateContent', () => {
  it('setzt Werte ein', () => {
    expect(fillTemplateContent('RR [systolisch]/[diastolisch]', { systolisch: '120', diastolisch: '80' })).toBe(
      'RR 120/80',
    );
  });

  it('nutzt den Standardwert, wenn kein Wert vorhanden ist', () => {
    expect(fillTemplateContent('Puls [puls=72]/min', {})).toBe('Puls 72/min');
  });

  it('lässt ungefüllte Felder sichtbar stehen', () => {
    expect(fillTemplateContent('RR [systolisch]/[diastolisch]', { systolisch: '120' })).toBe(
      'RR 120/[diastolisch]',
    );
  });

  it('Wert schlägt Standardwert', () => {
    expect(fillTemplateContent('Puls [puls=72]/min', { puls: '88' })).toBe('Puls 88/min');
  });

  it('lässt Optionsklammern unangetastet', () => {
    expect(fillTemplateContent('Schwellung [links/rechts]', { links: 'x' })).toBe('Schwellung [links/rechts]');
    expect(fillTemplateContent('Beschwerden [[morgens/abends]]', {})).toBe('Beschwerden [[morgens/abends]]');
  });

  it('füllt runde Beschriftungs-Klammern und behält normale Klammern', () => {
    expect(fillTemplateContent('Schober: (Schober) cm\nOtt: (Ott) cm', { schober: '5' })).toBe(
      'Schober: 5 cm\nOtt: (Ott) cm',
    );
    expect(fillTemplateContent('Befund (unauffällig) erhoben', {})).toBe('Befund (unauffällig) erhoben');
  });
});

describe('splitTemplateValues', () => {
  it('trennt an "zu"', () => {
    expect(splitTemplateValues('120 zu 80')).toEqual(['120', '80']);
  });

  it('trennt an Schrägstrich', () => {
    expect(splitTemplateValues('120/80')).toEqual(['120', '80']);
  });

  it('trennt benachbarte Zahlen, hält Zahl + Einheit zusammen', () => {
    expect(splitTemplateValues('120 80')).toEqual(['120', '80']);
    expect(splitTemplateValues('500 mg')).toEqual(['500 mg']);
    expect(splitTemplateValues('500 mg 20 mg')).toEqual(['500 mg', '20 mg']);
  });

  it('behandelt mehrteilige Angaben als einen Wert', () => {
    expect(splitTemplateValues('3 x täglich')).toEqual(['3 x täglich']);
  });
});

describe('parseTemplateVoiceCommand', () => {
  it('erkennt "Vorlage Blutdruck 120 zu 80"', () => {
    const result = parseTemplateVoiceCommand('Vorlage Blutdruck 120 zu 80', templates);
    expect(result).not.toBeNull();
    expect(result!.templateId).toBe(1);
    expect(result!.filledContent).toBe('Blutdruck 120/80 mmHg.');
    expect(result!.before).toBe('');
    expect(result!.after).toBe('');
  });

  it('unterstützt benannte Werte', () => {
    const result = parseTemplateVoiceCommand(
      'Vorlage Blutdruck systolisch 120 diastolisch 80',
      templates,
    );
    expect(result!.values).toEqual({ systolisch: '120', diastolisch: '80' });
    expect(result!.filledContent).toBe('Blutdruck 120/80 mmHg.');
  });

  it('fällt bei fehlendem Wert auf den Standardwert zurück', () => {
    const result = parseTemplateVoiceCommand('Vorlage Puls', templates);
    expect(result!.filledContent).toBe('Puls 72/min.');
  });

  it('fügt Vorlagen ohne Platzhalter ein', () => {
    const result = parseTemplateVoiceCommand('Vorlage Standardbefund', templates);
    expect(result!.filledContent).toBe('Unauffälliger Befund.');
    expect(result!.after).toBe('');
  });

  it('wählt den längsten passenden Vorlagennamen', () => {
    const result = parseTemplateVoiceCommand('Vorlage Blutdruck Kontrolle 120 zu 80', templates);
    expect(result!.templateId).toBe(4);
    expect(result!.filledContent).toBe('RR-Kontrolle: 120/80 mmHg.');
  });

  it('behält Text vor dem Befehl und hängt Überschuss hinten an', () => {
    const result = parseTemplateVoiceCommand(
      'Sehr geehrte Kollegen, Vorlage Blutdruck 120 zu 80 und der Patient ist stabil',
      templates,
    );
    expect(result!.before).toBe('Sehr geehrte Kollegen,');
    expect(result!.filledContent).toBe('Blutdruck 120/80 mmHg.');
    expect(result!.after).toBe('der Patient ist stabil');
  });

  it('meldet überschüssige Zahlenwerte statt sie anzuhängen', () => {
    const result = parseTemplateVoiceCommand('Vorlage Blutdruck 120 zu 80 96 55', templates);
    expect(result!.filledContent).toBe('Blutdruck 120/80 mmHg.');
    expect(result!.after).toBe('');
    expect(result!.unused).toBe('96 55');
  });

  it('hängt ohne Felder nichts an und fordert die KI-Integration an', () => {
    const result = parseTemplateVoiceCommand('Vorlage Standardbefund 120 zu 80', templates);
    expect(result!.needsIntegration).toBe(true);
    expect(result!.valueText).toBe('120 zu 80');
    // Roher Vorlageninhalt – die Werte setzt der Aufrufer per LLM ein.
    expect(result!.filledContent).toBe('Unauffälliger Befund.');
    expect(result!.after).toBe('');
    expect(result!.unused).toBe('');
  });

  it('fordert keine Integration ohne Werte oder mit Feldern', () => {
    expect(parseTemplateVoiceCommand('Vorlage Standardbefund', templates)!.needsIntegration).toBe(false);
    expect(parseTemplateVoiceCommand('Vorlage Blutdruck 120 zu 80', templates)!.needsIntegration).toBe(false);
    expect(parseTemplateVoiceCommand('Vorlage Blutdruck', templates)!.needsIntegration).toBe(false);
  });

  it('erhält Zeilenumbrüche der Vorlage', () => {
    const mehrzeilig: VoiceTemplate = {
      id: 9,
      name: 'Protokoll',
      content: 'Untersucher: Dr. Kaiser\nIndikation: Thorax\n\nDiagnose: unauffällig',
    };
    const result = parseTemplateVoiceCommand('Vorlage Protokoll', [mehrzeilig]);
    expect(result!.filledContent).toBe('Untersucher: Dr. Kaiser\nIndikation: Thorax\n\nDiagnose: unauffällig');
    expect(result!.filledContent).toContain('\n\n');
  });

  it('liefert die Formate des Bausteins relativ zum gefüllten Text', () => {
    const fett: VoiceTemplate = {
      id: 10,
      name: 'Fettbrief',
      content: 'Fett: wichtig\nRest: normal',
      formatRanges: [{ start: 0, end: 13, bold: true, italic: false, underline: false }],
    };
    const result = parseTemplateVoiceCommand('Vorlage Fettbrief', [fett]);
    expect(result!.formatRanges).toEqual([
      { start: 0, end: 13, bold: true, italic: false, underline: false },
    ]);
  });

  it('verschiebt Formate beim Einsetzen von Werten mit', () => {
    const fett: VoiceTemplate = {
      id: 11,
      name: 'RR',
      content: 'RR [sys]/[dia] mmHg\nEnde',
      formatRanges: [{ start: 0, end: 2, bold: true, italic: false, underline: false }],
    };
    const result = parseTemplateVoiceCommand('Vorlage RR 120 80', [fett]);
    expect(result!.filledContent).toBe('RR 120/80 mmHg\nEnde');
    // "RR" bleibt fett, der Umbruch bleibt erhalten.
    expect(result!.formatRanges).toEqual([
      { start: 0, end: 2, bold: true, italic: false, underline: false },
    ]);
  });

  it('füllt runde Beschriftungs-Klammern deterministisch – ohne LLM', () => {
    const wirbelsaeule: VoiceTemplate = {
      id: 12,
      name: 'Wirbelsäule',
      content: 'Schober: (Schober) cm\nOtt: (Ott) cm',
    };

    const result = parseTemplateVoiceCommand('Vorlage Wirbelsäule Schober 5 Ott 10', [wirbelsaeule]);
    expect(result).not.toBeNull();
    expect(result!.needsIntegration).toBe(false);
    expect(result!.filledContent).toBe('Schober: 5 cm\nOtt: 10 cm');
    expect(result!.unused).toBe('');
  });

  it('nimmt verhörte Beschriftungswörter NICHT in den Text', () => {
    // Regression: Das LLM schrieb „Schober:Schuber 5 cm“ – das verhörte Wort
    // steht als Beschriftung im Diktat und darf nicht in den Befund.
    const wirbelsaeule: VoiceTemplate = {
      id: 12,
      name: 'Wirbelsäule',
      content: 'Schober: (Schober) cm\nOtt: (Ott) cm',
    };

    const result = parseTemplateVoiceCommand('Vorlage Wirbelsäule Schuber 5 Ort 10', [wirbelsaeule]);
    expect(result!.filledContent).toBe('Schober: 5 cm\nOtt: 10 cm');
    expect(result!.unused).toBe('');
  });

  it('lässt ein Beschriftungs-Feld offen, wenn nur der Name gesagt wird', () => {
    const wirbelsaeule: VoiceTemplate = {
      id: 12,
      name: 'Wirbelsäule',
      content: 'Schober: (Schober) cm\nOtt: (Ott) cm',
    };

    const result = parseTemplateVoiceCommand('Vorlage Wirbelsäule Schober', [wirbelsaeule]);
    expect(result!.filledContent).toBe('Schober: (Schober) cm\nOtt: (Ott) cm');
  });

  it('ordnet ein verhörtes Wort auch bei vertauschter Reihenfolge zu', () => {
    const wirbelsaeule: VoiceTemplate = {
      id: 12,
      name: 'Wirbelsäule',
      content: 'Schober: (Schober) cm\nOtt: (Ott) cm',
    };

    const result = parseTemplateVoiceCommand('Vorlage Wirbelsäule Ott 10 Schuber 5', [wirbelsaeule]);
    expect(result!.filledContent).toBe('Schober: 5 cm\nOtt: 10 cm');
  });

  it('meldet erwartete Felder mit Füllstatus (Anzeige-Sicht)', () => {
    const wirbelsaeule: VoiceTemplate = {
      id: 12,
      name: 'Wirbelsäule',
      content: 'Schober: (Schober) cm\nOtt: (Ott) cm\nAtembreite: (Atembreite) cm',
    };

    const result = parseTemplateVoiceCommand('Vorlage Wirbelsäule Schober 5 Ott 10', [wirbelsaeule]);
    expect(result!.fields.map((f) => [f.key, f.label, f.filled, f.value])).toEqual([
      ['schober', 'Schober', true, '5'],
      ['ott', 'Ott', true, '10'],
      ['atembreite', 'Atembreite', false, undefined],
    ]);
  });

  it('unterscheidet Mehrfachfelder im Anzeigenamen', () => {
    const aufnahme: VoiceTemplate = {
      id: 14,
      name: 'Verlauf',
      content: 'Bei Aufnahme [Wert], vor Entlassung [Wert]',
    };

    const result = parseTemplateVoiceCommand('Vorlage Verlauf 8 9', [aufnahme]);
    expect(result!.fields.map((f) => [f.key, f.label, f.filled])).toEqual([
      ['wert', 'Wert', true],
      ['wert#2', 'Wert (2. Vorkommen)', true],
    ]);
    expect(result!.filledContent).toBe('Bei Aufnahme 8, vor Entlassung 9');
  });

  it('meldet, ob eine Optionsklammer noch offen ist', () => {
    const schwellung: VoiceTemplate = {
      id: 13,
      name: 'Schwellung',
      content: 'Schwellung [links/rechts]',
    };

    expect(
      parseTemplateVoiceCommand('Vorlage Schwellung rechts', [schwellung])!.optionGroups,
    ).toMatchObject([{ options: ['links', 'rechts'], multiple: false, open: false }]);

    // Keine Option genannt → Klammer bleibt stehen, Gruppe gilt als offen.
    expect(parseTemplateVoiceCommand('Vorlage Schwellung', [schwellung])!.optionGroups).toMatchObject([
      { options: ['links', 'rechts'], multiple: false, open: true },
    ]);
  });

  it('unterscheidet Einfach- und Mehrfachauswahl in der Anzeige', () => {
    const beschwerden: VoiceTemplate = {
      id: 15,
      name: 'Beschwerden',
      content: 'Beschwerden [[morgens/abends]]',
    };

    const result = parseTemplateVoiceCommand('Vorlage Beschwerden morgens und abends', [beschwerden]);
    expect(result!.optionGroups).toMatchObject([
      { options: ['morgens', 'abends'], multiple: true, open: false },
    ]);
    expect(result!.filledContent).toBe('Beschwerden morgens und abends');
  });

  it('meldet bei Vorlagen ohne Felder die KI-Integration', () => {
    const result = parseTemplateVoiceCommand('Vorlage Standardbefund 120 zu 80', templates);
    expect(result!.fields).toEqual([]);
    expect(result!.optionGroups).toEqual([]);
    expect(result!.needsIntegration).toBe(true);
  });

  it('reagiert NICHT ohne bekanntes Vorlagenwort und lässt den Text in Ruhe', () => {
    expect(parseTemplateVoiceCommand('In der Vorlage sehen wir einen Befund', templates)).toBeNull();
    expect(parseTemplateVoiceCommand('Vorlage unbekannt 120 zu 80', templates)).toBeNull();
  });

  it('reagiert NICHT ohne Triggerwort', () => {
    expect(parseTemplateVoiceCommand('Blutdruck 120 zu 80', templates)).toBeNull();
  });

  it('ist tolerant gegenüber Groß-/Kleinschreibung und Worttrennung', () => {
    const result = parseTemplateVoiceCommand('vorlage blutdruck 120 zu 80', templates);
    expect(result!.templateId).toBe(1);
  });

  it('behandelt "Textbaustein" als Trigger', () => {
    const result = parseTemplateVoiceCommand('Textbaustein Puls 88', templates);
    expect(result!.templateId).toBe(2);
    expect(result!.filledContent).toBe('Puls 88/min.');
  });

  it('gibt null bei leerer Eingabe oder ohne Vorlagen', () => {
    expect(parseTemplateVoiceCommand('', templates)).toBeNull();
    expect(parseTemplateVoiceCommand('Vorlage Blutdruck 120 zu 80', [])).toBeNull();
  });
});

describe('templateVoiceBlockText / isTemplateBlockAtTail', () => {
  it('fügt Prosa, Baustein und Prosa ohne überflüssige Trenner zusammen', () => {
    const result = parseTemplateVoiceCommand(
      'Vor dem Befund, Vorlage Puls 88, danach noch etwas',
      templates,
    )!;
    expect(templateVoiceBlockText(result)).toBe('Vor dem Befund, Puls 88/min. danach noch etwas');
  });

  it('erkennt denselben Block am Ende (auch mit Rand-Leerraum)', () => {
    const block = 'Schober: 5 cm\nOtt: 10 cm';
    expect(isTemplateBlockAtTail(`Befund.\n${block}`, block)).toBe(true);
    expect(isTemplateBlockAtTail(`Befund.\n${block}  \n`, ` ${block} `)).toBe(true);
    expect(isTemplateBlockAtTail(`Befund.\n${block}\nNachtrag.`, block)).toBe(false);
    expect(isTemplateBlockAtTail('', block)).toBe(false);
    expect(isTemplateBlockAtTail('Befund.', '')).toBe(false);
  });

  it('verhindert, dass eine erneut genannte Vorlage die Werte doppelt einsetzt', () => {
    // Regression: Nach dem Füll-Modus blieb nur die Optionsklammer offen. Der
    // Arzt nannte die Vorlage erneut – die ganze Vorlage landete ein zweites Mal
    // im Feld. Der Block stand bereits am Ende und darf nicht erneut angehängt
    // werden.
    const wirbelsaeule: VoiceTemplate = {
      id: 12,
      name: 'Wirbelsäule',
      content: 'Schober: (Schober) cm\nOtt: (Ott) cm',
    };
    const repeat = parseTemplateVoiceCommand('Vorlage Wirbelsäule Schober 5 Ott 10', [wirbelsaeule])!;
    const block = templateVoiceBlockText(repeat);
    const existing = `Befund.\n${block}`;
    expect(isTemplateBlockAtTail(existing, templateVoiceBlockText(repeat))).toBe(true);
  });
});

describe('Optionale Sätze {{ … }}', () => {
  it('findet optionale Blöcke in Reihenfolge', () => {
    const blocks = parseTemplateOptionalBlocks('A.{{ eins }} B {{ zwei }}');
    expect(blocks.map((b) => b.text)).toEqual(['eins', 'zwei']);
  });

  it('liefert markante Wörter (ohne Stoppwörter und zu kurze Wörter)', () => {
    const kws = optionalBlockKeywords('Der Patient ist mobil und schmerzfrei.');
    expect(kws).toContain('mobil');
    expect(kws).toContain('schmerzfrei');
    expect(kws).not.toContain('patient');
    expect(kws).not.toContain('ist');
    expect(kws).not.toContain('und');
  });

  it('matcht nur, wenn ein markantes Wort gesagt wurde', () => {
    expect(matchesOptionalBlock('Der Patient ist mobil.', 'der patient ist mobil')).toBe(true);
    expect(matchesOptionalBlock('Der Patient ist mobil.', 'der patient ist stabil')).toBe(false);
  });

  it('ersetzt bei Treffer, entfernt sonst den ganzen Block', () => {
    const content = 'Befund.{{ Zusatz Mobilisation }} Ende.';
    expect(resolveTemplateOptionalBlocks(content, 'mobilisation').content).toBe('Befund.Zusatz Mobilisation Ende.');
    expect(resolveTemplateOptionalBlocks(content, 'nichts').content).toBe('Befund.Ende.');
  });

  it('entfernt ein angrenzendes Leerzeichen beim Ausschluss', () => {
    expect(resolveTemplateOptionalBlocks('A {{ weg }} B', 'nichts').content).toBe('A B');
  });

  describe('im Sprachbefehl', () => {
    const template: VoiceTemplate = {
      id: 20,
      name: 'Wirbelsäule',
      content: 'Befund: unauffällig.{{ Der Patient ist mobil und schmerzfrei. }}',
    };

    it('nennt der Arzt den Block nicht, wird der Satz weggelassen', () => {
      const result = parseTemplateVoiceCommand('Vorlage Wirbelsäule', [template])!;
      expect(result.filledContent).not.toContain('mobil');
      expect(result.filledContent).toBe('Befund: unauffällig.');
    });

    it('nennt der Arzt ein markantes Wort, wird der Satz eingesetzt', () => {
      const result = parseTemplateVoiceCommand('Vorlage Wirbelsäule mobil', [template])!;
      expect(result.filledContent).toContain('Der Patient ist mobil und schmerzfrei.');
    });

    it('füllt Felder innerhalb eines eingeschlossenen Blocks', () => {
      const withField: VoiceTemplate = {
        id: 21,
        name: 'Befund',
        content: 'Grundbefund.{{ Bei Aufnahme [Wert] mg. }}',
      };
      const result = parseTemplateVoiceCommand('Vorlage Befund aufnahme 40', [withField])!;
      expect(result.filledContent).toContain('Bei Aufnahme 40 mg.');
    });

    it('entfernt Felder eines ausgeschlossenen Blocks mit', () => {
      const withField: VoiceTemplate = {
        id: 22,
        name: 'Befund',
        content: 'Grundbefund.{{ Bei Aufnahme [Wert] mg. }}',
      };
      const result = parseTemplateVoiceCommand('Vorlage Befund', [withField])!;
      expect(result.filledContent).toBe('Grundbefund.');
      expect(result.fields).toHaveLength(0);
    });
  });

  /**
   * Die Vorschau-Karte („Baustein erkannt“ / „Werte ansagen“) soll zeigen,
   * welche optionalen Sätze die Vorlage bereithält: eingesetzte Blöcke ohne
   * Klammern, nicht ausgelöste weiterhin als `{{ … }}`. Der Text, der ins Feld
   * kommt (`filledContent`), bleibt davon unberührt.
   */
  describe('Vorschau (Anzeige)', () => {
    const thorax: VoiceTemplate = {
      id: 30,
      name: 'CT Thorax',
      content: 'CT Thorax.{{ Bei Aufnahme bestand Fieber. }} Kein Erguss.',
    };

    it('hält einen nicht ausgelösten Satz als {{ … }} in der Vorschau', () => {
      const result = parseTemplateVoiceCommand('Vorlage CT Thorax', [thorax])!;
      expect(result.previewContent).toBe('CT Thorax.{{ Bei Aufnahme bestand Fieber. }} Kein Erguss.');
      // Der eingesetzte Text bleibt ohne den optionalen Satz (mitsamt dem
      // angrenzenden Leerzeichen, siehe `resolveTemplateOptionalBlocks`).
      expect(result.filledContent).toBe('CT Thorax.Kein Erguss.');
    });

    it('listet den Block mit Auslösewörtern', () => {
      const result = parseTemplateVoiceCommand('Vorlage CT Thorax', [thorax])!;
      expect(result.optionalBlocks).toHaveLength(1);
      expect(result.optionalBlocks[0].included).toBe(false);
      expect(result.optionalBlocks[0].keywords).toEqual(['aufnahme', 'bestand', 'fieber']);
    });

    it('setzt einen ausgelösten Satz auch in der Vorschau ohne Klammern', () => {
      const result = parseTemplateVoiceCommand('Vorlage CT Thorax fieber', [thorax])!;
      expect(result.optionalBlocks[0].included).toBe(true);
      expect(result.previewContent).toBe('CT Thorax.Bei Aufnahme bestand Fieber. Kein Erguss.');
      expect(result.previewContent).toBe(result.filledContent);
    });

    it('füllt Werte außerhalb, aber nicht innerhalb eines offenen Blocks', () => {
      const withField: VoiceTemplate = {
        id: 31,
        name: 'Grundbefund',
        content: 'Grundbefund: [Befund].{{ Bei Aufnahme [Wert] mg. }}',
      };
      const result = parseTemplateVoiceCommand('Vorlage Grundbefund unauffällig', [withField])!;
      expect(result.previewContent).toBe('Grundbefund: unauffällig.{{ Bei Aufnahme [Wert] mg. }}');
      expect(result.filledContent).toBe('Grundbefund: unauffällig.');
    });

    it('löst Optionsklammern außerhalb des offenen Blocks wie beim Einsetzen auf', () => {
      const withOption: VoiceTemplate = {
        id: 32,
        name: 'Position',
        content: 'Position: [links/rechts].{{ Bei Aufnahme [Wert] mg. }}',
      };
      const result = parseTemplateVoiceCommand('Vorlage Position rechts', [withOption])!;
      expect(result.filledContent).toBe('Position: rechts.');
      expect(result.previewContent).toBe('Position: rechts.{{ Bei Aufnahme [Wert] mg. }}');
    });

    it('lässt die Vorschau weg, wenn die Vorlage keine optionalen Sätze hat', () => {
      const result = parseTemplateVoiceCommand('Vorlage Puls', [puls])!;
      expect(result.optionalBlocks).toEqual([]);
      expect(result.previewContent).toBeUndefined();
    });

    it('behält die Vorschau-Maske aus dem Inhalt heraus', () => {
      const withMarker: VoiceTemplate = {
        id: 33,
        name: 'Marker',
        content: 'A.{{ Zusatz Mobilisation }} B',
      };
      const result = parseTemplateVoiceCommand('Vorlage Marker', [withMarker])!;
      expect(result.previewContent).toBe('A.{{ Zusatz Mobilisation }} B');
    });
  });

  describe('resolveTemplateOptionalPreview', () => {
    it('gibt ohne optionale Sätze keine Vorschau zurück', () => {
      const { blocks, previewContent } = resolveTemplateOptionalPreview('Puls [puls]/min.', '', {});
      expect(blocks).toEqual([]);
      expect(previewContent).toBeUndefined();
    });

    it('verschiebt den Block nicht, wenn davor Werte eingesetzt werden', () => {
      const { previewContent } = resolveTemplateOptionalPreview(
        'Schober: [schober] cm {{ Der Patient ist mobil. }}',
        '',
        { schober: '5' },
      );
      expect(previewContent).toBe('Schober: 5 cm {{ Der Patient ist mobil. }}');
    });
  });

  describe('spokenWordsOutsideTemplate', () => {
    const text = 'Auf Grund von einem akuten Schub der rheumatoiden Arthritis.';

    it('meldet keine Wörter, wenn die Äußerung nur Wörter des Bausteins wiederholt', () => {
      expect(spokenWordsOutsideTemplate(text, 'grund war ein akuter schub')).toEqual([]);
    });

    it('meldet nur die wirklich neuen Wörter', () => {
      expect(spokenWordsOutsideTemplate(text, 'grund war ein akuter schub und der Patient ist stabil'))
        .toEqual(['stabil']);
    });

    it('ignoriert Funktionswörter', () => {
      expect(spokenWordsOutsideTemplate('Puls 72/min.', 'und der ist bei')).toEqual([]);
    });
  });

  /**
   * Die Wörter, die einen optionalen Satz auslösen, sind kein Wert: Sie stehen
   * durch den eingesetzten Satz bereits im Text. Wurden sie früher an die
   * KI-Integration gegeben, hat das Modell den gerade eingesetzten Satz
   * umgeschrieben – im Extremfall fiel der Rest des Satzes weg.
   */
  describe('keine KI-Integration, wenn der ausgelöste Satz schon alles sagt', () => {
    const aufnahme: VoiceTemplate = {
      id: 40,
      name: 'Aufnahme',
      content:
        'Eine stationäre Aufnahme war auf Grund von {{ einem akuten Schub der rheumatoiden Arthritis }} aktuell notwendig.',
    };

    it('setzt den Satz ein und fordert keine Integration an', () => {
      const result = parseTemplateVoiceCommand('Vorlage Aufnahme grund war ein akuter schub', [aufnahme])!;
      expect(result.optionalBlocks[0].included).toBe(true);
      expect(result.filledContent).toBe(
        'Eine stationäre Aufnahme war auf Grund von einem akuten Schub der rheumatoiden Arthritis aktuell notwendig.',
      );
      expect(result.needsIntegration).toBe(false);
    });

    it('fordert die Integration weiterhin, wenn der Arzt etwas Neues dazu sagt', () => {
      const result = parseTemplateVoiceCommand(
        'Vorlage Aufnahme grund war ein akuter schub und der Patient ist stabil',
        [aufnahme],
      )!;
      expect(result.needsIntegration).toBe(true);
      expect(result.valueText).toContain('stabil');
    });

    it('lässt die Integration ohne optionale Sätze unverändert', () => {
      const result = parseTemplateVoiceCommand('Vorlage Standardbefund 120 zu 80', [standard])!;
      expect(result.needsIntegration).toBe(true);
      expect(result.valueText).toBe('120 zu 80');
    });

    it('fordert die Integration, wenn der Block nicht ausgelöst wurde', () => {
      const result = parseTemplateVoiceCommand('Vorlage Aufnahme 120 zu 80', [aufnahme])!;
      expect(result.optionalBlocks[0].included).toBe(false);
      expect(result.needsIntegration).toBe(true);
    });
  });
});

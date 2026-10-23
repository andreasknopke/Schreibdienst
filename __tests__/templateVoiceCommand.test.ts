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
  isTemplateBlockPresent,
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

  /**
   * Vorlagenname mit Bindestrich und als ein Wort gesprochen.
   *
   * Fehlerbild (23.10.2026): Der Arzt sagte „Vorlage MEM-Test" bzw. „Vorlage
   * Memtest" — beides erkannte das Programm nicht, obwohl die Vorlage „MEM-Test"
   * heißt.
   *
   * Ursache: Die Äußerung wurde nur an Leerzeichen zerlegt. „MEM-Test" ergab
   * damit **ein** Vergleichswort `"mem test"` (mit Leerzeichen!), das nie gleich
   * dem Namens-Token `"mem"` sein konnte. „Memtest" wiederum ist ein Wort, der
   * Name hat aber zwei Tokens.
   */
  describe('Bindestrich und zusammengezogen gesprochen', () => {
    const memTest = { id: 9, name: 'MEM-Test', content: 'Punkte gesamt: [Wert]' };
    const memOnly = { id: 10, name: 'MEM', content: 'Kurztest.' };

    it('erkennt den Bindestrich-Namen', () => {
      expect(parseTemplateVoiceCommand('Vorlage MEM-Test', [memTest])!.templateId).toBe(9);
    });

    it('erkennt den zusammengezogen gesprochenen Namen', () => {
      // „Memtest" — zwei Namens-Tokens in einem Wort.
      expect(parseTemplateVoiceCommand('Vorlage Memtest', [memTest])!.templateId).toBe(9);
    });

    it('erkennt die getrennt gesprochene Form', () => {
      expect(parseTemplateVoiceCommand('Vorlage MEM Test', [memTest])!.templateId).toBe(9);
    });

    it('nimmt bei mehreren Treffern den spezifischeren Namen', () => {
      // „MEM-Test" schlägt „MEM", weil es mehr Tokens hat.
      const result = parseTemplateVoiceCommand('Vorlage MEM-Test 7', [memOnly, memTest]);
      expect(result!.templateId).toBe(9);
    });

    it('übernimmt die Werte hinter dem zusammengezogenen Namen', () => {
      const result = parseTemplateVoiceCommand('Vorlage Memtest 7', [memTest]);
      expect(result!.values).toEqual({ wert: '7' });
    });

    it('erkennt den Namen auch mitten in einer längeren Äußerung', () => {
      const result = parseTemplateVoiceCommand(
        'Sehr geehrte Kollegen, Vorlage MEM-Test 7 und der Patient ist stabil',
        [memTest],
      );
      expect(result!.before).toBe('Sehr geehrte Kollegen,');
      expect(result!.values).toEqual({ wert: '7' });
    });

    it('verwechselt einen anderen Namen nicht mit dem Bindestrich-Namen', () => {
      // Bewusst exakt: Ein Fehltreffer würde die falsche Vorlage einsetzen.
      expect(parseTemplateVoiceCommand('Vorlage Memo', [memTest])).toBeNull();
      expect(parseTemplateVoiceCommand('Vorlage Tests', [memTest])).toBeNull();
    });

    it('erkennt die Äußerung aus dem Bericht, dreimal genannt', () => {
      // Der Arzt nannte die Vorlage dreimal hintereinander; die erste Nennung
      // muss greifen. Ob der Rest als Wert taugt, ist eine eigene Frage — hier
      // zählt, dass die Vorlage überhaupt gefunden wird.
      const result = parseTemplateVoiceCommand(
        'Vorlage MEM-Test Vorlage Memtest Vorlage MEM-Test.',
        [memTest],
      );
      expect(result!.templateId).toBe(9);
    });

    it('erkennt beide Schreibweisen eines Bindestrich-Namens unabhängig von der Vorlagen-Schreibweise', () => {
      // Die Vorlage darf „MEM-Test“ heißen, auch wenn der Arzt „Memtest“ sagt —
      // und umgekehrt.
      const ohneBindestrich = { id: 11, name: 'MEMtest', content: 'Punkte gesamt: [Wert]' };
      expect(parseTemplateVoiceCommand('Vorlage MEM-Test', [ohneBindestrich])!.templateId).toBe(11);
      expect(parseTemplateVoiceCommand('Vorlage Memtest', [memTest])!.templateId).toBe(9);
      expect(parseTemplateVoiceCommand('Vorlage MEM-Test', [memTest])!.templateId).toBe(9);
    });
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

  /**
   * „Briefvorlage“ ist das Aufrufwort für eine Vorlage mit **Abschnitten**.
   * Technisch ein Alias — es gelten dieselben Regeln wie bei „Vorlage“.
   */
  it('behandelt "Briefvorlage" als Trigger', () => {
    const result = parseTemplateVoiceCommand('Briefvorlage Puls 88', templates);
    expect(result!.templateId).toBe(2);
    expect(result!.filledContent).toBe('Puls 88/min.');
  });

  it('erkennt "Briefvorlage" ohne Werte (reiner Aufruf)', () => {
    const result = parseTemplateVoiceCommand('Briefvorlage Blutdruck', templates);
    expect(result!.templateId).toBe(1);
    expect(result!.rawValueText).toBe('');
  });

  it('ist bei "briefvorlage" tolerant gegenüber der Schreibweise', () => {
    expect(parseTemplateVoiceCommand('briefvorlage blutdruck 120 zu 80', templates)!.templateId).toBe(1);
  });

  it('reagiert NICHT auf "Briefvorlage" ohne bekannten Namen', () => {
    expect(parseTemplateVoiceCommand('Briefvorlage unbekannt', templates)).toBeNull();
  });

  it('gibt null bei leerer Eingabe oder ohne Vorlagen', () => {
    expect(parseTemplateVoiceCommand('', templates)).toBeNull();
    expect(parseTemplateVoiceCommand('Vorlage Blutdruck 120 zu 80', [])).toBeNull();
  });
});

describe('templateVoiceBlockText / isTemplateBlockPresent', () => {
  it('fügt Prosa, Baustein und Prosa ohne überflüssige Trenner zusammen', () => {
    const result = parseTemplateVoiceCommand(
      'Vor dem Befund, Vorlage Puls 88, danach noch etwas',
      templates,
    )!;
    expect(templateVoiceBlockText(result)).toBe('Vor dem Befund, Puls 88/min. danach noch etwas');
  });

  /**
   * Die Regel des Dopplungs-Schutzes ist „auffindbar“, nicht „am Ende“.
   *
   * Grund (ADR 0003): Bei einer Briefvorlage stehen die gewählten Sätze an ihren
   * Abschnitten, also **mitten** im Text. Ein „am Ende“-Vergleich träfe dort nie
   * zu, und die erneute Nennung würde die ganze Vorlage ein zweites Mal einsetzen.
   */
  it('erkennt denselben Block an beliebiger Stelle (auch mit Rand-Leerraum)', () => {
    const block = 'Schober: 5 cm\nOtt: 10 cm';
    expect(isTemplateBlockPresent(`Befund.\n${block}`, block)).toBe(true);
    expect(isTemplateBlockPresent(`Befund.\n${block}  \n`, ` ${block} `)).toBe(true);
    // Der entscheidende Fall: Text **hinter** dem Block (Abschnitts-Einsetzen).
    expect(isTemplateBlockPresent(`Befund.\n${block}\nNachtrag.`, block)).toBe(true);
    expect(isTemplateBlockPresent('', block)).toBe(false);
    expect(isTemplateBlockPresent('Befund.', '')).toBe(false);
    expect(isTemplateBlockPresent('Befund.', block)).toBe(false);
  });

  it('verhindert, dass eine erneut genannte Vorlage die Werte doppelt einsetzt', () => {
    // Regression: Nach dem Füll-Modus blieb nur die Optionsklammer offen. Der
    // Arzt nannte die Vorlage erneut – die ganze Vorlage landete ein zweites Mal
    // im Feld. Der Block steht bereits im Text und darf nicht erneut angehängt
    // werden.
    const wirbelsaeule: VoiceTemplate = {
      id: 12,
      name: 'Wirbelsäule',
      content: 'Schober: (Schober) cm\nOtt: (Ott) cm',
    };
    const repeat = parseTemplateVoiceCommand('Vorlage Wirbelsäule Schober 5 Ott 10', [wirbelsaeule])!;
    const block = templateVoiceBlockText(repeat);
    const existing = `Befund.\n${block}`;
    expect(isTemplateBlockPresent(existing, templateVoiceBlockText(repeat))).toBe(true);
  });
});

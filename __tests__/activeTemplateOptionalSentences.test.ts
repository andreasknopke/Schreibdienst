/**
 * Verdrahtungstest: Optionale Sätze beim **per Klick** geöffneten Baustein.
 *
 * Fehlerbild vorher: Eine Vorlage mit optionalen Sätzen ließ sich nur über den
 * Sprachbefehl vollständig nutzen. Wer sie in der Werkzeugleiste anklickte, bekam
 * nur den Grundtext – die Schlagwörter waren weder sichtbar noch wirksam, und
 * eine Ansage lief in die KI-Einarbeitung statt deterministisch zugeordnet zu
 * werden.
 *
 * `app/page.tsx` ist eine riesige Client-Komponente und lässt sich nicht isoliert
 * rendern. Wie bei `exportBarPin.test.ts` und `controlBarLayout.test.ts` wird
 * deshalb der Quelltext auf die entscheidenden Muster geprüft; die Textlogik
 * selbst ist in `templateOptionalSentences.test.ts` abgedeckt.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const source = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
/** Der Baustein-Bereich in der grünen Box. */
const greenBox = source.slice(
  source.indexOf('🧩 Aktiver Baustein:'),
  source.indexOf('pendingTemplateInsertChoice &&'),
);

describe('Optionale Sätze im aktiven Baustein', () => {
  it('hält die Auswahl der optionalen Sätze als eigenen Zustand', () => {
    expect(source).toMatch(
      /const \[activeOptionalSelections, setActiveOptionalSelections\] = useState<OptionalSelectionMap>\(\{\}\)/,
    );
    expect(source).toMatch(/const activeOptionalSelectionsRef = useRef\(activeOptionalSelections\)/);
  });

  it('setzt die Auswahl beim Öffnen eines Bausteins per Klick zurück', () => {
    // Sonst lebte die Auswahl des vorherigen Bausteins weiter. Der gemeinsame
    // `openBaustein` setzt die Auswahl auf `selections ?? {}`; der Klick-Pfad
    // übergibt keine `selections`, also beginnt die Auswahl leer.
    const open = source.slice(
      source.indexOf('const openBaustein = useCallback'),
      source.indexOf('const insertTemplateIntoField'),
    );
    expect(open).toContain('const nextSelections = selections ?? {}');
    expect(open).toContain('activeOptionalSelectionsRef.current = nextSelections');
    expect(open).toContain('setActiveOptionalSelections(nextSelections)');
    const insert = source.slice(
      source.indexOf('const insertTemplateIntoField'),
      source.indexOf('const handleTemplateSelection'),
    );
    expect(insert).toContain('openBaustein({ template, content: nextText, formatRanges: nextFormats })');
  });

  it('beginnt beim nächsten Baustein mit dem Stand, der eingesetzt wurde', () => {
    // Der Füll-Modus kennt die Auswahl; die grüne Box muss sie übernehmen.
    expect(source).toMatch(/session\.selectedOptionals,/);
    expect(source).toMatch(/outcome\.session\.selectedOptionals/);
    // Der Sprach-Pfad reicht die Auswahl als `selections` an `openBaustein`
    // weiter, der sie als `nextSelections` in den Zustand übernimmt.
    expect(source).toMatch(/openBaustein\(\{[\s\S]*?selections,/);
    const open = source.slice(
      source.indexOf('const openBaustein = useCallback'),
      source.indexOf('const insertTemplateIntoField'),
    );
    expect(open).toContain('activeOptionalSelectionsRef.current = nextSelections');
  });

  it('hat genau eine Stelle, die den Text nachzieht', () => {
    const calls = source.match(/patchOptionalSentenceLines\(/g) ?? [];
    expect(calls).toHaveLength(1);
    expect(source).toContain('const applyActiveOptionalSelections = useCallback(');
  });

  it('zieht nur die betroffenen Zeilen nach (kein Neuaufbau des Blocks)', () => {
    const apply = source.slice(
      source.indexOf('const applyActiveOptionalSelections'),
      source.indexOf('const toggleActiveOptionalSentence'),
    );
    // Zeilenweises Nachziehen statt Block-Neuaufbau: Nach einer KI-Einarbeitung
    // wäre der alte Block nicht mehr auffindbar (Dopplung, Fehler 19.10.2026).
    expect(apply).toContain('patchOptionalSentenceLines(content, items, previous, next, {');
    expect(apply).not.toContain('buildOptionalSentenceBlocks');
    // Formate inhaltsbasiert nachziehen.
    expect(apply).toContain('remapRichTextRangesByContent');
  });

  it('arbeitet neue Klammer-Angaben aus dem Klick-Pfad sofort ein', () => {
    const apply = source.slice(
      source.indexOf('const applyActiveOptionalSelections'),
      source.indexOf('const toggleActiveOptionalSentence'),
    );
    // Auftrag mit `force` läuft auch, während der Baustein aktiv ist.
    expect(apply).toContain('force: true');
    expect(apply).toContain('findOptionalSentenceLine(nextContent, entry.sentence)');
    expect(apply).toContain('void flushAnnotationIntegrationRef.current?.()');
    // Nach der Einarbeitung steckt die Angabe im Satz → nicht erneut anhängen.
    expect(apply).toContain('onIntegrated:');
    expect(apply).toContain('annotation: undefined');
  });

  it('ersetzt per Sprachbefehl nichts — dort wird nur angehängt', () => {
    // Das Direkt-Diktat hat den Text bereits an die Ziel-App gesendet; dort kann
    // nichts zurückgenommen werden.
    expect(source).toContain('applyActiveOptionalSelections(classification.selections, { appendOnly: true });');
  });

  it('liest den Feldstand aus dem Ref, nicht aus dem Render-Closure', () => {
    // **Regression 19.10.2026:** Im VAD-Pfad ist der Callback eingefroren. Mit
    // einem veralteten Stand (leer) ersetzte die Textoperation den ganzen
    // Feldinhalt durch die eben gewählten Sätze — alle anderen Sätze waren weg.
    const apply = source.slice(
      source.indexOf('const applyActiveOptionalSelections'),
      source.indexOf('const toggleActiveOptionalSentence'),
    );
    expect(apply).toContain('textValueRefs.current[getRichTextStateKey(field)]');
    expect(apply).not.toContain('getTextForBefundField(field)');
  });

  it('zieht den Textlauf mit, damit der nächste Commit ihn nicht überschreibt', () => {
    // Feld und `committedUtterancesRef` müssen denselben Stand haben; sonst
    // greift der Vollersetzungs-Zweig und entfernt die Sätze wieder.
    const apply = source.slice(
      source.indexOf('const applyActiveOptionalSelections'),
      source.indexOf('const toggleActiveOptionalSentence'),
    );
    expect(apply).toContain("if (getRichTextStateKey(field) === 'transcript')");
    expect(apply).toContain('committedUtterancesRef.current = nextContent.trim() ? [nextContent] : [];');
    expect(apply).toContain('setCommittedUtterances(committedUtterancesRef.current);');
  });

  it('führt den Handler in den Abhängigkeiten des VAD-Drains', () => {
    const depsLine = source.slice(
      source.indexOf('const drainVadCommitQueue = useCallback'),
      source.indexOf('// VAD Utterance Handler'),
    ).match(/\}, \[([^\]]*)\]\);/);
    expect(depsLine?.[1]).toContain('applyActiveOptionalSelections');
  });
  it('ordnet eine Ansage auch ohne Füll-Modus deterministisch zu', () => {
    // Die **Regel** selbst prüft `bausteinUtterance.test.ts` (Auswahl ohne
    // Füll-Modus). Hier bleibt nur die Verdrahtung: Die Einordnung läuft vor dem
    // Diktat-Pfad, und der Auswahl-Zweig setzt die Sätze wörtlich ein.
    const drain = source.slice(
      source.indexOf('const drainVadCommitQueue = useCallback'),
      source.indexOf('// VAD Utterance Handler'),
    );
    const classification = drain.indexOf('classifyUtterance(buildUtteranceContext())');
    const dictationPath = drain.indexOf('applyOnlineUtteranceToText');
    expect(classification).toBeGreaterThan(0);
    expect(dictationPath).toBeGreaterThan(0);
    expect(classification).toBeLessThan(dictationPath);
    expect(drain).toContain("classification.kind === 'selection'");
    expect(drain).toContain('classification.selections');
  });

  it('meldet die Zuordnung im Log mit Auslöser und übrigem Text', () => {
    expect(source).toMatch(/auslöser: classification\.matches\.map\(\(match\) => match\.match\)/);
    // Was nicht verwendet wurde, darf nicht unbemerkt verschwinden.
    expect(source).toMatch(/nichtVerwendet: classification\.remainder/);
  });

  it('zeigt die Schlagwörter anklickbar in der grünen Box', () => {
    expect(greenBox).not.toBe('');
    expect(greenBox).toContain('<OptionalSentenceList');
    expect(greenBox).toMatch(/optionalSentenceInfos\(/);
    expect(greenBox).toContain('onToggle={toggleActiveOptionalSentence}');
  });

  it('räumt die Auswahl beim Beenden des Bausteins auf', () => {
    // Das ✕ in der grünen Box nutzt den gemeinsamen Schließen-Helfer.
    expect(greenBox).toContain('onClick={closeBaustein}');
    const close = source.slice(
      source.indexOf('const closeBaustein = useCallback'),
      source.indexOf('const openBausteinAsBlock'),
    );
    expect(close).toContain('activeOptionalSelectionsRef.current = {}');
    expect(close).toContain('setActiveTemplateContext(null)');
    expect(close).toContain('setTemplateRecognition(null)');
  });

  it('schließt den Baustein beim „fertig“ (keine Vorschau stehen lassen)', () => {
    // Beim Abschluss per Befehl wird eingesetzt und geschlossen – die Vorschau
    // (zentral bzw. Werkzeugleiste) verschwindet damit.
    expect(source).toMatch(/closeAfterInsert: outcome\.kind === 'complete'/);
    expect(source).toMatch(/\{ closeAfterInsert: true \}/);
    const commit = source.slice(
      source.indexOf('const commitVoiceTemplate = useCallback'),
      source.indexOf('Werte-Karte während des Füll-Modus'),
    );
    expect(commit).toContain('if (options.closeAfterInsert) {');
    expect(commit).toContain('closeBaustein();');
    expect(commit).toContain('closeBaustein,');
  });

  it('erkennt „fertig“ auch ohne laufenden Füll-Modus', () => {
    // Per Klick geöffnet oder Füll-Modus schon durch Aufnahme-Stopp beendet:
    // Ohne diesen Zweig landete „fertig“ als Fließtext im Befund.
    // Die **Regel** prüft `bausteinUtterance.test.ts` (close nur bei aktivem
    // Baustein, Sätze mit „fertig“ bleiben Diktat). Hier bleibt die Verdrahtung.
    const drain = source.slice(
      source.indexOf('const drainVadCommitQueue = useCallback'),
      source.indexOf('// VAD Utterance Handler'),
    );
    const closeBranch = drain.indexOf("classification.kind === 'close'");
    const dictationPath = drain.indexOf('applyOnlineUtteranceToText');
    expect(closeBranch).toBeGreaterThan(0);
    expect(dictationPath).toBeGreaterThan(closeBranch);
    expect(drain).toContain('finishBaustein();');
    // Der Befehl darf nicht als Diktat weiterlaufen.
    const branch = drain.slice(closeBranch, dictationPath);
    expect(branch).toContain('continue;');
  });

  it('hat einen sichtbaren Ausweg in beiden Vorschauen', () => {
    // Grüne Box und angeheftete/seitliche Karte – jeweils derselbe Weg.
    expect(source).toContain('onClick={finishBaustein}');
    expect(source).toContain('✓ Fertig');
    const card = readFileSync(join(__dirname, '../components/TemplateRecognitionCard.tsx'), 'utf-8');
    expect(card).toContain('✓ Fertig – einsetzen und schließen');
    expect(card).toContain('onClick={onClose}');
  });

  it('schaltet per Klick durch die Sprechweisen (auch die Verneinung)', () => {
    const toggle = source.slice(
      source.indexOf('const toggleActiveOptionalSentence'),
      source.indexOf('const flushVoiceTemplateJobs'),
    );
    expect(toggle).toContain('cycleOptionalSelection(items, activeOptionalSelectionsRef.current, index)');
    // Der Log nennt die erreichte Sprechweise, nicht nur an/aus.
    expect(toggle).toMatch(/→ \$\{selection\.match\}/);
  });
});

describe('OptionalSentenceList: Klick nur wo gewollt', () => {
  const list = readFileSync(join(__dirname, '../components/OptionalSentenceList.tsx'), 'utf-8');

  it('ist ohne onToggle reine Anzeige (für die Baustein-Karte)', () => {
    expect(list).toMatch(/if \(!onToggle\) \{/);
  });

  it('ist mit onToggle ein echter Knopf mit aria-pressed', () => {
    expect(list).toContain('aria-pressed={item.selected}');
    expect(list).toMatch(/onClick=\{onToggle\}/);
  });
});

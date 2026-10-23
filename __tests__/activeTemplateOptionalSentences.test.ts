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
    // Die Sichten werden an einer Stelle geschrieben, nicht mehr hier.
    expect(open).toContain('syncBausteinMirrors(lifecycleRef.current)');
    const insert = source.slice(
      source.indexOf('const insertTemplateIntoField'),
      source.indexOf('const handleTemplateSelection'),
    );
    expect(insert).toContain('openBaustein({ template, content: nextText, formatRanges: nextFormats })');
  });

  it('beginnt beim nächsten Baustein mit dem Stand, der eingesetzt wurde', () => {
    // Die Auswahl wandert über die Wirkung `insert-baustein` (Feld `selections`)
    // in den neuen Baustein — die Regel selbst prüft `bausteinLifecycle.test.ts`.
    expect(source).toMatch(/effect\.selections,\s*\n\s*\{ closeAfterInsert: effect\.closeAfterInsert \}/);
    // Der Sprach-Pfad reicht die Auswahl als `selections` an `openBaustein`
    // weiter, der sie als `nextSelections` in den Zustand übernimmt.
    expect(source).toMatch(/openBaustein\(\{[\s\S]*?selections,/);
    const open = source.slice(
      source.indexOf('const openBaustein = useCallback'),
      source.indexOf('const insertTemplateIntoField'),
    );
    // Die Sichten werden an einer Stelle geschrieben (siehe `syncBausteinMirrors`).
    expect(open).toContain('syncBausteinMirrors(lifecycleRef.current)');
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
    // nichts zurückgenommen werden. Die Wirkung trägt die Einschränkung mit.
    expect(source).toMatch(/applyActiveOptionalSelections\(effect\.selections, \{ appendOnly: effect\.appendOnly \}\)/);
    expect(source).toMatch(/appendOnly: true,/);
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
    // Die **Regel** prüft `bausteinLifecycle.test.ts` (Auswahl ohne Füll-Modus).
    // Hier bleibt die Verdrahtung: Die Entscheidung läuft vor dem Diktat-Pfad,
    // und die Auswahl wird über eine Wirkung in den Text geschrieben.
    const drain = source.slice(
      source.indexOf('const drainVadCommitQueue = useCallback'),
      source.indexOf('// VAD Utterance Handler'),
    );
    const decision = drain.indexOf('const decision = decide(');
    const dictationPath = drain.indexOf('applyOnlineUtteranceToText');
    expect(decision).toBeGreaterThan(0);
    expect(dictationPath).toBeGreaterThan(0);
    expect(decision).toBeLessThan(dictationPath);
    expect(source).toContain("case 'apply-selection':");
  });

  it('schreibt die Auswahl, bevor die Sichten nachgezogen werden', () => {
    // **Regression:** `apply-selection` liest die *bisherige* Auswahl als
    // Vergleichsstand. Stand der Ref schon auf der neuen, sah
    // `patchOptionalSentenceLines` keinen Unterschied und schrieb nichts — der
    // Arzt hätte „Angabe am Anker“ im Log gesehen, aber keinen Text bekommen.
    const drain = source.slice(
      source.indexOf('const drainVadCommitQueue = useCallback'),
      source.indexOf('// VAD Utterance Handler'),
    );
    const decisionLine = drain.indexOf('lifecycleRef.current = decision.state');
    const effectsLoop = drain.indexOf('for (const effect of decision.effects)');
    expect(decisionLine).toBeGreaterThan(0);
    expect(effectsLoop).toBeGreaterThan(decisionLine);
    // Zwischen Entscheidung und Wirkungen darf kein Abgleich stehen.
    expect(drain.slice(decisionLine, effectsLoop)).not.toContain('syncBausteinMirrors(');
  });

  it('meldet die Zuordnung im Log mit Auslöser und übrigem Text', () => {
    // Die Wirkung trägt die Treffer; die Seite schreibt sie ins Admin-Protokoll.
    expect(source).toMatch(/auslöser:/);
    expect(source).toMatch(/match\.match\)\.join/);
    // Was nicht verwendet wurde, darf nicht unbemerkt verschwinden.
    expect(source).toMatch(/nichtVerwendet: effect\.remainder/);
    // Eine Angabe am Anker wird als solche benannt, nicht als Schlagwort.
    expect(source).toContain("effect.source === 'anchor'");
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
    expect(close).toContain('syncBausteinMirrors(lifecycleRef.current)');
    expect(close).toContain('emptyLifecycleState()');
  });

  it('schließt den Baustein beim „fertig“ (keine Vorschau stehen lassen)', () => {
    // Beim Abschluss per Befehl wird eingesetzt und geschlossen – die Vorschau
    // (zentral bzw. Werkzeugleiste) verschwindet damit. Die Entscheidung trifft
    // das Lebenszyklus-Modul; hier bleibt die Ausführung.
    expect(source).toMatch(/closeAfterInsert: effect\.closeAfterInsert/);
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
    // Die **Regel** prüft `bausteinLifecycle.test.ts`; hier die Ausführung.
    const drain = source.slice(
      source.indexOf('const drainVadCommitQueue = useCallback'),
      source.indexOf('// VAD Utterance Handler'),
    );
    const decision = drain.indexOf('const decision = decide(');
    const dictationPath = drain.indexOf('applyOnlineUtteranceToText');
    expect(decision).toBeGreaterThan(0);
    expect(dictationPath).toBeGreaterThan(decision);
    // „Kein Diktat“ beendet die Äußerung vor dem Textpfad.
    expect(drain).toContain('if (!mustDictate) continue;');
    expect(source).toContain("case 'close-baustein':");
    expect(source).toContain('closeBaustein();');
  });

  it('schließt beim Knopf in der grünen Box genauso wie per Sprache', () => {
    // Zwei Wege für dieselbe Absicht: Der Knopf läuft über
    // `finalizeTemplateFillSession`, die Sprache über die Wirkung
    // `insert-baustein`. Beide müssen einsetzen **und** schließen, sonst wäre
    // nur einer von beiden verlässlich. Das Verhalten selbst prüft
    // `bausteinLifecycle.test.ts` („fertig“ und „abbrechen“ gleich) — hier steht
    // nur, dass die Seitenkomponente beide Wege gleich verdrahtet.
    const finish = source.slice(
      source.indexOf('const finishBaustein = useCallback'),
      source.indexOf('const applyLifecycleEffect'),
    );
    expect(finish).toContain('{ close: true }');

    const finalize = source.slice(
      source.indexOf('const finalizeTemplateFillSession = useCallback'),
      source.indexOf('const finishBaustein'),
    );
    expect(finalize).toContain('closeAfterInsert: options.close');

    // Auch wenn `commitVoiceTemplate` nichts einsetzt (Block steht schon im
    // Text), muss der Baustein schließen — sonst bliebe der Arzt darin hängen.
    const executor = source.slice(
      source.indexOf('const applyLifecycleEffect = useCallback'),
      source.indexOf('const drainVadCommitQueue = useCallback'),
    );
    expect(executor).toMatch(/if \(!inserted && effect\.closeAfterInsert\)/);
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

  it('zeigt den Anker an, damit die nächste Angabe vorhersagbar ist', () => {
    expect(list).toContain('anchorIndex');
    expect(list).toMatch(/anchored=\{anchorIndex === index\}/);
    expect(list).toContain('⟵ Angabe');
    // Die grüne Box reicht die Sicht weiter.
    expect(source).toContain('anchorIndex={activeAnchor}');
  });
});

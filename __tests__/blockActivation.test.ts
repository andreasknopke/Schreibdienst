/**
 * Wie der Arzt in einen Block kommt (gemeldet 23.10.2026, geschärft 26.10.2026).
 *
 * Fehlerbild: Ein mit „fertig“ abgeschlossener Baustein begann beim Klick ins
 * Textfeld wieder im Modus „bearbeiten“ — der Arzt wollte aber nur normal
 * diktieren.
 *
 * Deshalb gilt: **Klick ins Textfeld = freies Diktat**. Der Umschalter im
 * KI-Chat („Abschnitt“ / „Ganzes Textfeld“ / „Ganzer Brief“) bestimmt dagegen
 * nur, welchen Text eine **getippte** Anfrage bearbeitet. Der Einfüge-Modus
 * („Aktiver Baustein“) gehört zum offenen Baustein und endet mit „fertig“.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { blockDictationTarget } from '@/lib/blockActivation';

/**
 * Wohin das Diktat geht (geschärft 26.10.2026).
 *
 * Der Bereich im KI-Chat spielt hier **nicht** mit — er gilt für die getippte
 * Anfrage. Für den Block-Pfad zählt nur: Ist der Baustein noch offen?
 */
describe('blockDictationTarget', () => {
  const closed = { openBausteinId: null };

  it('hängt das Diktat in einen abgeschlossenen Baustein-Block an', () => {
    // Der Kern des Fehlers: der Block kennt seine Vorlage noch, der Baustein ist
    // aber geschlossen. Diktat gehört als Text hinein.
    expect(blockDictationTarget({ type: 'baustein', templateId: 12 }, closed)).toBe('append');
  });

  it('arbeitet in den offenen Baustein ein', () => {
    expect(
      blockDictationTarget({ type: 'baustein', templateId: 12 }, { openBausteinId: 12 }),
    ).toBe('integrate');
  });

  it('hängt bei einem anderen Baustein an, statt in den offenen einzuarbeiten', () => {
    expect(
      blockDictationTarget({ type: 'baustein', templateId: 7 }, { openBausteinId: 12 }),
    ).toBe('append');
  });

  it('hängt Freitext immer an', () => {
    expect(blockDictationTarget({ type: 'freitext' }, { openBausteinId: 12 })).toBe('append');
    expect(blockDictationTarget(undefined, closed)).toBe('append');
  });
});

describe('Anzeige im Editor', () => {
  const editor = readFileSync(join(__dirname, '../components/MultiBlockEditor.tsx'), 'utf-8');

  it('zeigt sichtbar, dass Diktat gerade eingearbeitet wird', () => {
    // Sonst wirkt das Diktat „verschluckt“ — der Arzt sieht nur, dass der Text
    // umgeschrieben wird.
    expect(editor).toContain('integrationBlockId');
    expect(editor).toContain('Diktat wird in diesen Text eingearbeitet');
    expect(editor).toContain('role="status"');
  });

  it('hat keinen Stern-Button mehr', () => {
    // Der Umschalter steht jetzt im KI-Assistenten (rechte Werkzeugleiste).
    // Ein zweiter Einstieg pro Block würde zwei Zustände nebeneinander führen.
    expect(editor).not.toContain('AiEditToggle');
    expect(editor).not.toContain('onEnableIntegration');
    expect(editor).not.toContain('onDisableIntegration');
    expect(editor).not.toContain('absolute right-1 top-1');
  });

  it('zeigt den Hinweis in Einzel- und Mehr-Block-Modus', () => {
    expect(editor).toContain('function IntegrationNotice');
    expect(editor).toContain('{integrating && <IntegrationNotice />}');
    expect(editor).toContain('singleBlock && singleBlock.id === integrationBlockId');
  });
});

describe('Verdrahtung: Umschalter im KI-Chat', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

  it('nutzt einen gemeinsamen Handler statt nur setActiveBlockId', () => {
    // Vorher: `onBlockActivate={(blockId) => setActiveBlockId(blockId)}` an vier
    // Stellen — ohne jede Wirkung auf den Lebenszyklus.
    const direct = page.match(/onBlockActivate=\{\(blockId\) => setActiveBlockId\(blockId\)\}/g) ?? [];
    expect(direct).toHaveLength(0);
    expect(page).toContain('onBlockActivate={(blockId) => handleBlockActivate(');
  });

  it('kennt die drei Bereiche Abschnitt / Textfeld / Brief', () => {
    expect(page).toContain("label: 'Abschnitt'");
    expect(page).toContain("label: 'Ganzes Textfeld'");
    expect(page).toContain("label: 'Ganzer Brief'");
  });

  it('hat immer genau einen Bereich gewählt', () => {
    // „Alle aus“ gibt es nicht (Wunsch 26.10.2026): Der aktive Knopf macht
    // sichtbar, dass der Chat der Textbearbeitung dient.
    expect(page).toContain("useState<AiEditKind>('section')");
    expect(page).toContain('const active = aiEditKind === option.kind;');
    // Kein Ausschalt-Pfad mehr: der Handler setzt nur noch den Bereich.
    expect(page).not.toContain('endAiEdit');
    expect(page).not.toContain('aiEditTargetRef');
  });

  it('lässt den aktiven Bereich beim erneuten Klick stehen', () => {
    const handler = page.slice(
      page.indexOf('const handleAiEditScopeChange = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).toContain('setAiEditScope(kind)');
    expect(handler).not.toContain('null');
  });

  it('bietet im Arztbrief nur zwei Bereiche an', () => {
    // Ein Feld, und dessen Text **ist** der Brief: „Ganzes Textfeld“ und
    // „Ganzer Brief“ wären dort derselbe Bereich (Wunsch 26.10.2026).
    const options = page.slice(
      page.indexOf('function aiEditScopeOptionsForMode'),
      page.indexOf('function fieldToStateKey'),
    );
    expect(options).toContain("mode === 'befund'");
    expect(options).toContain("option.kind !== 'field'");
    expect(page).toContain('aiEditScopeOptionsForMode(mode)');
    expect(page).toContain('aiEditScopeOptions.length === 3');
  });

  it('behandelt den Textfeld-Bereich im Arztbrief wie den Brief', () => {
    // Sonst bliebe ein Bereich aktiv, für den es keinen Knopf mehr gibt.
    expect(page).toContain("mode !== 'befund' && requested === 'field' ? 'brief' : requested");
    expect(page).toContain("if (aiEditKindRef.current !== 'field') return;");
  });

  it('lässt das Diktat unberührt', () => {
    // Der Bereich gilt nur für die getippte Anfrage: Das Mikrofon hängt
    // weiterhin normal an (Wunsch 26.10.2026).
    expect(page).not.toContain('aiEditingOnStop');
    expect(page).not.toContain('aiEditingNow');
    expect(page).not.toContain('runAiEditRef');
    expect(page).toContain('const blockReceivesIntegration = useCallback(');
    expect(page).toContain('blockDictationTarget(block, {');
  });
});

describe('Bearbeiten aus dem KI-Chat', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const resolver = page.slice(
    page.indexOf('const resolveAiEditTarget = useCallback'),
    page.indexOf('const handleAiEditTypedResult'),
  );

  it('löst den Bereich erst beim Absenden in einen Text auf', () => {
    // Die Auswahl ist nur ein Name; welcher Block bzw. welches Feld gilt,
    // entscheidet der Zustand **beim Absenden**.
    expect(resolver).toContain('editorBlocksByFieldRef.current[field]');
    expect(resolver).toContain('activeBlockIdRef.current');
    expect(resolver).toContain("return { kind: 'field', field }");
    expect(resolver).toContain("return { kind: 'brief' }");
  });

  it('kennt Abschnitt, ganzes Textfeld und ganzen Brief', () => {
    expect(page).toContain("if (target.kind === 'section')");
    expect(page).toContain("if (target.kind === 'field')");
    expect(page).toContain('getDocumentFullText()');
  });

  it('ersetzt bei Textfeld/Brief die Blöcke durch einen neuen Freitext-Block', () => {
    // Die Regel steht in `writeWholeFieldResult` — beide Aufrufer (KI-Chat und
    // Aktions-Knöpfe) benutzen sie, damit Feld-State und Blöcke nie wieder
    // auseinanderlaufen.
    const writer = page.slice(
      page.indexOf('const writeWholeFieldResult = useCallback'),
      page.indexOf('const resolveAiEditTarget = useCallback'),
    );
    expect(writer).toContain('createFreitextBlock(field, nextText, nextFormats)');
    expect(writer).toContain('[field]: [newBlock]');
    expect(writer).toContain('writeWholeFieldResult(field, nextText, nextFormats)');
  });

  it('führt im Abschnitt auch den Feld-State nach', () => {
    // Der Einzel-Modus zeigt `value` (Feld-State), nicht `block.currentText`.
    // Ohne diese Nachführung blieb „Übernehmen“ ohne sichtbare Wirkung
    // (gemeldet 28.10.2026).
    const writer = page.slice(
      page.indexOf('const writeAiEditResult = useCallback'),
      page.indexOf('const resolveAiEditTarget = useCallback'),
    );
    expect(writer).toContain('const anotherBlockIsActive');
    expect(writer).toContain('setFieldTextWithFormats(target.field, nextText, nextFormats)');
  });

  it('löst das Ziel beim Übernehmen neu auf', () => {
    // Zwischen Absenden und „Übernehmen“ kann der Block gewechselt haben.
    const apply = page.slice(
      page.indexOf('const handleAiEditTypedResult = (result: string) => {'),
      page.indexOf('const bausteinAnzeigeZiel = bausteinAnzeige({'),
    );
    expect(apply).toContain('resolveAiEditTarget(aiEditKindRef.current)');
    expect(apply).toContain('writeAiEditResult(target, result, remapRichTextRanges(');
  });

  it('übernimmt im KI-Chat ohne Ergebnis-Dialog', () => {
    expect(page).toContain('autoApplyResult');
  });
});

/**
 * Verdrahtung der Diktat-Zuordnung (gemeldet 26.10.2026).
 *
 * Der Fehler entstand nicht in `blockActivation`, sondern daneben: Die
 * VAD-Pfade prüften weiterhin `type === 'baustein'`. Deshalb hängen jetzt alle
 * drei Stellen an derselben Regel — sonst laufen Anzeige und Verhalten wieder
 * auseinander.
 */
describe('Verdrahtung: Diktat in einen Block', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const processor = page.slice(
    page.indexOf('const processBlockDictation = useCallback'),
    page.indexOf('processBlockDictationRef.current = processBlockDictation'),
  );

  it('bündelt die Entscheidung in einem Helfer', () => {
    expect(page).toContain('const blockReceivesIntegration = useCallback(');
    expect(page).toContain('blockDictationTarget(block, {');
  });

  it('entscheidet im Commit-Pfad nicht mehr über den Block-Typ', () => {
    // Vorher: `if (activeBlock?.type === 'baustein')` → Diktat verschwand im
    // Modellaufruf, obwohl „fertig“ gesagt war.
    expect(page).not.toContain("if (activeBlock?.type === 'baustein')");
    expect(page).toContain('if (activeBlock && blockReceivesIntegration(activeBlock))');
  });

  it('entscheidet beim Aufnahme-Stopp genauso', () => {
    expect(page).not.toContain("if (block?.type === 'baustein')");
    expect(page).toContain('if (blockReceivesIntegration(block))');
  });

  it('hängt im Block-Pfad an, wenn nicht eingearbeitet wird', () => {
    expect(processor).toContain('if (!blockReceivesIntegration(activeBlock))');
  });

  it('nimmt beim Einarbeiten den Blocktext als Grundlage, nicht den Vorlagentext', () => {
    // Nach „fertig“ ist der Block reiner Text. `originalContent` ist der
    // Roh-Vorlagentext vom Einsetzen — als Grundtext würde er die Vorlage
    // wieder hereinholen (Wunsch 26.10.2026).
    expect(processor).toContain('? activeBlock.currentText');
    expect(processor).not.toContain('activeBlock.currentText || activeBlock.originalContent');
  });

  it('räumt beim Schließen den Baustein-Kontext', () => {
    // Sonst galt der geschlossene Baustein weiter als offen: grüne Box blieb
    // stehen und das nächste Diktat ging wieder ans Modell.
    const closer = page.slice(
      page.indexOf('const closeBaustein = useCallback'),
      page.indexOf('const openEmptyFreetextBlock = useCallback'),
    );
    expect(closer).toContain('activeTemplateContextRef.current = null;');
    expect(closer).toContain('setActiveTemplateContext(null);');
    expect(closer).toContain('autoIntegrateTemplateAudioRef.current = false;');
  });
});

/**
 * Feld-State und aktiver Block (gemeldet 26.10.2026).
 *
 * Im Protokoll stand als „Eingabe“ der Text des **einen** Blocks, während der
 * **andere** beschrieben wurde: Die Anzeige liest den Block, die Einarbeitung
 * und der Textlauf lasen den Feld-State. Der Feld-State ist die Arbeitskopie des
 * aktiven Blocks und muss beim Aktivieren mitgehen.
 */
describe('Feld-State folgt dem aktiven Block', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const focus = page.slice(
    page.indexOf('const focusEditorBlock = useCallback'),
    page.indexOf('const handleBlockActivate = useCallback'),
  );

  it('schreibt den Blocktext beim Aktivieren in den Feld-State', () => {
    expect(focus).toContain('setFieldTextWithFormats(field, block.currentText, block.formatRanges)');
  });

  it('tut das nur im Mehr-Baustein-Modus und nur bei Unterschied', () => {
    // Sonst würde jeder Klick den Feld-State (und den Caret) neu setzen.
    expect(focus).toContain('showMultiBausteinModeRef.current');
    expect(focus).toContain('block.currentText !== getFieldTextValue(field)');
  });
});

/**
 * „fertig“ im Bearbeiten-Modus (gemeldet 26.10.2026).
 *
 * Im Bearbeiten-Modus ist kein Baustein offen, an dem `decide` einen
 * Schließbefehl erkennen könnte — das Wort landete im Block bzw. ging an das
 * Modell.
 */
describe('Schließbefehl', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const drain = page.slice(
    page.indexOf('const drainVadCommitQueue = useCallback'),
    page.indexOf('const utteranceNow = Date.now()'),
  );

  it('wird weiterhin als Befehl erkannt und nicht diktiert', () => {
    // `continue` überspringt den Textpfad — sonst stünde „Fertig.“ im Block.
    expect(drain).toContain('isOnlyBausteinCloseCommand(entry.text)');
    expect(drain).toContain('continue;');
  });

  it('hat keinen eigenen KI-Bearbeiten-Zweig mehr', () => {
    // Der Bereich im KI-Chat gilt für die getippte Anfrage; das Diktat kennt
    // keinen Bearbeiten-Modus (Wunsch 26.10.2026).
    expect(drain).not.toContain('endAiEdit');
    expect(drain).not.toContain('aiEditTargetRef');
  });
});

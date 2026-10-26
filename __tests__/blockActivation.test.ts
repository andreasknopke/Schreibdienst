/**
 * Wie der Arzt in einen Block kommt (gemeldet 23.10.2026, geschärft 26.10.2026).
 *
 * Fehlerbild: Ein mit „fertig“ abgeschlossener Baustein begann beim Klick ins
 * Textfeld wieder im Modus „bearbeiten“ — der Arzt wollte aber nur normal
 * diktieren.
 *
 * Deshalb gilt: **Klick ins Textfeld = freies Diktat**. KI-Einarbeitung gibt es
 * nur, wenn der Arzt sie ausdrücklich will — heute über den Umschalter im
 * KI-Assistenten („Abschnitt“ / „Ganzes Textfeld“ / „Ganzer Brief“). Der frühere
 * Stern am Block ist entfallen. Der Einfüge-Modus („Aktiver Baustein“) gehört
 * zum offenen Baustein und endet mit „fertig“.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { blockDictationTarget } from '@/lib/blockActivation';

/**
 * Wohin das Diktat geht (geschärft 26.10.2026).
 *
 * Es gibt keinen Stern mehr am Block. Der KI-Assistent in der rechten
 * Werkzeugleiste schaltet „Abschnitt“, „Ganzes Textfeld“ oder „Ganzer Brief“
 * ein. Für den Block-Pfad zählt nur: Ist **genau dieser** Block als Abschnitt
 * gewählt (`sectionArmed`) oder ist sein Baustein noch offen?
 */
describe('blockDictationTarget', () => {
  const closed = { sectionArmed: false, openBausteinId: null };

  it('hängt das Diktat in einen abgeschlossenen Baustein-Block an', () => {
    // Der Kern des Fehlers: der Block kennt seine Vorlage noch, der Baustein ist
    // aber geschlossen. Diktat gehört als Text hinein.
    expect(blockDictationTarget({ type: 'baustein', templateId: 12 }, closed)).toBe('append');
  });

  it('arbeitet in den offenen Baustein ein', () => {
    expect(
      blockDictationTarget({ type: 'baustein', templateId: 12 }, { sectionArmed: false, openBausteinId: 12 }),
    ).toBe('integrate');
  });

  it('arbeitet im gewählten Abschnitt auch in einen geschlossenen Baustein ein', () => {
    // „Abschnitt“ im KI-Assistenten ist der ausdrückliche Weg zurück in die
    // Einarbeitung.
    expect(
      blockDictationTarget({ type: 'baustein', templateId: 12 }, { sectionArmed: true, openBausteinId: null }),
    ).toBe('integrate');
    expect(
      blockDictationTarget({ type: 'freitext' }, { sectionArmed: true, openBausteinId: null }),
    ).toBe('integrate');
  });

  it('hängt bei einem anderen Baustein an, statt in den offenen einzuarbeiten', () => {
    expect(
      blockDictationTarget({ type: 'baustein', templateId: 7 }, { sectionArmed: false, openBausteinId: 12 }),
    ).toBe('append');
  });

  it('hängt Freitext ohne gewählten Abschnitt immer an', () => {
    expect(blockDictationTarget({ type: 'freitext' }, { sectionArmed: false, openBausteinId: 12 })).toBe(
      'append',
    );
    expect(blockDictationTarget(undefined, closed)).toBe('append');
  });
});

describe('Anzeige im Editor', () => {
  const editor = readFileSync(join(__dirname, '../components/MultiBlockEditor.tsx'), 'utf-8');

  it('zeigt sichtbar, dass Diktat gerade eingearbeitet wird', () => {
    // Sonst wirkt das Diktat „verschluckt“ — der Arzt sieht nur, dass der Text
    // umgeschrieben wird.
    expect(editor).toContain('integrationBlockId');
    expect(editor).toContain('KI-Einarbeitung aktiv');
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

describe('Verdrahtung: Umschalter im KI-Assistenten', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

  it('nutzt einen gemeinsamen Handler statt nur setActiveBlockId', () => {
    // Vorher: `onBlockActivate={(blockId) => setActiveBlockId(blockId)}` an vier
    // Stellen — ohne jede Wirkung auf den Lebenszyklus.
    const direct = page.match(/onBlockActivate=\{\(blockId\) => setActiveBlockId\(blockId\)\}/g) ?? [];
    expect(direct).toHaveLength(0);
    expect(page).toContain('onBlockActivate={(blockId) => handleBlockActivate(');
  });

  it('beendet beim Klick in einen anderen Block den gewählten Abschnitt', () => {
    const handler = page.slice(
      page.indexOf('const handleBlockActivate = useCallback'),
      page.indexOf('const endAiEdit = useCallback'),
    );
    expect(handler).toContain('setAiEditTargetNow(null)');
    expect(handler).toContain("target.kind !== 'section' || target.blockId === blockId");
  });

  it('kennt die drei Bereiche Abschnitt / Textfeld / Brief', () => {
    expect(page).toContain("label: 'Abschnitt'");
    expect(page).toContain("label: 'Ganzes Textfeld'");
    expect(page).toContain("label: 'Ganzer Brief'");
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

  it('behandelt ein Textfeld-Ziel im Arztbrief wie den Brief', () => {
    // Sonst bliebe ein Modus aktiv, für den es keinen Knopf mehr gibt.
    expect(page).toContain("mode !== 'befund' && requested === 'field' ? 'brief' : requested");
    expect(page).toContain("aiEditTargetRef.current?.kind !== 'field'");
  });

  it('schaltet einen Bereich ein und per zweitem Klick wieder aus', () => {
    const handler = page.slice(
      page.indexOf('const handleAiEditScopeToggle = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).toContain("if (aiEditTargetRef.current?.kind === kind)");
    expect(handler).toContain("endAiEdit('Umschalter')");
    expect(handler).toContain("setAiEditTargetNow({ kind: 'section', field, blockId })");
    expect(handler).toContain("setAiEditTargetNow({ kind: 'field', field })");
    expect(handler).toContain("setAiEditTargetNow({ kind: 'brief' })");
  });

  it('schaltet ohne Text gar nichts ein', () => {
    const handler = page.slice(
      page.indexOf('const handleAiEditScopeToggle = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).toContain('fieldHasAiEditText(field)');
    expect(handler).toContain("setError('Kein Text zum Bearbeiten vorhanden')");
  });

  it('lässt einen bereits offenen Baustein unangetastet', () => {
    // Der Füll-Modus arbeitet selbst ein; ein zweiter Modus daneben würde
    // dieselbe Äußerung doppelt einarbeiten.
    const handler = page.slice(
      page.indexOf('const handleAiEditScopeToggle = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).toContain('autoIntegrateTemplateAudioRef.current');
    expect(handler).toContain('openTemplate.id');
  });
});

describe('Bearbeiten aus dem KI-Assistenten', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const runner = page.slice(
    page.indexOf('const runAiEdit = useCallback'),
    page.indexOf('runAiEditRef.current = runAiEdit'),
  );

  it('nimmt den Text des gewählten Bereichs als Grundlage', () => {
    // Beim Diktieren eines neuen Befunds fällt dem Arzt später etwas ein: Die
    // neue Info muss in den bestehenden Text, nicht dahinter.
    expect(runner).toContain('const target = aiEditTargetRef.current');
    expect(runner).toContain('const base = getAiEditBase(target)');
    expect(runner).toContain('changes: spoken');
  });

  it('kennt Abschnitt, ganzes Textfeld und ganzen Brief', () => {
    expect(page).toContain("if (target.kind === 'section')");
    expect(page).toContain("if (target.kind === 'field')");
    expect(page).toContain("getDocumentFullText()");
  });

  it('ersetzt bei Textfeld/Brief die Blöcke durch einen neuen Freitext-Block', () => {
    const writer = page.slice(
      page.indexOf('const writeAiEditResult = useCallback'),
      page.indexOf('const runAiEdit = useCallback'),
    );
    expect(writer).toContain('createFreitextBlock(field, nextText, nextFormats)');
    expect(writer).toContain('[field]: [newBlock]');
  });

  it('sammelt das Diktat und arbeitet es beim Stoppen ein', () => {
    // Sonst würde der Text direkt angehängt und die Einarbeitung liefe nie.
    expect(page).toContain('if (aiEditTargetRef.current) {');
    expect(page).toContain('const aiEditingOnStop = Boolean(aiEditTargetRef.current);');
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
describe('Schließbefehl beendet „bearbeiten“', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const drain = page.slice(
    page.indexOf('const drainVadCommitQueue = useCallback'),
    page.indexOf('const utteranceNow = Date.now()'),
  );

  it('erkennt den Befehl vor der Einordnung und beendet den Modus', () => {
    expect(drain).toContain('parseBausteinCloseCommand(entry.text)');
    expect(drain).toContain('if (aiEditTargetRef.current && parseBausteinCloseCommand(entry.text))');
    expect(drain).toContain('endAiEdit(');
  });

  it('arbeitet das gesammelte Diktat vorher noch ein', () => {
    // Sonst ginge verloren, was vor dem „fertig“ in derselben Aufnahme gesagt
    // wurde — im Bearbeiten-Modus ist der Text nur gesammelt.
    expect(drain).toContain('templateAudioBufferRef.current.trim()');
    expect(drain).toContain('processBlockDictationRef.current(bufferedForClose)');
  });

  it('behandelt den Befehl nicht als Diktat', () => {
    // `continue` überspringt den Textpfad — sonst stünde „Fertig.“ im Block.
    expect(drain).toContain('continue;');
  });
});

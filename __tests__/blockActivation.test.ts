/**
 * Wie der Arzt in einen Block kommt (gemeldet 23.10.2026, geschärft 26.10.2026).
 *
 * Fehlerbild: Ein mit „fertig“ abgeschlossener Baustein begann beim Klick ins
 * Textfeld wieder im Modus „bearbeiten“ — der Arzt wollte aber nur normal
 * diktieren.
 *
 * Deshalb gilt: **Klick ins Textfeld = freies Diktat**, **Stern-Button rechts
 * über dem Textfeld = bearbeiten** (KI-Einarbeitung). Die Einarbeitung ist
 * **eine** — sie arbeitet in den Blocktext ein, gleich ob der Block aus einer
 * Vorlage stammt oder Freitext ist. Der Einfüge-Modus („Aktiver Baustein“)
 * gehört zum offenen Baustein und endet mit „fertig“.
 *
 * Der Stern steht an **jedem** Block mit Text: „Ich habe den Befund diktiert,
 * jetzt fällt mir noch etwas ein“ ist genau dieser Fall (Wunsch 23.10.2026).
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { blockActivation, blockDictationTarget } from '@/lib/blockActivation';

describe('blockActivation', () => {
  it('diktiert bei einem Klick in einen Baustein-Block frei', () => {
    // Kern des Fehlers (23.10.2026): Hier schaltete der Klick die Einarbeitung
    // ein — ein abgeschlossener Baustein begann wieder im Bearbeiten-Modus.
    expect(blockActivation({ type: 'baustein', templateId: 12 })).toEqual({
      kind: 'dictate',
    });
  });

  it('diktiert bei einem Freitext-Block frei', () => {
    expect(blockActivation({ type: 'freitext' })).toEqual({ kind: 'dictate' });
  });

  it('bearbeitet beim Stern jeden Block gleich', () => {
    // Der Stern ist **ein** Modus: Er arbeitet in den Blocktext ein, egal ob der
    // Block aus einer Vorlage stammt. Früher nahm ein Baustein-Block hier einen
    // eigenen Weg (`templateId`), und nur der Freitext-Weg funktionierte
    // (gemeldet 26.10.2026). Deshalb gibt es keine Vorlagen-Sonderbehandlung.
    expect(blockActivation({ type: 'baustein', templateId: 12 }, 'bearbeiten')).toEqual({
      kind: 'edit',
    });
    expect(blockActivation({ type: 'freitext' }, 'bearbeiten')).toEqual({ kind: 'edit' });
    expect(blockActivation({ type: 'baustein' }, 'bearbeiten')).toEqual({ kind: 'edit' });
  });

  it('behandelt einen fehlenden Block wie Freitext', () => {
    expect(blockActivation(undefined)).toEqual({ kind: 'dictate' });
    expect(blockActivation(undefined, 'bearbeiten')).toEqual({ kind: 'dictate' });
  });
});

/**
 * Wohin das Diktat geht (gemeldet 26.10.2026).
 *
 * Fehlerbild: Nach „fertig“ blieb der Baustein-Block im Einarbeitungs-Modus. Die
 * Anzeige sagte „Diktat“, das Diktat verschwand aber in einem Modellaufruf — der
 * Arzt konnte in den abgeschlossenen Baustein hinein nichts mehr diktieren.
 *
 * `type === 'baustein'` heisst nur noch „stammt aus einer Vorlage“, nicht
 * „wird gerade per KI eingearbeitet“.
 */
describe('blockDictationTarget', () => {
  const closed = { starArmed: false, openBausteinId: null };

  it('hängt das Diktat in einen abgeschlossenen Baustein-Block an', () => {
    // Der Kern des Fehlers: der Block kennt seine Vorlage noch, der Baustein ist
    // aber geschlossen. Diktat gehört als Text hinein.
    expect(blockDictationTarget({ type: 'baustein', templateId: 12 }, closed)).toBe('append');
  });

  it('arbeitet in den offenen Baustein ein', () => {
    expect(
      blockDictationTarget({ type: 'baustein', templateId: 12 }, { starArmed: false, openBausteinId: 12 }),
    ).toBe('integrate');
  });

  it('arbeitet nach dem Stern auch in einen geschlossenen Baustein ein', () => {
    // Der Stern ist der ausdrückliche Weg zurück in die Einarbeitung.
    expect(
      blockDictationTarget({ type: 'baustein', templateId: 12 }, { starArmed: true, openBausteinId: null }),
    ).toBe('integrate');
    expect(
      blockDictationTarget({ type: 'freitext' }, { starArmed: true, openBausteinId: null }),
    ).toBe('integrate');
  });

  it('hängt bei einem anderen Baustein an, statt in den offenen einzuarbeiten', () => {
    expect(
      blockDictationTarget({ type: 'baustein', templateId: 7 }, { starArmed: false, openBausteinId: 12 }),
    ).toBe('append');
  });

  it('hängt Freitext ohne Stern immer an', () => {
    expect(blockDictationTarget({ type: 'freitext' }, { starArmed: false, openBausteinId: 12 })).toBe(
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

  it('bietet „bearbeiten“ als eigenen Stern-Button an', () => {
    expect(editor).toContain('onEnableIntegration');
    expect(editor).toContain('Bearbeiten – Diktat wird per KI in diesen Text eingearbeitet');
    expect(editor).toContain('onDisableIntegration');
  });

  it('lässt den Stern rechts über dem Textfeld schweben', () => {
    // Nutzerwunsch: groß, schwebend, rechts über dem Textfeld — nicht als
    // unauffälliger Text-Schalter darüber.
    expect(editor).toContain('absolute right-1 top-1');
    expect(editor).toContain('<span aria-hidden="true">✨</span>');
    // Platz für den Stern, damit er nicht über dem Text liegt.
    expect(editor).toContain('className="pr-10"');
  });

  it('zeigt den Stern an jedem Block, nicht nur am aktiven', () => {
    // Sonst verschwände er nach einem Klick in einen anderen Block.
    expect(editor).toContain('<AiEditToggle');
    expect(editor).toContain('subtle={!isActive}');
  });

  it('zeigt den Stern auch ohne Mehr-Baustein-Modus (reiner Fließtext)', () => {
    // Der häufigste Fall: ein einzelnes Freitext-Feld ohne Bausteine. Genau dort
    // will der Arzt später „noch etwas einarbeiten“.
    const single = editor.slice(
      editor.indexOf('if (!needsMultiBlock)'),
      editor.indexOf('blocks.map'),
    );
    expect(single).toContain('<AiEditToggle');
    expect(single).toContain('onEnable={onEnableIntegration}');
  });

  it('lässt den Stern wieder ausstellen', () => {
    // Ohne Aus-Schalter käme der Arzt aus dem Bearbeiten-Modus nicht heraus,
    // wenn es nur einen Block gibt.
    expect(editor).toContain('if (active) onDisable?.(blockId);');
    expect(editor).toContain('aria-pressed={active}');
  });

  it('zeigt den Stern erst, wenn Text im Block steht', () => {
    // „Bearbeiten“ arbeitet in **vorhandenen** Text ein. An einem leeren Block
    // (frisch eingesetzter Baustein, neuer Freitext) wäre der Knopf ein leeres
    // Versprechen (Wunsch 26.10.2026).
    expect(editor).toContain('function hasEditableText');
    expect(editor).toContain('{(hasText || integrating) && (');
    expect(editor).toContain('{singleBlock && (singleHasText || integrating) && (');
  });

  it('macht den Stern inaktiver Blöcke dezenter, nicht lauter als der Text', () => {
    // Alle Blöcke gleich laut würde die Anzeige überladen.
    expect(editor).toContain('text-gray-400');
  });
});

describe('Verdrahtung: Klick und Stern setzen den Modus', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');

  it('nutzt einen gemeinsamen Handler statt nur setActiveBlockId', () => {
    // Vorher: `onBlockActivate={(blockId) => setActiveBlockId(blockId)}` an vier
    // Stellen — ohne jede Wirkung auf den Lebenszyklus.
    const direct = page.match(/onBlockActivate=\{\(blockId\) => setActiveBlockId\(blockId\)\}/g) ?? [];
    expect(direct).toHaveLength(0);
    expect(page).toContain('onBlockActivate={(blockId) => handleBlockActivate(');
  });

  it('beendet beim Klick ins Textfeld die Einarbeitung', () => {
    const handler = page.slice(
      page.indexOf('const handleBlockActivate = useCallback'),
      page.indexOf('const handleBlockIntegration = useCallback'),
    );
    expect(handler).toContain('focusEditorBlock(field, blockId)');
    expect(handler).toContain('setAiEditingBlockId(null)');
    expect(handler).toContain('closeBaustein()');
  });

  it('schaltet beim Stern die Einarbeitung ein', () => {
    const handler = page.slice(
      page.indexOf('const handleBlockIntegration = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).toContain("blockActivation(block, 'bearbeiten')");
    expect(handler).toContain('setAiEditingBlockId(blockId)');
    expect(handler).toContain('aiEditingBlockIdRef.current = blockId;');
  });

  it('arbeitet auch bei Baustein-Blöcken am Blocktext', () => {
    // Vorher nahm der Stern für Bausteine den offenen Baustein-Pfad
    // (`applyTemplateChanges`) — im Vorlagen-Abschnitt kam dabei keine
    // Einarbeitung zustande, die Äußerungen landeten als Fließtext im Block
    // (gemeldet 26.10.2026). Jetzt gibt es genau einen Bearbeiten-Modus.
    const handler = page.slice(
      page.indexOf('const handleBlockIntegration = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).not.toContain('setAutoIntegrateTemplateAudio(true)');
    expect(handler).not.toContain('setTemplateRecognition(');
    expect(handler).toContain('closeBaustein()');
  });

  it('lässt einen bereits offenen Baustein unangetastet', () => {
    // Der Füll-Modus arbeitet selbst ein; ein zweiter Modus daneben würde
    // dieselbe Äußerung doppelt einarbeiten.
    const handler = page.slice(
      page.indexOf('const handleBlockIntegration = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).toContain('autoIntegrateTemplateAudioRef.current');
    expect(handler).toContain('openTemplate.id');
  });

  it('schaltet ohne Text gar nichts ein', () => {
    // Gegenstück zur Anzeige: Auch ein programmatischer Aufruf darf keinen
    // Einarbeitungs-Modus ohne Zieltext starten (Wunsch 26.10.2026).
    const handler = page.slice(
      page.indexOf('const handleBlockIntegration = useCallback'),
      page.indexOf('const openBausteinAsBlock'),
    );
    expect(handler).toContain('const hasText = Boolean(');
    expect(handler).toContain('if (!hasText) return;');
  });

  it('verbindet den Stern mit beiden Handlern', () => {
    expect(page).toContain('onEnableIntegration={(blockId) => handleBlockIntegration(');
    expect(page).toContain('onDisableIntegration={handleBlockIntegrationEnd}');
  });
});

describe('Einarbeitung in reinen Freitext', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const processor = page.slice(
    page.indexOf('const processBlockDictation = useCallback'),
    page.indexOf('processBlockDictationRef.current = processBlockDictation'),
  );

  it('übernimmt den vorhandenen Text als Grundlage', () => {
    // Beim Diktieren eines neuen Befunds fällt dem Arzt später etwas ein: Die
    // neue Info muss in den bestehenden Text, nicht dahinter.
    expect(processor).toContain('const aiEditing = aiEditingBlockIdRef.current === blockId');
    expect(processor).toContain('getTextForBefundField(field)');
    expect(processor).toContain('changes: spoken');
  });

  it('funktioniert auch ohne Mehr-Baustein-Modus', () => {
    // Ein einzelnes Freitext-Feld ist der häufigste Fall.
    expect(processor).toContain('(!multiBlock && !aiEditing)');
    expect(processor).toContain('setFieldTextWithFormats(field, nextText, nextFormats)');
  });

  it('sammelt das Diktat und arbeitet es beim Stoppen ein', () => {
    // Sonst würde der Text direkt angehängt und die Einarbeitung liefe nie.
    expect(page).toContain('if (aiEditingBlockIdRef.current && aiEditingBlockIdRef.current === activeBlockIdRef.current) {');
    expect(page).toContain('const aiEditingOnStop = Boolean(');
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

  it('nimmt beim Stern den Blocktext als Grundlage, nicht den Vorlagentext', () => {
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
 * Im Stern-Modus ist kein Baustein offen, an dem `decide` einen Schließbefehl
 * erkennen könnte — das Wort landete im Block bzw. ging an das Modell.
 */
describe('Schließbefehl beendet „bearbeiten“', () => {
  const page = readFileSync(join(__dirname, '../app/page.tsx'), 'utf-8');
  const drain = page.slice(
    page.indexOf('const drainVadCommitQueue = useCallback'),
    page.indexOf('const utteranceNow = Date.now()'),
  );

  it('erkennt den Befehl vor der Einordnung und beendet den Modus', () => {
    expect(drain).toContain('parseBausteinCloseCommand(entry.text)');
    expect(drain).toContain('handleBlockIntegrationEnd(aiEditingBlockIdRef.current');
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

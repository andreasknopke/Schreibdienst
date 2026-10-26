/**
 * Wie der Arzt in einen Block kommt (gemeldet 23.10.2026).
 *
 * Fehlerbild: Ein mit „fertig“ abgeschlossener Baustein begann beim Klick ins
 * Textfeld wieder im Modus „bearbeiten“ — der Arzt wollte aber nur normal
 * diktieren.
 *
 * Deshalb gilt jetzt: **Klick ins Textfeld = freies Diktat**, **Stern-Button
 * rechts über dem Textfeld = bearbeiten** (KI-Einarbeitung). Der Stern steht an
 * **jedem** Block, auch an reinem Freitext: „Ich habe den Befund diktiert, jetzt
 * fällt mir noch etwas ein“ ist genau dieser Fall (Wunsch 23.10.2026).
 */
import { readFileSync } from 'fs';
import { join } from 'path';

import { blockActivation } from '@/lib/blockActivation';

describe('blockActivation', () => {
  it('diktiert bei einem Klick in einen Baustein-Block frei', () => {
    // Kern des Fehlers (23.10.2026): Hier schaltete der Klick die Einarbeitung
    // ein — ein abgeschlossener Baustein begann wieder im Bearbeiten-Modus.
    expect(blockActivation({ type: 'baustein', templateId: 12 })).toEqual({
      kind: 'freitext',
    });
  });

  it('diktiert bei einem Freitext-Block frei', () => {
    expect(blockActivation({ type: 'freitext' })).toEqual({ kind: 'freitext' });
  });

  it('arbeitet beim Stern in einen Baustein mit Vorlage ein', () => {
    expect(blockActivation({ type: 'baustein', templateId: 12 }, 'bearbeiten')).toEqual({
      kind: 'integrate',
      templateId: 12,
    });
  });

  it('lässt auch reinen Freitext bearbeiten', () => {
    // Ohne Vorlage ist der Blocktext selbst die Grundlage — der Stern darf
    // deshalb nicht auf Bausteine beschränkt bleiben.
    expect(blockActivation({ type: 'freitext' }, 'bearbeiten')).toEqual({ kind: 'integrate' });
    expect(blockActivation({ type: 'baustein' }, 'bearbeiten')).toEqual({ kind: 'integrate' });
  });

  it('behandelt einen fehlenden Block wie Freitext', () => {
    expect(blockActivation(undefined)).toEqual({ kind: 'freitext' });
    expect(blockActivation(undefined, 'bearbeiten')).toEqual({ kind: 'freitext' });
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
    expect(handler).toContain("activation.kind === 'integrate'");
    expect(handler).toContain('setAutoIntegrateTemplateAudio(true)');
    // Freitext ohne Vorlage läuft über den Block-/Feldtext.
    expect(handler).toContain('setAiEditingBlockId(blockId)');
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
